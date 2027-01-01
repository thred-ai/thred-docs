/** Offline catalog/OpenAPI/documentation parity audit. No API or provider calls. */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { parse as parseYaml } from "yaml";
import { SEARCH_CATEGORIES } from "../../thred-search/apps/backend/src/search-category";
import { CATEGORY_ITEM_SCHEMAS, categorizedDataSchema } from "../../thred-search/apps/backend/src/categorized-records";
import { SUPPLIER_ID_PATTERN, publicSupplierId } from "../../thred-search/apps/backend/src/search-ids";
import { parseSearchRequest } from "../../thred-search/apps/backend/src/search-contracts";
import {
  SEARCH_ERROR_CATALOG,
  SEARCH_REQUEST_ERROR_ALIASES,
  isSearchRequestErrorCode,
  parsePublicSearchRequestError,
  requestErrorStatus,
  safeSearchValidationMessage,
  searchRequestError,
} from "../../thred-search/apps/backend/src/search-errors";
import { PUBLIC_SEARCH_STATUSES } from "../../thred-search/apps/backend/src/search-response";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const openapi = read("api-reference/openapi.json");
// JSON.parse silently keeps the last duplicate key. Mintlify rejects the file.
parseYaml(openapi, { uniqueKeys: true });
const document = JSON.parse(openapi);
const schemas = document.components.schemas;
type Scope = "request" | "search" | "source";
const catalog: Record<string, Partial<Record<Scope, { message: string; status?: number }>>> = SEARCH_ERROR_CATALOG;
const codes = (scope: Scope) => Object.keys(catalog).filter(code => catalog[code][scope]);
const same = (left: (string | null)[], right: (string | null)[]) => isDeepStrictEqual([...left].sort(), [...right].sort());
function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

type JsonObject = Record<string, any>;

ensure(document.components.responses.SearchHttp403.description.includes("Playground") && requestErrorStatus("forbidden") === 403, "Missing Playground admission restriction");
function dereference(value: JsonObject): JsonObject {
  ensure(value, "Missing referenced OpenAPI object");
  if (!value.$ref) return value;
  ensure(value.$ref.startsWith("#/"), `Expected a local reference: ${value.$ref}`);
  let target = document;
  for (const key of value.$ref.slice(2).split("/")) target = target?.[key.replaceAll("~1", "/").replaceAll("~0", "~")];
  ensure(target !== undefined, `Broken OpenAPI reference: ${value.$ref}`);
  return target;
}

// OpenAPI 3.0 adds keywords such as "example" to JSON Schema. Ajv handles nullable.
const ajv = new Ajv({ strict: false, multipleOfPrecision: 9, allErrors: true });
addFormats(ajv);
let checkedExamples = 0;
function checkExamples(media: JsonObject, label: string): JsonObject[] {
  ensure(media?.schema, `${label}: missing JSON schema`);
  const values = "example" in media ? [media.example] :
    Object.values<JsonObject>(media.examples ?? {}).map(example => dereference(example).value);
  ensure(values.length > 0, `${label}: missing example`);
  const validate = ajv.compile({ components: { schemas }, ...media.schema });
  for (const [index, value] of values.entries()) {
    ensure(validate(value), `${label}, example ${index + 1}: ${ajv.errorsText(validate.errors)}`);
    checkedExamples++;
  }
  return values;
}

const expectedOperations = {
  "api-reference/create-search.mdx": ["POST /v1/search", "Search", [202, 400, 401, 402, 403, 404, 409, 413, 429, 500, 503]],
  "api-reference/get-search.mdx": ["GET /v1/search/{id}", "Search", [200, 400, 401, 404, 500, 503]],
  "api-reference/cancel-search.mdx": ["POST /v1/search/{id}/cancel", "Search", [202, 401, 404, 413, 500, 503]],
  "api-reference/list-calls.mdx": ["GET /v1/calls", "CallList", [200, 400, 401, 404, 500, 503]],
  "api-reference/get-call.mdx": ["GET /v1/calls/{id}", "Call", [200, 401, 404, 500, 503]],
  "api-reference/cancel-call.mdx": ["POST /v1/calls/{id}/cancel", "Call", [202, 401, 404, 413, 500, 503]],
  "api-reference/authentication.mdx": ["GET /v1/auth/me", "ApiKeyIdentity", [200, 401, 500, 503]],
  "api-reference/get-usage.mdx": ["GET /v1/usage", "Usage", [200, 400, 401, 500, 503]],
  "api-reference/health.mdx": ["GET /v1/health", "Health", [200, 503]],
} as const;
const expectedRoutes = Object.values(expectedOperations).map(([route]) => route);
const expectedPaths = expectedRoutes.map(route => route.split(" ")[1]);
const httpMethods = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);
const operations = Object.entries(document.paths).flatMap(([path, methods]) =>
  Object.keys(methods as object).filter(method => httpMethods.has(method)).map(method => `${method.toUpperCase()} ${path}`),
);
ensure(same(Object.keys(document.paths), expectedPaths), "Exact nine versioned public paths");
ensure(same(operations, expectedRoutes), "Exact nine public method/path operations");
ensure(document.servers.length === 1 && document.servers[0].url === "https://api.thred.dev", "Origin-only public API server");
const auth = document.components.securitySchemes.bearerAuth;
ensure(auth?.type === "http" && auth.scheme === "bearer", "Bearer token security scheme");

function pageMetadata(path: string, source: string) {
  const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  ensure(frontmatter, `${path}: missing frontmatter`);
  const metadata = parseYaml(frontmatter[1]);
  ensure(metadata?.title, `${path}: missing page title`);
  return metadata;
}
const bindings: Record<string, string> = {};
for (const name of readdirSync(resolve(root, "api-reference")).filter(name => name.endsWith(".mdx"))) {
  const path = `api-reference/${name}`;
  const metadata = pageMetadata(path, read(path));
  if (metadata.openapi !== undefined) bindings[path] = metadata.openapi;
}
ensure(same(Object.keys(bindings), Object.keys(expectedOperations)), "Exact nine MDX operation pages");
for (const [path, [operation]] of Object.entries(expectedOperations)) {
  ensure(bindings[path] === `api-reference/openapi.json ${operation}`, `${path}: canonical MDX operation binding`);
}

