"use strict";

/* =====================================================================
   anim.js  -  small animation engine for the dashboard (no extra library)

   * Every animated chart is registered with Anim.chart(el, spec)
       spec.start()        draw the START state (e.g. points scattered, bars at 0)
       spec.frame(e, p)    called every frame; e = eased progress 0..1, p = raw progress
                           return { idx:[traceIndexes], data:{...} } for Plotly.restyle (or null)
       spec.finish()       draw the FINAL state (exact numbers, normal axes)
   * Animations start when the chart scrolls into view (IntersectionObserver)
   * Respects "prefers-reduced-motion" and the ✨ Animation toggle
   * Anim.replayAll() replays everything
   ===================================================================== */

const Anim = (() => {
  const mq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  let enabled = true;
  const registry = new Map();     // element -> spec
  const waiting = new Map();      // element -> callback (waiting to become visible)

  /* ------------------------------------------------------------- easing */
  const EASE = {
    linear: (t) => t,
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
    inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    outBack: (t) => { const c1 = 1.2, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  };
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  /** eased progress of item i (of n) when items start one after another */
  function stagger(p, i, n, spread = 0.4, easing = EASE.outCubic) {
    const delay = n > 1 ? (spread * i) / (n - 1) : 0;
    return easing(clamp01((p - delay) / (1 - spread)));
  }

  /** small deterministic random generator, so the "start" positions are the same every replay */
  function rng(seed = 7) {
    return () => {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  let suppress = false;                         // true while redrawing without animation
  const on = () => enabled && !mq.matches && !suppress;
  function quiet(fn) { suppress = true; try { fn(); } finally { suppress = false; } }

  /* --------------------------------------------------- visibility trigger */
  let io = null;
  if ("IntersectionObserver" in window) {
    io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const cb = waiting.get(en.target);
        io.unobserve(en.target);
        waiting.delete(en.target);
        if (cb) cb();
      });
    }, { threshold: 0.2 });
  }
  function whenVisible(el, cb) {
    if (!io) { cb(); return; }
    waiting.set(el, cb);
    io.unobserve(el);
    io.observe(el);                      // fires immediately if already on screen
  }

  /* ---------------------------------------------------------- core runner */
  function cancel(el) {
    el.__animId = (el.__animId || 0) + 1;
    if (el.__raf) cancelAnimationFrame(el.__raf);
    if (io) io.unobserve(el);
    waiting.delete(el);
  }

  function run(el) {
    const spec = registry.get(el);
    if (!spec) return;
    cancel(el);
    const id = el.__animId;
    const duration = spec.duration || 1000;
    const easing = EASE[spec.ease || "outCubic"];
    let t0 = null;
    const loop = (now) => {
      if (el.__animId !== id) return;                 // cancelled / replaced
      if (t0 === null) t0 = now;
      const p = clamp01((now - t0) / duration);
      try {
        const out = spec.frame ? spec.frame(easing(p), p) : null;
        if (out) Plotly.restyle(el, out.data, out.idx);
      } catch (err) {
        console.error("[anim frame]", err);
        spec.finish();
        return;
      }
      if (p < 1) el.__raf = requestAnimationFrame(loop);
      else spec.finish();                             // land on the exact final picture
    };
    el.__raf = requestAnimationFrame(loop);
  }

  /** register an animated element (a Plotly chart div, or any element with a custom spec) */
  function chart(el, spec) {
    if (!el) return;
    cancel(el);
    registry.set(el, spec);
    if (!on()) { spec.finish(); return; }
    spec.start();
    whenVisible(el, () => run(el));
  }

  function replayAll() {
    registry.forEach((spec, el) => {
      cancel(el);
      if (!on()) { spec.finish(); return; }
      spec.start();
      whenVisible(el, () => run(el));
    });
    revealPanels(true);
  }

  function finishAll() {
    registry.forEach((spec, el) => { cancel(el); spec.finish(); });
    document.body.classList.add("no-anim");
  }

  function setEnabled(v) {
    enabled = !!v;
    if (!on()) finishAll();
    else { document.body.classList.remove("no-anim"); replayAll(); }
  }

  /* ------------------------------------------------------ number counters */
  /** animate a text element from its current number to `to` (used by what-if sliders) */
  function number(el, to, fmt, ms = 350) {
    if (!el) return;
    if (!on()) { el.textContent = fmt(to); el.__num = to; return; }
    const from = el.__num ?? 0;
    const id = (el.__numId = (el.__numId || 0) + 1);
    const t0 = performance.now();
    const step = (now) => {
      if (el.__numId !== id) return;
      const p = clamp01((now - t0) / ms);
      el.textContent = fmt(lerp(from, to, EASE.outCubic(p)));
      el.__num = lerp(from, to, EASE.outCubic(p));
      if (p < 1) requestAnimationFrame(step); else { el.textContent = fmt(to); el.__num = to; }
    };
    requestAnimationFrame(step);
  }

  /** KPI style count-up: 0 -> target when it scrolls into view */
  function countUp(el, target, fmt, ms = 1200) {
    chart(el, {
      duration: ms, ease: "outCubic",
      start() { el.textContent = fmt(0); },
      frame(e) { el.textContent = fmt(target * e); return null; },
      finish() { el.textContent = fmt(target); },
    });
  }

  /* ---------------------------------------------- CSS reveal (treemap etc.) */
  function pop(el) {
    el.classList.add("pop-target");
    chart(el, {
      duration: 800,
      start() { el.__popped = false; el.classList.add("pop-start"); void el.offsetWidth; },
      frame() {                                       // first frame flips the class; CSS transition does the rest
        if (!el.__popped) { el.classList.remove("pop-start"); el.__popped = true; }
        return null;
      },
      finish() { el.classList.remove("pop-start"); },
    });
  }

  /* ------------------------------------------------------- panel fade-up */
  let panelIO = null;
  function revealPanels(restart = false) {
    const panels = document.querySelectorAll(".panel");
    if (!on()) { panels.forEach((p) => p.classList.add("in")); document.body.classList.remove("anim-ready"); return; }
    document.body.classList.add("anim-ready");
    if (!("IntersectionObserver" in window)) { panels.forEach((p) => p.classList.add("in")); return; }
    if (panelIO) panelIO.disconnect();
    panelIO = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) {
          en.target.classList.add("in");
          panelIO.unobserve(en.target);
          setTimeout(() => { en.target.style.transitionDelay = ""; }, 1400);   // keep hover effects snappy
        }
      });
    }, { threshold: 0.08 });
    panels.forEach((p, i) => {
      if (restart) p.classList.remove("in");
      p.style.transitionDelay = `${(i % 6) * 60}ms`;
      panelIO.observe(p);
    });
  }

  mq.addEventListener?.("change", () => setEnabled(enabled));

  return { chart, replayAll, setEnabled, on, quiet, number, countUp, pop, revealPanels, EASE, clamp01, lerp, stagger, rng };
})();