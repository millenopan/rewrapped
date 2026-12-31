/* Rewrapped — the page's mood: soft blobs that breathe behind everything, a
 * little quicker while you scroll, and one very quiet ambient bed once you tap.
 *
 * The blobs frame the splash only and scroll away with it, so the sections
 * below keep a calm background. The music (Night drift from
 * ambient.js) goes through its own quiet gain: it ducks out whenever a song
 * preview plays, the story is open, the tab is hidden or sound is off. */
const Mood = (() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const COLORS = [[29, 185, 84], [58, 166, 217], [42, 183, 202], [124, 108, 230], [30, 215, 96], [58, 120, 217]];
  const SCALE = 0.5;           // half resolution: soft gradients don't need more, and it keeps them smooth
  const LEVEL = 0.32;          // the music's loudness against a hover song (1)
  let cv, ctx, blobs = [], t = 0, speed = 1, lastY = scrollY, lastT = 0, raf = 0;

  /* ---------- blobs ---------- */
  function layout() {
    const pageH = Math.max(document.documentElement.scrollHeight, innerHeight);
    const n = 3;  // the splash only
    const rnd = mulberry(7);
    blobs = Array.from({ length: n }, (_, i) => ({
      x: i < 3 ? [0.12, 0.88, 0.5][i] : 0.08 + rnd() * 0.84,      // the first three frame the splash
      y: i < 3 ? [0.05, 0.18, 0.95][i] * innerHeight : innerHeight * 0.6 + rnd() * (pageH - innerHeight * 0.4),
      r: (i < 3 ? 0.42 : 0.28 + rnd() * 0.14),                      // share of the viewport's long side
      c: COLORS[i % COLORS.length],
      a: i < 3 ? [0.3, 0.24, 0.17][i] : 0.15 + rnd() * 0.09,
      beat: 3.6 + rnd() * 3.4,                                      // seconds per breath
      ph: rnd() * Math.PI * 2,
      dx: 0.025 + rnd() * 0.03, dy: 0.02 + rnd() * 0.03, w: 0.05 + rnd() * 0.05,
    }));
  }
  function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }

  function size() {
    cv.width = Math.ceil(innerWidth * SCALE);
    cv.height = Math.ceil(innerHeight * SCALE);
  }

  function draw() {
    const W = cv.width, H = cv.height, long = Math.max(innerWidth, innerHeight) * SCALE;
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    const y0 = scrollY * 0.82;  // blobs drift up a touch slower than the page: depth
    const fade = Math.max(0, 1 - scrollY / (innerHeight * 0.9));  // gone once the splash has scrolled off
    if (!fade) return;
    const hero = document.getElementById("hero"), bottom = hero ? hero.getBoundingClientRect().bottom * SCALE : H;
    if (bottom <= 0) return;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, bottom); ctx.clip();  // the splash only, like its old background
    for (const b of blobs) {
      const breath = Math.sin((t / b.beat) * Math.PI * 2 + b.ph);            // -1..1
      const x = (b.x + Math.sin(t * b.w + b.ph) * b.dx) * W;
      const y = (b.y - y0) * SCALE + Math.cos(t * b.w * 0.8 + b.ph) * b.dy * H;
      const r = b.r * long * (1 + 0.13 * breath);
      if (y + r < 0 || y - r > H) continue;
      const a = b.a * fade * (0.72 + 0.28 * (breath + 1) / 2);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${b.c},${a})`);
      g.addColorStop(0.55, `rgba(${b.c},${a * 0.45})`);
      g.addColorStop(1, `rgba(${b.c},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.restore();
    ctx.globalCompositeOperation = "source-over";
  }

  function frame(now) {
    raf = 0;
    const dt = Math.min(0.1, lastT ? (now - lastT) / 1000 : 0.016);
    lastT = now;
    // scrolling quickens the breathing: speed eases toward 1 + scroll pace
    const v = Math.abs(scrollY - lastY) / Math.max(dt, 0.001);
    lastY = scrollY;
    const want = 1 + Math.min(4, v / 450);
    speed += (want - speed) * (want > speed ? 0.25 : 0.04);
    t += dt * speed;
    draw();
    loop();
  }
  function loop() {
    if (scrollY > innerHeight * 1.2) { draw(); return; }  // splash scrolled away: rest
    if (raf || reduce.matches || document.hidden || (typeof S !== "undefined" && S.open)) return;
    raf = requestAnimationFrame(frame);
  }

  /* ---------- music ---------- */
  let started = false, gain = null, run = null, pill = null;
  function start() {
    if (started || !Sound.on || !Sound.audio() || typeof Ambients === "undefined") return;
    started = true;
    gain = Sound.ctx.createGain();
    gain.gain.value = 0;
    gain.connect(Sound.master);
    run = Ambients.drift.start(Sound.ctx, gain);
    Sound.ctx.resume?.();
    sync();
  }
  function sync() {
    const busy = typeof S !== "undefined" && S.open;
    const ask = !started && Sound.on && !busy;
    if (pill) pill.classList.toggle("show", ask && scrollY < innerHeight * 0.35);  // only over the splash
    document.documentElement.classList.toggle("mood-wait", ask);  // room for the pill above the splash
    if (!gain) return;
    const quiet = !Sound.on || busy || document.hidden || (typeof Preview !== "undefined" && Preview.playing);
    const to = quiet ? 0 : LEVEL;
    if (gain._to !== to) {          // start a fade only when the target changes
      gain._to = to;
      Sound.ramp(gain.gain, to, quiet ? 0.6 : 2.2);
    }
  }

  function init() {
    cv = document.createElement("canvas");
    cv.id = "mood-bg";
    cv.setAttribute("aria-hidden", "true");
    document.body.prepend(cv);
    ctx = cv.getContext("2d");
    size(); layout(); draw();
    addEventListener("resize", () => { size(); layout(); draw(); });
    addEventListener("scroll", () => { if (reduce.matches) draw(); else loop(); sync(); }, { passive: true });
    new ResizeObserver(() => layout()).observe(document.body);
    document.addEventListener("visibilitychange", () => { loop(); sync(); });
    reduce.addEventListener?.("change", () => { draw(); loop(); });
    loop();

    pill = document.createElement("button");
    pill.type = "button";
    pill.className = "mood-start";
    pill.innerHTML = `<span class="mood-eq" aria-hidden="true"><i></i><i></i><i></i></span>Tap anywhere to start the music`;
    document.body.append(pill);
    // any first tap on the page starts it (not the sound button itself, which may be turning sound off)
    document.addEventListener("pointerdown", (e) => { if (!e.target.closest?.("#dash-sound")) start(); }, true);
    document.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") start(); }, true);
    setInterval(() => { sync(); loop(); }, 300);
    sync();
  }

  init();
  return { start, sync };
})();