// Keep the field inventories independent of the examples. Both can drift together.
function exactFields(schema: JsonObject, label: string, fields: string[]) {
  const { properties, required, additionalProperties } = dereference(schema);
  ensure(additionalProperties === false && same(Object.keys(properties), fields) && same(required ?? [], fields),
    `${label}: expected exactly ${fields.join(", ")} as required fields`);
  return properties;
}

const limits = [
  "searches_per_minute", "max_active_live_searches", "max_active_instant_searches", "max_include_targets",
  "max_concurrent_calls_per_search", "max_concurrent_calls_per_workspace", "max_live_dials_per_day", "max_unique_destinations_per_month",
];
const counters = [
  "active_live_searches", "active_instant_searches", "active_live_calls", "day", "month",
  "daily_live_dials", "monthly_unique_destinations", "monthly_live_dials",
];
const account = exactFields(schemas.ApiKeyIdentity, "Account", ["workspace_id", "key_id", "plan_id", "deep_mode_enabled", "limits", "usage"]);
const accountLimits = exactFields(account.limits, "Account limits", limits);
exactFields(account.usage, "Account usage", counters);
const usage = exactFields(schemas.Usage, "Usage", [
  "from", "to", "timezone", "call_outcome_policy", "call_outcomes_status", "attribution", "billing_status",
  "billed_ms", "record_billing", "tier_limits", "quota_usage", "data",
]);
ensure(same(usage.billing_status.enum, ["unreconciled", "reserved", "settled", "disabled"]), "Exact range billing states");
exactFields(usage.record_billing, "Record billing", ["enabled", "currency", "unit", "billable_records", "billed_minor", "attribution"]);
const tierLimits = exactFields(usage.tier_limits, "Tier limits", ["plan_id", "deep_mode_enabled", ...limits]);
for (const fields of [accountLimits, tierLimits]) {
  ensure(fields.max_live_dials_per_day.nullable && fields.max_unique_destinations_per_month.nullable, "Nullable workspace quotas");
  for (const field of ["max_active_live_searches", "max_concurrent_calls_per_search",
    "max_concurrent_calls_per_workspace", "max_live_dials_per_day", "max_unique_destinations_per_month"]) {
    ensure(fields[field].minimum === 0, field + ": allow zero live capacity in Development");
  }
}
exactFields(usage.quota_usage, "Quota usage", counters);
const daily = exactFields(usage.data.items, "Daily usage", [
  "day", "searches", "attempted_calls", "answered_calls", "billable_records", "billed_minor", "requested",
  "call_outcomes_status", "completed", "failed", "elapsed_job_ms",
]);
ensure(usage.data.minItems === 1 && usage.data.maxItems === 31, "Usage range of 1–31 days");
ensure(daily.completed.nullable && daily.failed.nullable, "Unavailable daily outcomes can be null");
exactFields(schemas.Health, "Health", ["service", "status", "environment", "releaseReady", "revision", "apiSourceRevision", "deploymentRevision"]);

const callFields = [
  "id", "job_id", "status", "to", "created_at", "started_at", "answered_at", "ended_at", "duration",
  "cancellation_requested", "answered_by", "detected_menus", "content", "evidence", "error",
];
const list = exactFields(schemas.CallList, "Call list", ["calls"]);
const summary = exactFields(list.calls.items, "Call summary", callFields);
exactFields(schemas.Call, "Call detail", [...callFields, "transcript"]);
ensure(summary.id.pattern === schemas.Call.properties.id.pattern, "Consistent call IDs in list and detail");
const limit = document.paths["/v1/calls"].get.parameters.find((p: JsonObject) => p.name === "limit");
ensure(limit?.schema.minimum === 1 && limit.schema.maximum === 50, "Call page size of 1–50");
ensure(schemas.CallAnsweredBy.nullable && same(schemas.CallAnsweredBy.enum, ["human", "ivr", "ai_agent", "voicemail", "no_answer", "busy", "failed", null]), "Exact nullable CallAnsweredBy enum");

for (const [scope, name] of [["request", "SearchRequestError"], ["search", "SearchOutcomeError"], ["source", "SourceError"]] as const) {
  const schema = schemas[name];
  ensure(same(Object.keys(schema.properties), ["code", "message"]), `${name}: exact error properties`);
  ensure(same(schema.required, ["code", "message"]) && schema.additionalProperties === false, `${name}: exact required shape`);
  ensure(same(schema.properties.code.enum, codes(scope)), `${name}: canonical scope enum`);
  ensure(schema.properties.message.maxLength === 240, `${name}: message bound`);
}
ensure(schemas.Search.properties.error.$ref === "#/components/schemas/SearchOutcomeError", "Search outcome error reference");
ensure(!("error" in schemas.SearchRecord.properties) && schemas.SourceError.deprecated === true, "Source errors are legacy delivery metadata only");

const searchRequestFields = ["query", "category", "location", "results", "mode", "max_age_hours", "ignoreClosed", "include", "exclude", "min_score", "identity", "identityId", "webhook_id"];
ensure(same(Object.keys(schemas.SearchRequest.properties), searchRequestFields) && schemas.SearchRequest.additionalProperties === false, "Exact SearchRequest properties");
ensure(same(schemas.SearchRequest.required, ["query"]), "Required SearchRequest fields");
ensure(!("sources" in schemas.SearchRequest.properties), "Legacy sources removed from SearchRequest");
ensure(same(schemas.SearchRequest.properties.mode.enum, ["instant", "auto", "deep"]), "Exact 3 SearchRequest execution modes");
ensure(schemas.SearchRequest.properties.ignoreClosed.type === "boolean" && schemas.SearchRequest.properties.ignoreClosed.default === true, "SearchRequest ignoreClosed boolean default true");
ensure(schemas.SearchRequest.properties.location.$ref === "#/components/schemas/SearchLocation" && schemas.SearchLocation.additionalProperties === false, "SearchLocation exact schema");
const { country, city, region } = schemas.SearchLocation.properties;
ensure(same(country.enum, ["US", "CA"]) && city.maxLength === 120 && region.maxLength === 100, "Search location bounds");
const { query, results, include, exclude, max_age_hours, min_score } = schemas.SearchRequest.properties;
ensure(query.minLength === 1 && query.maxLength === 8000, "Search query length");
ensure(results.type === "integer" && results.minimum === 1 && results.maximum === 25, "Numeric request results range with include");
ensure(include.minItems === 1 && include.maxItems === 25 && exclude.maxItems === 50, "Include/exclude bounds");
const supplier = dereference(include.items);
ensure(supplier.type === "string" && supplier.pattern === SUPPLIER_ID_PATTERN.source && !supplier.oneOf,
  "Search targets one indexed branch per supplier ID");
