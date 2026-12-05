(() => {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.__thredDocsInteractionsMounted) return;
  window.__thredDocsInteractionsMounted = true;

  const prefersMotion = () =>
    window.matchMedia("(prefers-reduced-motion: no-preference)").matches;

  /* ========================================================================
     1. Etched-glass scout sprites & button flight physics
        Ported from thred.ai (app/scout-art.ts & app/hero-button-scouts.ts)
     ======================================================================== */

  const wingSpan = 40;
  const wingBox = { x: -19, y: -1, width: 36, height: 23 };
  const bodyBox = { x: -9, y: -5, width: 21, height: 10 };

  function stamp(box, paint) {
    const canvas = document.createElement("canvas");
    const resolution = 3;
    canvas.width = box.width * resolution;
    canvas.height = box.height * resolution;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.setTransform(
        resolution,
        0,
        0,
        resolution,
        -box.x * resolution,
        -box.y * resolution,
      );
      paint(ctx);
    }
    return canvas;
  }

  function makeScoutSprite(seed) {
    let state =
      Math.floor((Math.sin(seed * 291.37 + 1.7) + 1) * 0x7fffffff) >>> 0;
    function random() {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000;
    }

    const tip = 9 + random() * 4;
    const heel = -13 - random() * 2.5;
    const hue = 174 + random() * 10;

    const wing = stamp(wingBox, (ctx) => {
      const shape = new Path2D();
      shape.moveTo(1, 0);
      shape.bezierCurveTo(5, 3, tip + 3, 15, tip, 19.5);
      shape.bezierCurveTo(tip - 1, 21, 0, 17.3, -3.5, 12.4);
      shape.bezierCurveTo(-7, 15.8, heel, 14.1, heel, 10);
      shape.bezierCurveTo(heel - 1, 5.5, -6, 1.4, -1.2, 0);
      shape.closePath();

      const glass = ctx.createLinearGradient(-6, 0, tip, 20);
      glass.addColorStop(0, `hsla(${hue}, 46%, 32%, .85)`);
      glass.addColorStop(0.38, `hsla(${hue}, 47%, 56%, .64)`);
      glass.addColorStop(0.69, `hsla(${hue}, 56%, 79%, .37)`);
      glass.addColorStop(1, `hsla(${hue}, 51%, 48%, .67)`);
      ctx.fillStyle = glass;
      ctx.fill(shape);

      ctx.save();
      ctx.clip(shape);
      ctx.strokeStyle = "rgba(43, 120, 126, .46)";
      ctx.lineWidth = 0.42;
      ctx.beginPath();
      for (const [x, y] of [
        [tip, 19.5],
        [tip - 4, 18.5],
        [-3.5, 12.4],
        [heel, 10],
        [heel + 1, 6],
      ]) {
        ctx.moveTo(0, 0.4);
        ctx.quadraticCurveTo(x * 0.26, y * 0.45, x, y);
      }
      ctx.stroke();

      for (let i = 0; i < 120; i++) {
        const x = -17 + random() * 32;
        const y = random() * 21;
        const side = 0.23 + random() * 0.46;
        ctx.fillStyle =
          i % 3 ? "rgba(252, 255, 253, .64)" : "rgba(40, 109, 119, .36)";
        ctx.fillRect(x, y, side, side);
      }
      ctx.restore();

      ctx.strokeStyle = "rgba(49, 131, 138, .6)";
      ctx.lineWidth = 0.6;
      ctx.stroke(shape);
      ctx.strokeStyle = "rgba(239, 255, 250, .85)";
      ctx.lineWidth = 0.68;
      ctx.beginPath();
      ctx.moveTo(3.7, 3.4);
      ctx.quadraticCurveTo(tip + 0.6, 14, tip, 18.9);
      ctx.stroke();
    });

    const body = stamp(bodyBox, (ctx) => {
      ctx.strokeStyle = "rgba(25, 90, 96, .83)";
      ctx.lineWidth = 0.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      for (const side of [-1, 1]) {
        ctx.moveTo(3, 0);
        ctx.quadraticCurveTo(5.1, side * 2.8, 8.3, side * 3.5);
        ctx.moveTo(1, 0);
        ctx.lineTo(-1.2, side * 1.9);
      }
      ctx.stroke();
      ctx.fillStyle = "rgba(27, 88, 95, .9)";
      ctx.beginPath();
      ctx.ellipse(-1.1, 0, 5.25, 0.94, 0, 0, 2 * Math.PI);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(3.8, 0, 1.12, 0, 2 * Math.PI);
      ctx.fill();
    });

    return { wing, body };
  }

  function drawScout(ctx, sprite, pose) {
    const spread = Math.max(0, Math.min(1, pose.flap));
    const fold = Math.sqrt(1 - spread * spread);
    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.heading);
    ctx.scale(pose.size / wingSpan, pose.size / wingSpan);
    const alpha = ctx.globalAlpha * pose.alpha;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.transform(
        1,
        0,
        -0.39 * fold,
        side * spread * (1 - side * pose.bank * 0.24) - 0.36 * fold,
        0,
        0,
      );
      ctx.globalAlpha = alpha * (0.89 + side * 0.07);
      ctx.drawImage(
        sprite.wing,
        wingBox.x,
        wingBox.y,
        wingBox.width,
        wingBox.height,
      );
      ctx.restore();
    }
    ctx.globalAlpha = alpha;
    ctx.drawImage(
      sprite.body,
      bodyBox.x,
      bodyBox.y,
      bodyBox.width,
      bodyBox.height,
    );
    ctx.restore();
  }

  let sharedSprites = null;
  function getSprites() {
    if (!sharedSprites) {
      sharedSprites = [];
      for (let i = 0; i < 8; i++) {
        sharedSprites.push(makeScoutSprite(Math.random()));
      }
    }
    return sharedSprites;
  }

  function mountCtaScouts(button) {
    if (!button || button.dataset.thredScoutsBound === "true") return;
    button.dataset.thredScoutsBound = "true";

    const canvas = document.createElement("canvas");
    canvas.className = "thred-cta-swarm";
    canvas.setAttribute("aria-hidden", "true");
    button.prepend(canvas);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let frame = 0;
    let pointer = null;
    let lastOrigin = null;
    let lastBurst = 0;
    let flights = [];

    function resize() {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
      stop();
    }

    function burst(origin, now) {
      const sprites = getSprites();
      const count = Math.min(
        4 + Math.floor(Math.random() * 3),
        24 - flights.length,
      );
      const firstEdge = origin.x < width / 2 ? 2 : 0;
      for (let i = 0; i < count; i++) {
        const edge = (firstEdge + i) % 4;
        let x = edge === 0 ? 0 : edge === 2 ? width : Math.random() * width;
        let y = edge === 1 ? 0 : edge === 3 ? height : Math.random() * height;
        if (i === 0) y = height * (0.35 + Math.random() * 0.3);
        if (Math.hypot(x - origin.x, y - origin.y) < 14) {
          x = width - x;
          y = height - y;
        }
        const distance = Math.hypot(x - origin.x, y - origin.y);
        const size = [18, 12][i] ?? 6.5;
        flights.push({
          from: origin,
          to: { x, y },
          born: now + Math.random() * 42,
          duration: 400 + distance * 3 + Math.random() * 180,
          size: size + Math.random() * 3.5,
          phase: Math.random() * Math.PI * 2,
          bend: (Math.random() - 0.5) * Math.min(distance * 0.45, 14),
          beat: 0.013 + Math.random() * 0.004,
          sprite: sprites[Math.floor(Math.random() * sprites.length)],
        });
      }
      lastOrigin = origin;
      lastBurst = now;
    }

    function paint(now) {
      frame = 0;
      if (!pointer) return;
      ctx.clearRect(0, 0, width, height);
      const moved = lastOrigin
        ? Math.hypot(pointer.x - lastOrigin.x, pointer.y - lastOrigin.y)
        : Infinity;
      if (now - lastBurst >= (moved > 8 ? 130 : 540)) burst(pointer, now);
      flights = flights.filter((f) => now < f.born + f.duration);
      for (const f of flights) {
        const age = now - f.born;
        if (age < 0) continue;
        const t = age / f.duration;
        const progress = 1 - (1 - t) ** 1.25;
        const dx = f.to.x - f.from.x;
        const dy = f.to.y - f.from.y;
        const heading = Math.atan2(dy, dx);
        const arc = Math.sin(Math.PI * progress) * f.bend;
        const wingPhase = f.phase + age * f.beat * (1 - 0.32 * t);
        drawScout(ctx, f.sprite, {
          x: f.from.x + dx * progress - Math.sin(heading) * arc,
          y: f.from.y + dy * progress + Math.cos(heading) * arc,
          heading: heading + 0.18 * Math.sin(f.phase + 4 * progress),
          size: 1.2 + (f.size - 1.2) * Math.min(1, t / 0.52),
          flap: 0.75 + 0.25 * Math.sin(wingPhase),
          bank: 0.4 * Math.sin(f.phase + 3 * t),
          alpha: Math.min(1, 0.45 + t * 4, (1 - t) / 0.17),
        });
      }
      frame = requestAnimationFrame(paint);
    }

    function track(event) {
      if (
        !prefersMotion() ||
        !event.isPrimary ||
        event.pointerType === "touch"
      ) {
        return;
      }
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      if (!width || !height) resize();
      const entering = !pointer;
      pointer = {
        x: ((event.clientX - rect.left) * width) / rect.width,
        y: ((event.clientY - rect.top) * height) / rect.height,
      };
      if (entering) burst(pointer, performance.now());
      button.setAttribute("data-scout-flight", "");
      if (!frame) frame = requestAnimationFrame(paint);
    }

    function stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      pointer = null;
      lastOrigin = null;
      flights = [];
      ctx.clearRect(0, 0, width, height);
      button.removeAttribute("data-scout-flight");
    }

    button.addEventListener("pointerenter", track, { passive: true });
    button.addEventListener("pointermove", track, { passive: true });
    button.addEventListener("pointerleave", stop, { passive: true });
    button.addEventListener("pointercancel", stop, { passive: true });
    window.addEventListener("blur", stop, { passive: true });
    document.addEventListener("visibilitychange", stop, { passive: true });

    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(resize).observe(button);
    }
    resize();
  }

  function bindAllCtas() {
    const cta = document.querySelector("#topbar-cta-button a");
    if (cta) mountCtaScouts(cta);
  }

  /* ========================================================================
     2. Pixel-teal copy-sweep wave across code blocks on Copy
        Ported from thred.ai (public/search-site/search-example.js)
     ======================================================================== */

  function triggerCopySweep(container) {
    if (!container || !prefersMotion()) return;
    container.querySelector(".thred-copy-sweep")?.remove();
    const sweep = document.createElement("span");
    sweep.className = "thred-copy-sweep";
    sweep.setAttribute("aria-hidden", "true");
    const cleanup = () => sweep.remove();
    sweep.addEventListener("animationend", cleanup, { once: true });
    sweep.addEventListener("animationcancel", cleanup, { once: true });
    container.append(sweep);
    window.setTimeout(cleanup, 1800);
  }

  function triggerPageCopySweep() {
    if (!prefersMotion()) return;
    document.querySelector(".thred-page-copy-sweep")?.remove();
    const navbar = document.getElementById("navbar");
    const sidebar = document.getElementById("sidebar");
    const container =
      document.getElementById("content-container") || document.body;
    const navRect = navbar ? navbar.getBoundingClientRect() : null;
    const sidebarRect =
      sidebar && sidebar.getBoundingClientRect().width > 0
        ? sidebar.getBoundingClientRect()
        : null;
    const containerRect = container.getBoundingClientRect();
    const top = navRect ? Math.max(0, Math.round(navRect.bottom)) : 0;
    const left = sidebarRect
      ? Math.max(0, Math.round(sidebarRect.right))
      : Math.max(0, Math.round(containerRect.left));

    const isLandscape = window.innerWidth > window.innerHeight;

    const sweep = document.createElement("div");
    sweep.className = "thred-page-copy-sweep";
    sweep.dataset.orientation = isLandscape ? "landscape" : "portrait";
    sweep.setAttribute("aria-hidden", "true");
    sweep.style.top = `${top}px`;
    sweep.style.left = `${left}px`;
    sweep.style.right = "0px";
    sweep.style.bottom = "0px";

    const wave = document.createElement("div");
    wave.className = "thred-page-copy-sweep-wave";

    const tail = document.createElement("div");
    tail.className = "thred-page-copy-sweep-tail";

    const edge = document.createElement("div");
    edge.className = "thred-page-copy-sweep-edge";

    const edgeSpan = isLandscape
      ? Math.max(180, window.innerHeight - top)
      : Math.max(180, window.innerWidth - left);
    const cells = Math.ceil(edgeSpan / 18) + 1;
    const lengths = [18, 24, 12, 22, 10, 20, 26, 14, 22, 16];
    for (let i = 0; i < cells; i++) {
      const cell = document.createElement("span");
      cell.className = "thred-px-col";

      const bar = document.createElement("span");
      bar.className = "thred-px-bar";
      const len = lengths[i % lengths.length] + Math.round((Math.random() - 0.5) * 4);
      const clamped = `${Math.max(8, Math.min(26, len))}px`;
      if (isLandscape) {
        bar.style.width = clamped;
      } else {
        bar.style.height = clamped;
      }
      bar.style.setProperty("--dur", `${320 + Math.round(Math.random() * 140)}ms`);
      bar.style.setProperty("--delay", `-${Math.round(Math.random() * 640)}ms`);
      cell.append(bar);

      if (i % 2 === 0 || Math.random() < 0.35) {
        const sq = document.createElement("span");
        sq.className = "thred-px-sq";
        const offset = `${16 + Math.round(Math.random() * 8)}px`;
        if (isLandscape) {
          sq.style.left = offset;
        } else {
          sq.style.top = offset;
        }
        sq.style.setProperty("--sq-dur", `${280 + Math.round(Math.random() * 130)}ms`);
        sq.style.setProperty("--sq-delay", `-${Math.round(Math.random() * 560)}ms`);
        cell.append(sq);
      }
      edge.append(cell);
    }

    wave.append(tail, edge);
    sweep.append(wave);

    const cleanup = (e) => {
      if (e && e.target !== wave) return;
      sweep.remove();
    };
    wave.addEventListener("animationend", cleanup);
    wave.addEventListener("animationcancel", cleanup);
    document.body.append(sweep);
    window.setTimeout(() => sweep.remove(), 2400);
  }

  document.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      const menuItem = target?.closest?.('[role="menuitem"]');
      if (menuItem) {
        const text = (menuItem.textContent || "").trim().toLowerCase();
        if (text.startsWith("copy page")) {
          triggerPageCopySweep();
          return;
        }
      }

      const btn = target?.closest?.("button");
      if (!btn) return;
      const aria = (
        btn.getAttribute("aria-label") ||
        btn.getAttribute("title") ||
        ""
      )
        .trim()
        .toLowerCase();
      const text = (btn.textContent || "").trim().toLowerCase();
      const isCopyPageBtn =
        aria.includes("copy page") ||
        (btn.closest("#page-context-menu, #header") &&
          !aria.includes("more actions") &&
          (aria.includes("copy") || text.includes("copy page")));
      if (isCopyPageBtn) {
        triggerPageCopySweep();
        return;
      }
      if (!aria.includes("copy")) return;
      const codeRoot = btn.closest(
        '.code-block, .code-group, [data-component-part="code-block-root"], .not-prose',
      );
      if (codeRoot) triggerCopySweep(codeRoot);
    },
    true,
  );

  /* ========================================================================
     3. Subtle cursor-following ice-teal sheen on .card elements
     ======================================================================== */

  document.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch") return;
      const card = event.target?.closest?.(".card");
      if (!card) return;
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
      card.style.setProperty("--my", `${event.clientY - rect.top}px`);
    },
    { passive: true },
  );

  /* ========================================================================
     4. Mount & stay resilient across Mintlify SPA navigations
     ======================================================================== */

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindAllCtas, { once: true });
  } else {
    bindAllCtas();
  }

  const observer = new MutationObserver(() => {
    bindAllCtas();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
})();