ensure(exclude.items.minLength === 1 && exclude.items.maxLength === 200, "Exclusion entries still accept text");
ensure(same(dereference(schemas.SearchRequest.properties.category).enum, [...SEARCH_CATEGORIES]), "Search category enum");
const exampleId = publicSupplierId("a".repeat(64));
const otherId = publicSupplierId("b".repeat(64));
const mixed = parseSearchRequest({ query: "Lift", category: "rental", include: [exampleId, otherId, exampleId] });
ensure(mixed.results === 2 && isDeepStrictEqual(mixed.include, [exampleId, otherId]), "Distinct ordered supplier IDs");
const dataUnion = dereference(schemas.SearchRecord.properties.data);
ensure(dataUnion.discriminator.propertyName === "category" && dataUnion.oneOf.length === SEARCH_CATEGORIES.length,
  "One data shape per category");
for (const category of SEARCH_CATEGORIES) {
  const ref = dataUnion.discriminator.mapping[category];
  ensure(dataUnion.oneOf.some((entry: JsonObject) => entry.$ref === ref), category + " discriminator");
  const schema = dereference({ $ref: ref });
  const fields = ["category", "observed_at", "items"];
  ensure(same(Object.keys(schema.properties), fields) && same(schema.required, fields) && schema.additionalProperties === false &&
    same(schema.properties.category.enum, [category]) && schema.properties.observed_at.nullable &&
    schema.properties.observed_at.format === "date-time", category + " exact envelope");
  const items = schema.properties.items;
  ensure(items.minItems === 1 && items.maxItems === 32, category + " item count");
  const item = dereference(items.items), keys = Object.keys(CATEGORY_ITEM_SCHEMAS[category].shape);
  ensure(same(Object.keys(item.properties), keys) && same(item.required, keys) && item.additionalProperties === false,
    category + " exact closed item dictionary");
  for (const prop of Object.values<JsonObject>(item.properties))
    ensure(dereference(prop).nullable === true, category + " nullable facts");
}
ensure(max_age_hours.type === "integer" && max_age_hours.minimum === 0 && max_age_hours.maximum === 8760, "Freshness range");
ensure(min_score.minimum === 0 && min_score.maximum === 1 && min_score.multipleOf === 0.001, "Minimum score range and precision");

ensure(schemas.Search.properties.records.type === "array" && !("results" in schemas.Search.properties), "Response records has no results alias");
ensure(same(Object.keys(schemas.Search.properties), ["id", "status", "timestamp", "duration", "records", "error"]), "Exact search snapshot fields");
ensure(same(schemas.Search.required, ["id", "status", "timestamp", "duration", "records"]), "Required search timing fields");
ensure(same(schemas.Search.properties.status.enum, [...PUBLIC_SEARCH_STATUSES]), "Canonical 3-state search statuses");
for (const [alias, target] of Object.entries(SEARCH_REQUEST_ERROR_ALIASES)) {
  ensure(isSearchRequestErrorCode(target), `SEARCH_REQUEST_ERROR_ALIASES.${alias}: invalid request code target`);
}
const representativeInvalidBodies: unknown[] = [
  ...["example.com", "Acme", "https://example.com", "rcd_example", "+15125550123", { phone: "+15125550123" },
    exampleId.slice(4), exampleId.toUpperCase(), exampleId.slice(0, -1)].map(value => ({ query: "Lift", include: [exampleId, value] })),
  { query: "Lift", include: [exampleId, otherId], results: 1 },
  { query: "Lift", include: [exampleId], results: 12 },
  { query: "Lift", include: Array(26).fill(exampleId) },
  { query: "Lift", category: "supplier", results: 1 },
  { query: "Lift", category: null, results: 1 },
  { query: "Lift", category: "product", fields: ["pricing"], results: 1 },
  { query: "Lift", output: {}, results: 1 },
  { query: "Test", results: 1, location: { country: "GB" } },
  { query: "Test", results: 1, location: { country: "US", zip: "78701" } },
  { query: "Test", results: 1, location: { country: "US", city: "https://example.com" } },
  { query: "Test", results: 1, include: ["Acme", "Beta"] },
  { query: "Test", results: 12, include: ["Acme"] },
  { query: "Test", include: [""] },
  { query: "Test", results: 1, exclude: [123] },
  { query: "Test", results: 1, include: ["+15125550123"], exclude: ["+15125550123"] },
  { query: "Test", results: 1, identity: { unknownField: true } },
  { query: "Test", results: 1, identity: { phoneNumber: "not-a-phone" } },
  { query: "Test", results: 1, identity: { voice: "BAD VOICE!" } },
  { query: "Test", results: 1, identity: { behalfOf: { bad: 1 } } },
  { query: "Test", results: 1, identityId: "" },
  { query: "Test", results: 1, mode: "instant", max_age_hours: 0 },
  { query: "Test", results: 1, ignoreClosed: "yes" },
];
for (const payload of representativeInvalidBodies) {
  let thrown: unknown;
  try { parseSearchRequest(payload); } catch (error) { thrown = error; }
  ensure(thrown instanceof Error, `Expected parseSearchRequest to reject ${JSON.stringify(payload)}`);
  const message = thrown.message;
  ensure(safeSearchValidationMessage(message) === message, `Swallowed validation message: ${message}`);
  const formatted = searchRequestError("invalid_request", { trustedValidation: true, validationMessage: message });
  ensure(formatted.status === 400 && parsePublicSearchRequestError(formatted.error)?.message === message, `Validation round-trip failed: ${message}`);
}
for (const [alias, expectedCode, sampleMessage] of [
  ["deep_mode_required", "forbidden", "Deep mode and uncached live-only queries require the Pro plan."],
  ["knowledge_index_disabled", "forbidden", "Knowledge index reads are disabled for this workspace."],
  ["include_limit_exceeded", "forbidden", "include exceeds the 10-target limit for this plan."],
  ["active_search_limit", "rate_limited", "Active live search limit (2) reached for this plan."],
  ["daily_dial_limit_exceeded", "rate_limited", "Daily live dial limit (100/day) reached for this plan."],
  ["monthly_destination_limit_exceeded", "rate_limited", "Monthly unique live destination limit (100/month) reached for this plan."],
  ["temporarily_unavailable", "service_unavailable", undefined],
] as const) {
  const formatted = searchRequestError(alias, {
    trustedValidation: sampleMessage !== undefined,
    ...(sampleMessage !== undefined ? { validationMessage: sampleMessage } : {}),
  });
  ensure(
    formatted.error.code === expectedCode &&
      (alias !== "include_limit_exceeded" || formatted.status === 403) &&
      formatted.status === requestErrorStatus(expectedCode) &&
      parsePublicSearchRequestError(formatted.error)?.message === formatted.error.message,
    `Alias round-trip failed for ${alias}`,
  );
}
ensure(!codes("search").includes("no_usable_answer") && codes("source").includes("no_usable_answer"), "No usable answer is source-only");
ensure(schemas.Search.properties.id.pattern === "^sch_[a-z0-9-]+$", "Canonical search ID prefix");
ensure(schemas.SearchRecord.properties.id.pattern === "^rcd_[a-z0-9_-]+$", "Canonical record ID prefix");
ensure(schemas.Call.properties.id.pattern === "^call_[a-z0-9-]+$", "Canonical call ID prefix");
ensure(schemas.Search.properties.timestamp.format === "date-time", "Acceptance timestamp format");
ensure(schemas.Search.properties.duration.nullable && schemas.Search.properties.duration.minimum === 0, "Nullable elapsed search duration");
ensure(same(Object.keys(schemas.SearchRecord.properties), ["id", "score", "cost_minor", "source", "content", "data"]), "Base SearchRecord with optional categorized data");
ensure(schemas.SearchRecord.properties.content.type === "string" && schemas.SearchRecord.properties.content.minLength === 1 && !schemas.SearchRecord.properties.content.nullable, "Returned content is nonempty");
ensure(same(schemas.SearchRecord.required, ["id", "score", "cost_minor", "source", "content"]), "Required SearchRecord fields");
ensure(schemas.SearchRecord.properties.source.$ref === "#/components/schemas/SearchSource", "Nested source reference");
ensure(same(Object.keys(schemas.SearchSource.properties), ["details", "evidence", "call_metadata"]) && same(schemas.SearchSource.required, ["details", "evidence", "call_metadata"]), "Exact source shape");
ensure(schemas.SearchSource.properties.details.$ref === "#/components/schemas/SearchSourceDetails", "Source details reference");
ensure(same(Object.keys(schemas.SearchSourceDetails.properties), ["supplier_id", "name", "url", "phone", "address"]), "Stable indexed supplier ID alongside public details");
ensure(schemas.SearchSource.properties.evidence.items.$ref === "#/components/schemas/SearchSourceEvidence", "Source evidence reference");
ensure(schemas.SearchSource.properties.call_metadata.$ref === "#/components/schemas/SearchCallMetadata", "Source call metadata reference");
ensure(same(Object.keys(schemas.SearchSourceEvidence.properties), ["quote", "start", "end"]) && same(schemas.SearchSourceEvidence.required, ["quote", "start", "end"]), "Exact short quote bounds");
for (const field of ["start", "end"]) ensure(schemas.SearchSourceEvidence.properties[field].nullable && schemas.SearchSourceEvidence.properties[field].minimum === 0, `${field}: nullable nonnegative offset`);
ensure(same(Object.keys(schemas.SearchCallMetadata.properties), ["duration", "placed_at", "picked_up_at"]) && same(schemas.SearchCallMetadata.required, ["duration", "placed_at"]), "Exact call timing schema");
ensure(schemas.SearchCallMetadata.properties.duration.nullable && schemas.SearchCallMetadata.properties.duration.minimum === 0, "Nullable connected duration");
ensure(schemas.SearchCallMetadata.properties.placed_at.nullable && schemas.SearchCallMetadata.properties.placed_at.format === "date-time", "Nullable placement");
ensure(!schemas.SearchCallMetadata.properties.picked_up_at.nullable && schemas.SearchCallMetadata.properties.picked_up_at.format === "date-time", "Optional nonnull pickup");
for (const name of ["Search", "SearchRecord", "SearchSource", "SearchSourceDetails", "SearchSourceEvidence", "SearchCallMetadata", "CallTranscriptSegment", "CallDetectedMenu", "CallDetectedMenuOption"]) {
  ensure(schemas[name].additionalProperties === false, `${name}: exact schema`);
}

ensure(SEARCH_REQUEST_ERROR_ALIASES.backend_unavailable === "service_unavailable" &&
  catalog.service_unavailable.request?.status === 503, "Unavailable upstreams use HTTP 503");
const retryHeaders = document.components.responses.SearchHttp429.headers;
ensure(retryHeaders["Retry-After"] && !("X-Thred-Overload-Reason" in retryHeaders), "Public rate limit headers");
const statuses = [...new Set(codes("request").map(code => catalog[code].request!.status!))];
for (const status of statuses) {
  const response = document.components.responses[`SearchHttp${status}`];
  const expected = codes("request").filter(code => catalog[code].request!.status === status);
  ensure(same(response["x-error-codes"], expected), `HTTP ${status}: code mapping`);
  ensure(response.content["application/json"].schema.$ref === "#/components/schemas/SearchRequestErrorResponse", `HTTP ${status}: request error schema`);
  checkExamples(response.content["application/json"], `HTTP ${status} catalog`);
  for (const code of expected) {
    const error = response.content["application/json"].examples[code].value.error;
    ensure(error.code === code && error.message === catalog[code].request!.message, `HTTP ${status}: canonical example for ${code}`);
  }
}

let refs = 0, snapshots = 0, sourceResults = 0;
function checkError(error: Record<string, unknown>, scope: Scope) {
  ensure(same(Object.keys(error), ["code", "message"]), `${scope}: exact example error shape`);
  ensure(typeof error.code === "string" && codes(scope).includes(error.code), `${scope}: unknown example code`);
  ensure(error.message === catalog[error.code][scope]!.message, `${scope}: noncanonical example message`);
  ensure(Buffer.byteLength(error.message as string, "utf8") <= 240, `${scope}: oversized example message`);
}
function walk(value: unknown) {
  if (Array.isArray(value)) { value.forEach(walk); return; }
  if (!value || typeof value !== "object") return;
  const object = value as Record<string, any>;
  if (typeof object.query === "string") {
    ensure(Object.keys(object).every(key => searchRequestFields.includes(key)), "Example exact Search request fields");
  }
  if (typeof object.$ref === "string") {
    dereference(object);
    refs++;
  }
  const snapshot = typeof object.id === "string" && (Array.isArray(object.records) || Array.isArray(object.results));
  const source = typeof object.id === "string" && object.source && "content" in object;
  const iso = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
  const milliseconds = (value: unknown) => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0);
  if (snapshot) {
    ensure(["id", "status", "timestamp", "duration", "records"].every(key => key in object) && Object.keys(object).every(key => ["id", "status", "timestamp", "duration", "records", "error"].includes(key)), "Example exact snapshot fields");
    ensure(new RegExp(schemas.Search.properties.id.pattern).test(object.id), "Example valid job ID");
    ensure(schemas.Search.properties.status.enum.includes(object.status), "Example job status");
    ensure(iso(object.timestamp) && milliseconds(object.duration), "Example job timing");
    ensure(object.status !== "running" || object.duration !== null, "Running duration must be known");
    if (object.status === "failed") {
      ensure(object.error, "Failed job requires an error");
      ensure(object.records.length === 0, "Failed search has no records");
    } else {
      ensure(!object.error, "Running/completed job must not include a job-level error");
    }
    if (object.status === "completed") ensure(object.records.length > 0, "Completed job requires records");
    const records: JsonObject[] = object.records;
    ensure(new Set(records.map(record => record.id)).size === records.length, "Duplicate record IDs in snapshot");
    ensure(records.every((record, i) => i === 0 || (records[i - 1].score ?? -1) >= (record.score ?? -1)), "Records must be sorted by score, unscored last");
  }
  if (source) {
    ensure(new RegExp(schemas.SearchRecord.properties.id.pattern).test(object.id), "Example valid canonical record ID");
    ensure(same(Object.keys(object), ["id", "score", "cost_minor", "source", "content", ...("data" in object ? ["data"] : [])]), "Example exact SearchRecord fields");
    ensure(SUPPLIER_ID_PATTERN.test(object.source.details.supplier_id), "Missing valid supplier ID on a new Search record");
    if ("data" in object) ensure(categorizedDataSchema.safeParse(object.data).success, "Example conforms to the backend category contract");
    ensure(same(Object.keys(object.source), ["details", "evidence", "call_metadata"]) && Array.isArray(object.source.evidence), "Example nested source shape");
    ensure(Object.keys(object.source.details).every(key => ["supplier_id", "name", "url", "phone", "address"].includes(key)), "Example source details");
    for (const evidence of object.source.evidence) {
      ensure(same(Object.keys(evidence), ["quote", "start", "end"]) && typeof evidence.quote === "string" && evidence.quote.trim(), "Example timestamped quote shape");
      for (const field of ["start", "end"]) ensure(milliseconds(evidence[field]), `Example ${field}`);
      ensure(evidence.end === null || (evidence.start !== null && evidence.end >= evidence.start), "Example evidence range order");
    }
    const metadata = object.source.call_metadata;
    ensure(metadata && typeof metadata === "object", "SearchRecord requires call_metadata");
    ensure(["duration", "placed_at"].every(key => key in metadata) && Object.keys(metadata).every(key => ["duration", "placed_at", "picked_up_at"].includes(key)), "Example exact call_metadata");
    ensure(milliseconds(metadata.duration) && (metadata.placed_at === null || iso(metadata.placed_at)), "Example business timing");
    if ("picked_up_at" in metadata) {
      ensure(iso(metadata.picked_up_at), "Example pickup cannot be null");
      ensure(metadata.duration !== 0, "Zero is reserved for confirmed unanswered calls");
      ensure(metadata.placed_at === null || Date.parse(metadata.picked_up_at) >= Date.parse(metadata.placed_at), "Example pickup precedes placement");
    }
    if (typeof metadata.duration === "number" && metadata.duration > 0) ensure("picked_up_at" in metadata, "Connected duration needs pickup");
    ensure(typeof object.content === "string" && object.content.trim(), "Returned example lacks content");
    ensure(object.source.evidence.length > 0, "Answered example lacks evidence");
  }
  if (snapshot || source) {
    if (object.error) checkError(object.error, snapshot ? "search" : "source");
    if (snapshot) snapshots++; else sourceResults++;
  }
  Object.values(object).forEach(walk);
}
walk(document);

const create = document.paths["/v1/search"].post;
const key = create.parameters?.find((p: JsonObject) => p.in === "header" && p.name === "Idempotency-Key");
ensure(key && !key.required && key.schema.minLength === 1 && key.schema.maxLength === 200, "Optional Idempotency-Key of 1–200 characters");
const request = create.requestBody.content["application/json"];
ensure(request.schema.$ref === "#/components/schemas/SearchRequest", "POST search request schema");
const requestExamples = checkExamples(request, "POST /v1/search request");
const [firstRequest] = requestExamples;
function checkSearchExample(example: JsonObject, page: string) {
  const parsed = parseSearchRequest(example);
  ensure(example.mode === "instant" && example.results >= 1 && example.results <= 3,
    page + ": examples must request up to three answers without dialing");
  ensure(parsed.location?.country && parsed.location.region && parsed.location.city,
    page + ": examples need an explicit country, region and city");
  ensure(!parsed.include?.some(id => /^sup_([a-f0-9])\1{63}$/.test(id)),
    page + ": use Development catalog IDs in targeted requests");
  return parsed;
}
for (const example of requestExamples) checkSearchExample(example, "POST /v1/search");
ensure(!firstRequest.include && !firstRequest.category && isDeepStrictEqual(schemas.SearchRequest.example, firstRequest),
  "The default OpenAPI request must match the untargeted general quickstart");
ensure(firstRequest.query === "Which dealers have Ford Transit cargo vans with cargo partitions in stock?" &&
  isDeepStrictEqual(firstRequest.location, { country: "US", region: "TX", city: "Austin" }) &&
  isDeepStrictEqual(request.examples.product.value, { ...firstRequest, category: "product" }),
  "Keep the Austin fleet inventory question consistent across general and product requests");
for (const field of ["query", "mode", "results"]) {
  ensure(schemas.SearchRequest.properties[field].example === firstRequest[field], field + ": match the quickstart prefill");
}
for (const field of ["country", "region", "city"]) {
  ensure(schemas.SearchLocation.properties[field].example === firstRequest.location[field], field + ": match the quickstart location");
}
const getExamples = document.paths["/v1/search/{id}"].get.responses["200"].content["application/json"].examples;
ensure(!("data" in getExamples.completed.value.records[0]), "General search omits data");
for (const category of SEARCH_CATEGORIES) {
  ensure(requestExamples.some(ex => ex.category === category) && getExamples[category]?.value.records[0]?.data?.category === category,
    category + " request and response examples");
}
const primary: Record<string, JsonObject> = {};
for (const [route, schemaName, httpStatuses] of Object.values(expectedOperations)) {
  const [method, path] = route.split(" ");
  const operation = document.paths[path][method.toLowerCase()];
  ensure(same(Object.keys(operation.responses), httpStatuses.map(String)), route + ": HTTP response statuses");
  const security = operation.security ?? document.security;
  ensure(isDeepStrictEqual(security, schemaName === "Health" ? [] : [{ bearerAuth: [] }]), `${route}: authentication`);
  const success = method === "POST" ? 202 : 200;
  ensure(operation.responses[success], `${route}: missing HTTP ${success} response`);
  if (schemaName !== "Health") {
    ensure(operation.responses[success].headers?.["X-Request-ID"], route + ": correlation ID header");
  }
  const media = dereference(operation.responses[success]).content["application/json"];
  ensure(media.schema.$ref === `#/components/schemas/${schemaName}`, `${route}: expected HTTP ${success} ${schemaName}`);
  primary[route] = checkExamples(media, `${route} HTTP ${success}`)[0];
  if (path.includes("{id}")) {
    const id = operation.parameters?.find((p: JsonObject) => p.in === "path" && p.name === "id");
    const pattern = schemaName === "Search" ? "^(sch_|search_)[a-z0-9-]+$" : "^call_[a-z0-9-]+$";
    ensure(id?.required && id.schema.pattern === pattern, `${route}: ID input pattern`);
    ensure(id.example === primary[route].id, `${route}: path ID must match first response example`);
  }
  for (const [status, response] of Object.entries<JsonObject>(operation.responses)) {
    if (Number(status) < 400) continue;
    if (["Search", "Call", "CallList"].includes(schemaName)) {
      if (status === "400" && !response.$ref) {
        const errorMedia = response.content["application/json"];
        ensure(errorMedia.schema.$ref === "#/components/schemas/SearchRequestErrorResponse", `${route}: HTTP 400 error envelope`);
        for (const { error } of checkExamples(errorMedia, `${route} HTTP 400`)) {
          ensure(catalog[error.code]?.request?.status === 400, `${route}: invalid HTTP 400 example code`);
        }
      } else {
        ensure(response.$ref === `#/components/responses/SearchHttp${status}`, `${route}: scoped HTTP ${status} response`);
      }
    } else {
      ensure(!String(response.$ref).includes("SearchHttp"), `${route}: unrelated error contract changed`);
      checkExamples(dereference(response).content["application/json"], `${route} HTTP ${status}`);
    }
  }
}

const quickstart = read("quickstart.mdx");
const body = quickstart.match(/(?:-d|--data(?:-raw)?)\s+'([^']+)'/)?.[1];
ensure(body && isDeepStrictEqual(JSON.parse(body), firstRequest), "Quickstart POST must match the first request example");
const snapshotsInGuide = [...quickstart.matchAll(/^[ \t]*```json[^\n]*\n([\s\S]*?)\r?\n[ \t]*```/gm)].map(match => JSON.parse(match[1]));
const accepted = primary["POST /v1/search"];
const completed = primary["GET /v1/search/{id}"];
const running = getExamples.running.value;
ensure(accepted.status === "running" && completed.status === "completed" && accepted.id === completed.id && accepted.timestamp === completed.timestamp,
  "Quickstart must follow one search from acceptance to completion");
ensure(running.status === "running" && running.id === accepted.id && running.timestamp === accepted.timestamp &&
  running.duration >= accepted.duration && running.duration <= completed.duration &&
  isDeepStrictEqual(running.records, [completed.records[1]]),
  "The running fleet example must show the verified dealer that moves to second place in the final snapshot");
ensure(quickstart.includes('https://app.thred.ai/w/settings/api-keys?scope=development') && quickstart.includes('thr_test_') &&
  quickstart.includes('THRED_API_URL="https://api.thred.dev"') &&
  quickstart.includes('"$THRED_API_URL/v1/search"') && quickstart.includes('THRED_SEARCH_ID="YOUR_SEARCH_ID"') &&
  quickstart.includes('"$THRED_API_URL/v1/search/$THRED_SEARCH_ID"'), "Quickstart must use Development access on the same API host and the reader's own search ID");
ensure(completed.records.length === firstRequest.results && completed.records.every((record: JsonObject) =>
  record.cost_minor === null && record.source.call_metadata.placed_at === null && record.source.call_metadata.duration === null),
  "Quickstart should illustrate matching Development records without call timing or charges");
ensure(supplier.example === completed.records[0].source.details.supplier_id,
  "Supplier ID example must match the first Development answer");
const dealers = completed.records.map((record: JsonObject) => record.source.details.supplier_id);
ensure(isDeepStrictEqual(request.examples.suppliers.value, { ...firstRequest, include: dealers }),
  "The targeted fleet request must use the same two Development dealerships");
const firstDealer = completed.records[0];
const categorizedDealer = getExamples.product.value.records[0];
ensure(isDeepStrictEqual(firstDealer.source, categorizedDealer.source) &&
  categorizedDealer.data.items[0].name === "Ford Transit cargo van" &&
  completed.records.every((record: JsonObject) => record.source.evidence.some((item: JsonObject) =>
    /Ford Transit cargo van/.test(item.quote) && /cargo partition/.test(item.quote))),
  "General and categorized fleet answers must agree and quote the cargo partition evidence");
function playgroundDraft(example: JsonObject) {
  const params = new URLSearchParams({
    scope: "development",
    market: example.location.city,
    example: example.category ?? "general",
    exampleResults: String(example.results),
    query: example.query
  });
  return "https://app.thred.ai/w/search?" + params;
}
ensure(quickstart.includes("(" + playgroundDraft(firstRequest) + ")"),
  "The Playground draft must match the quickstart market, category, count and question");
for (const expected of [accepted, completed]) {
  ensure(snapshotsInGuide.some(value => isDeepStrictEqual(value, expected)), `Quickstart must match the full ${expected.status} snapshot`);
}

const webhookExample = read("guides/webhooks.mdx").match(/```json search\.result\s*\n([\s\S]*?)\n```/)?.[1];
ensure(webhookExample && isDeepStrictEqual(JSON.parse(webhookExample).data.result, completed.records[0]), "Webhook preserves the REST record");
const mcpGuide = read("guides/mcp-server.mdx");
ensure(mcpGuide.includes("supplier_id") && mcpGuide.includes("data.items"), "MCP record fields");
ensure(mcpGuide.includes(firstRequest.query) && mcpGuide.includes(completed.records[1].content),
  "MCP should illustrate the same fleet question and second result");
const createGuide = read("api-reference/create-search.mdx");
const authentication = read("api-reference/authentication.mdx");
for (const text of [auth.description, authentication]) {
  ensure(text.includes("API for the dashboard that issued it") && text.includes("thr_test_") && text.includes("thr_dev_") &&
    /remain live/i.test(text), "Bind Development credentials to the issuing deployment and distinguish legacy live keys");
}
for (const [dashboard, api] of [["app.thred.ai", "api.thred.dev"], ["staging-dashboard.thred.ai", "staging-api.thred.dev"]]) {
  ensure(authentication.includes("](https://" + dashboard + ") | `https://" + api + "`"),
    dashboard + ": document the corresponding API host");
}
for (const route of ["POST /v1/search", "GET /v1/search/{id}", "POST /v1/search/{id}/cancel",
  "GET /v1/auth/me", "GET /v1/usage"]) {
  ensure(authentication.includes("`" + route + "`"), route + ": document Development support");
}
const webhookGuide = read("guides/webhooks.mdx");
const webhookRequest = webhookGuide.match(/```json\s*\n([\s\S]*?)\n```/)?.[1];
ensure(webhookRequest && isDeepStrictEqual(JSON.parse(webhookRequest), { ...firstRequest, webhook_id: "YOUR_WEBHOOK_ID" }),
  "The webhook example should add an endpoint to the same quickstart request");
const completionEvent = webhookGuide.match(/```json search\.completed\s*\n([\s\S]*?)\n```/)?.[1];
const { records: _records, ...snapshot } = completed;
ensure(completionEvent && isDeepStrictEqual(JSON.parse(completionEvent).data, { ...snapshot, results_url: "/v1/search/" + completed.id }),
  "Webhook completion must reflect the quickstart search");
ensure(/Development.*Production.*separate webhook endpoints, signing secrets and delivery histories/i.test(webhookGuide) &&
  /Playground never sends webhook events/i.test(webhookGuide), "Separate Development REST webhook delivery from Playground");
ensure(authentication.includes("Settings → API keys") && mcpGuide.includes("Settings → AI client") &&
  /cannot authenticate to MCP/i.test(mcpGuide), "Distinguish key management and live MCP settings");
for (const [page, text] of [
  ["OpenAPI", document.components.responses.SearchHttp403.description],
  ["Quickstart", quickstart],
  ["Create a search", createGuide],
  ["MCP guide", mcpGuide],
] as const) {
  ensure(!/staging only|smaller Playground catalog|limited set of questions/i.test(text),
    page + ": keep Playground coverage current on both deployments");
  const notes = (text as string).split(/\r?\n\s*\r?\n/).filter(paragraph => paragraph.includes("Playground"));
  ensure(notes.some(note => /Development/.test(note)), page + ": explain Playground isolation");
  const preview = notes.filter(note => /Instant search|free-form/i.test(note));
  if (page === "Create a search") {
    ensure(preview.length === 1 && /Development API keys/i.test(preview[0]) &&
      /Instant search/i.test(preview[0]) && /free-form/i.test(preview[0]) && /picker above Theme/i.test(preview[0]),
      "Explain free-form Playground searches and the Development environment");
  } else {
    ensure(!preview.length, page + ": describe only the production Playground");
  }
}
for (const [page, text] of [
  ["OpenAPI category", schemas.SearchCategory.description],
  ["Create a search", createGuide],
  ["MCP guide", mcpGuide],
] as const) {
  ensure(/internal shortage signals/i.test(text) && /aggregat/i.test(text) &&
    /independent evidence/i.test(text) && /cannot trigger paid acquisition/i.test(text) &&
    /widen (your|the) search/i.test(text) && /increase the call budget/i.test(text),
    page + ": explain the limits of categorized coverage signals");
}
const locationExamples = ajv.compile({ components: { schemas }, ...schemas.SearchRequest });
const modelExamples = new Set<string>();
for (const [page, text] of [
  ["OpenAPI mode", schemas.SearchRequest.properties.mode.description],
  ["Create a search", createGuide],
  ["MCP guide", mcpGuide],
  ["Quickstart", quickstart],
] as const) {
  const note = text.split(/\r?\n\s*\r?\n/).find((paragraph: string) => /\bdirectory\s+version\b/i.test(paragraph));
  ensure(note && /\bproduction and staging\b/i.test(note) && /\breal\s+calls\b/i.test(note) &&
    /\bdiscovery and replacements use only\b/i.test(note) && /\bselected at acceptance\b/i.test(note) &&
    /\bnever uses live web search\b/i.test(note),
    `${page}: document the directory selected at acceptance, no live web discovery and real calls in both environments`);
}
for (const [page, text] of [
  ["OpenAPI ignoreClosed", schemas.SearchRequest.properties.ignoreClosed.description],
  ["Create a search", createGuide],
  ["MCP guide", mcpGuide],
  ["Quickstart", quickstart],
] as const) {
  ensure(/\bbefore dialing\b/i.test(text) && /\breuse\b[^.]*\bclosed\b/i.test(text),
    `${page}: distinguish opening hours before dialing from reusing verified answers`);
  if (page !== "Quickstart") {
    ensure(/\b15 minutes\b/i.test(text) && /\bunknown hours\b/i.test(text),
      `${page}: describe the closing window and behavior for unknown hours`);
  }
}
ensure(/Exa Places.*Exa Contents.*stored local schedule/i.test(createGuide),
  "Create a search must describe the order of hours checks");
ensure(mcpGuide.includes("seen_records") && /publication order/i.test(mcpGuide), "MCP delta cursor must describe publication order");
ensure(document.paths["/v1/calls/{id}"].get.description.includes("complete revision") &&
  read("api-reference/get-call.mdx").includes("processing") &&
  read("guides/webhooks.mdx").includes("final call outcome before sending `call.completed`"),
  "Call capture and webhook documentation must distinguish processing from completion");
ensure(document.paths["/v1/search/{id}/cancel"].post.description.includes("settle automatically") &&
  read("api-reference/cancel-search.mdx").includes("settling charges") &&
  read("api-reference/get-usage.mdx").includes("daily totals once"),
  "Cancellation and usage documentation must explain settlement and daily totals");
ensure(/score/i.test(read("api-reference/get-search.mdx")), "REST snapshots must describe score ordering");
const guide = read("guides/errors.mdx");
for (const [scope, heading] of [["request", "## Request errors"], ["search", "## Errors inside an accepted search"]] as const) {
  const section = guide.split(heading)[1]?.split(/\n## /)[0];
  ensure(section, `Missing ${scope} guide section`);
  const tableCodes = [...section.matchAll(/^\| `([a-z_]+)` \|/gm)].map(match => match[1]);
  ensure(same(tableCodes, codes(scope)), `${scope}: guide/catalog parity`);
  if (scope === "request") for (const match of section.matchAll(/^\| `([a-z_]+)` \| (\d+) \|/gm)) {
    ensure(catalog[match[1]].request!.status === Number(match[2]), `${match[1]}: guide HTTP mapping`);
  }
}
const groups: { pages: string[] }[] = JSON.parse(read("docs.json")).navigation.groups;
const documents = groups.flatMap(group => group.pages.map(page => `${page}.mdx`));
for (const page of [
  "introduction.mdx", "quickstart.mdx", "guides/what-you-can-build.mdx", "guides/mcp-server.mdx",
  "guides/errors.mdx", "guides/identities.mdx", "guides/webhooks.mdx", "guides/pricing-and-queues.mdx",
  ...Object.keys(expectedOperations),
]) {
  ensure(documents.includes(page), `Navigation missing ${page}`);
}
let links = 0;
for (const name of documents) {
  const source = read(name);
  const metadata = pageMetadata(name, source);
  const image = "images/og/" + name.replace(/\.mdx$/, ".png");
  ensure(metadata["og:image"] === "https://www.thred.dev/" + image && existsSync(resolve(root, image)), name + ": missing page-specific preview");
  for (const match of source.matchAll(/^```json[^\n]*\n([\s\S]*?)\r?\n```/gm)) {
    const example = JSON.parse(match[1]);
    if (name === "api-reference/get-search.mdx" && example.category) {
      ensure(isDeepStrictEqual(example, getExamples[example.category].value.records[0].data), "Category guide and OpenAPI agree");
    }
    if (example.query) {
      ensure(locationExamples(example), name + ": invalid search example " + ajv.errorsText(locationExamples.errors));
      const request = checkSearchExample(example, name);
      if (name === "guides/what-you-can-build.mdx") {
        ensure(!request.include && source.includes("(" + playgroundDraft(example) + ")"),
          "Missing matching Development draft for " + request.query);
      }
      checkedExamples++;
      if (!example.category) continue;
      const general = parseSearchRequest({ query: request.query, location: request.location, results: request.results });
      ensure(request.category === example.category && general.category === undefined &&
        isDeepStrictEqual(request.location, example.location) && isDeepStrictEqual(general.location, example.location),
        name + ": optional category and explicit geography must stay independent");
      modelExamples.add(example.category);
    }
  }
  ensure((source.match(/^[ \t]*```/gm)?.length ?? 0) % 2 === 0, `${name}: unclosed code fence`);
  for (const match of source.matchAll(/(?:\]\(|href=["'])(\/[^)#"'\s?]+)/g)) {
    const target = resolve(root, match[1].slice(1));
    ensure(existsSync(target) || existsSync(`${target}.mdx`), `${name}: broken local link ${match[1]}`);
    links++;
  }
}
ensure(SEARCH_CATEGORIES.every(category => modelExamples.has(category)), "Document every category with structured geography");
console.log(`PASS: ${operations.length} public operations/MDX bindings; ${checkedExamples} schema-validated examples; quickstart parity; ${Object.keys(catalog).length} canonical codes; ${statuses.length} HTTP mappings; ${refs} OpenAPI references; ${snapshots} snapshot and ${sourceResults} record examples; ${documents.length} MDX documents/${links} local links.`);
