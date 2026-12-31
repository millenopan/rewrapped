/* Rewrapped — story player.
 *
 * A scene = one moment of the story: palette, background visual, duration,
 * and a timeline of beats (ms offsets) that reveal its parts. One rAF clock
 * drives beats, the progress bar and auto-advance, so pause / skip / jump
 * all stay in sync. Scenes cross-fade; the #1 song scene plays its 30 s
 * preview when sound is on.
 */

const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const DAY_HIGHLIGHT = 2.2;  // seconds into Biggest day when the day lights up

/* ================= background visuals (canvas) =================
 * fn(canvas, opts) -> { stop() }.  opts.pal = palette, opts.data = numbers.
 * Under reduced motion each draws one still frame. */

function fitCanvas(cv) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const r = cv.getBoundingClientRect();
  cv.width = Math.max(1, Math.round(r.width * dpr));
  cv.height = Math.max(1, Math.round(r.height * dpr));
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: r.width, h: r.height };
}

/* Runs draw(t) every frame. endT is when the animation has said everything;
 * rush(secs) fast-forwards there in secs (Skip ahead), then it carries on as normal.
 * from = {t, rate} picks up where an earlier run left off (after a resize). */
function animate(draw, endT = 2.5, from = null) {
  let raf = 0, stopped = false, last = performance.now(), t = from ? from.t : 0, rate = from ? from.rate : 1;
  const frame = (now) => {
    if (stopped) return;
    const dt = Math.min(0.1, (now - last) / 1000);  // a stalled frame doesn't jump the picture ahead
    if (!S.paused || rate > 1) t += dt * rate;
    if (rate > 1 && t >= endT) rate = 1;
    last = now;
    draw(t);
    raf = requestAnimationFrame(frame);
  };
  if (REDUCED) draw(endT); else { draw(t); raf = requestAnimationFrame(frame); }
  return {
    stop() { stopped = true; cancelAnimationFrame(raf); },
    rush(secs = 1) { if (t < endT) rate = Math.max(1, (endT - t) / secs); },
    running() { return !REDUCED && t < endT; },
    state() { return { t, rate }; },
  };
}

function blobsDrawer(ctx, w, h, pal) {
  const blobs = [0, 1, 2, 3].map((i) => ({ x: [0.2, 0.85, 0.5, 0.1][i], y: [0.15, 0.3, 0.85, 0.7][i], r: [0.7, 0.55, 0.8, 0.5][i], s: 0.13 + i * 0.05, p: i * 1.7 }));
  const cols = [pal.accent, pal.bg1, pal.soft, pal.bg2];
  return (t) => {
    ctx.globalCompositeOperation = "lighter";
    blobs.forEach((b, i) => {
      const x = (b.x + 0.12 * Math.sin(t * b.s + b.p)) * w;
      const y = (b.y + 0.1 * Math.cos(t * b.s * 1.3 + b.p)) * h;
      const r = b.r * Math.max(w, h) * 0.55;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, cols[i].replace(")", " / 0.32)"));
      g.addColorStop(1, cols[i].replace(")", " / 0)"));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    ctx.globalCompositeOperation = "source-over";
  };
}

const Visuals = {
  /* soft drifting colour fields — the default backdrop */
  blobs(cv, { pal, from }) {
    const { ctx, w, h } = fitCanvas(cv);
    const draw = blobsDrawer(ctx, w, h, pal);
    return animate((t) => { ctx.clearRect(0, 0, w, h); draw(t); }, 2.5, from);
  },

  /* slow rotating rays behind a reveal */
  rays(cv, { pal, from }) {
    const { ctx, w, h } = fitCanvas(cv);
    const n = 18;
    return animate((t) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2, cy = h * 0.4, R = Math.hypot(w, h);
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2 + t * 0.08;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, R, a0, a0 + Math.PI / n * 0.9);
        ctx.closePath();
        ctx.fillStyle = (i % 2 ? pal.accent : pal.soft).replace(")", " / 0.07)");
        ctx.fill();
      }
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.min(w, h) * 0.6);
      g.addColorStop(0, pal.accent.replace(")", " / 0.35)"));
      g.addColorStop(1, pal.accent.replace(")", " / 0)"));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }, 2.5, from);
  },

  /* bold diagonal bands — intro and outro */
  bands(cv, { pal, from }) {
    const { ctx, w, h } = fitCanvas(cv);
    const cols = [pal.accent, pal.soft, pal.bg1, pal.accent];
    return animate((t) => {
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate(-0.42);
      const bw = Math.max(w, h) * 0.16;
      for (let i = -6; i < 7; i++) {
        const off = ((t * 28) % (bw * 4));
        ctx.fillStyle = cols[(i + 60) % 4].replace(")", ` / ${i % 2 ? 0.14 : 0.24})`);
        ctx.fillRect(i * bw * 2 + off - bw * 4, -h * 1.2, bw, h * 2.4);
      }
      ctx.restore();
    }, 2.5, from);
  },

  /* a day, midnight to midnight: one bar per hour, grouped into the parts of
   * the day the headline talks about; that part lights up and the busiest hour
   * gets its label */
  clock(cv, { pal, data, from }) {
    const { ctx, w, h } = fitCanvas(cv);
    const max = Math.max(...data, 1), peak = data.indexOf(max);
    // shortened labels are capitals (like JUL, MON); once one band needs the short form, all use it
    const BANDS = [[0, 5, "Night", "NIGHT"], [5, 12, "Morning", "MORN"], [12, 17, "Afternoon", "AFT"], [17, 21, "Evening", "EVE"], [21, 24, "Late", "LATE"]];
    const hot = BANDS.findIndex(([a, b]) => peak >= a && peak < b);
    const x0 = w * 0.07, x1 = w * 0.93, slot = (x1 - x0) / 24, bw = slot * 0.62;
    const base = h * 0.37, tall = h * 0.2, top = base - tall - h * 0.045;
    const fs = Math.max(11, w * 0.024), small = Math.max(10, w * 0.019);
    const font = (wt, px) => `${wt} ${px}px Inter, system-ui, sans-serif`;
    const fmtH = (i) => `${i % 12 || 12} ${i < 12 || i === 24 ? "AM" : "PM"}`;
    const ease = (u) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);
    ctx.font = font(700, fs);
    const useShort = BANDS.some(([a, b, long]) => ctx.measureText(long).width > (b - a) * slot - 10);
    return animate((t) => {
      ctx.clearRect(0, 0, w, h);
      const lit = ease((t - 1.7) / 0.6);  // the busiest part of the day lights up once the bars are in
      // bands behind the bars, with their names under the baseline
      BANDS.forEach(([a, b, long, short], k) => {
        const bx = x0 + a * slot + 2, bwid = (b - a) * slot - 4;
        const on = k === hot ? lit : 0;
        ctx.fillStyle = pal.soft.replace(")", ` / ${(0.05 + 0.13 * on).toFixed(3)})`);
        ctx.beginPath(); ctx.roundRect(bx, top, bwid, base - top + h * 0.075, Math.min(14, slot * 0.5)); ctx.fill();
        ctx.font = font(k === hot ? 700 : 600, fs);
        const label = useShort ? short : long;
        ctx.fillStyle = k === hot ? `rgba(255,255,255,${(0.6 + 0.4 * lit).toFixed(2)})` : "rgba(255,255,255,0.55)";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(label, bx + bwid / 2, base + h * 0.04);
      });
      // the bars grow left to right, like the day going by
      for (let i = 0; i < 24; i++) {
        const g = ease((t - 0.2 - i * 0.055) / 0.5);
        if (!g) continue;
        const bh = Math.max(3, tall * (data[i] / max) * g);
        const x = x0 + i * slot + (slot - bw) / 2;
        ctx.fillStyle = i === peak ? pal.accent : pal.soft.replace(")", ` / ${(0.45 + 0.15 * (BANDS[hot][0] <= i && i < BANDS[hot][1] ? lit : 0)).toFixed(2)})`);
        ctx.beginPath(); ctx.roundRect(x, base - bh, bw, bh, [Math.min(bw / 2, 6), Math.min(bw / 2, 6), 1, 1]); ctx.fill();
      }
      // hour ticks along the bottom
      ctx.font = font(500, small); ctx.fillStyle = "rgba(255,255,255,0.45)";
      [0, 6, 12, 18, 24].forEach((i) => {
        ctx.textAlign = i === 0 ? "left" : i === 24 ? "right" : "center";
        ctx.fillText(fmtH(i), x0 + i * slot, base + h * 0.1);
      });
      // the busiest hour, called out above its bar
      if (lit) {
        const x = x0 + peak * slot + slot / 2, y = base - tall - h * 0.012;
        const text = fmtH(peak);
        ctx.font = font(700, fs);
        const tw = ctx.measureText(text).width + fs * 1.1, th = fs * 1.7;
        const lx = Math.max(x0, Math.min(x1 - tw, x - tw / 2));
        ctx.globalAlpha = lit;
        ctx.fillStyle = pal.accent;
        ctx.beginPath(); ctx.roundRect(lx, y - th - (1 - lit) * 6, tw, th, th / 2); ctx.fill();
        ctx.fillStyle = pal.bg0; ctx.textAlign = "center";
        ctx.fillText(text, lx + tw / 2, y - th / 2 - (1 - lit) * 6);
        ctx.globalAlpha = 1;
      }
    }, 2.4, from);
  },

  /* a year of days: every day pops in, then the biggest one lights up and glows */
  days(cv, { pal, data, from }) {
    const { ctx, w, h } = fitCanvas(cv);
    const { days, peak } = data;
    const max = Math.max(...days.map((d) => d[1]), 1);
    // fit the grid into the band between the title and the numbers
    const n = Math.max(1, days.length), boxW = w * 0.84, boxH = h * 0.3;
    const cols = Math.max(7, Math.ceil(Math.sqrt(n * boxW / boxH)));
    const rows = Math.ceil(n / cols);
    const size = Math.min(boxW / cols, boxH / rows);
    const x0 = (w - size * cols) / 2, y0 = h * 0.47 - (size * rows) / 2;
    const LOAD = 1.7, POP = 0.35, H = DAY_HIGHLIGHT;  // seconds: all days in, one day's pop, the highlight
    const pi = days.findIndex((d) => d[0] === peak);
    const pop = (u) => u <= 0 ? 0 : u >= 1 ? 1 : 1 + 2.2 * Math.pow(u - 1, 3) + 1.2 * Math.pow(u - 1, 2);  // eases out past 1, settles
    const box = (i, s) => {
      const x = x0 + (i % cols) * size, y = y0 + Math.floor(i / cols) * size;
      ctx.beginPath(); ctx.roundRect(x + (size - s) / 2, y + (size - s) / 2, s, s, s * 0.25);
    };
    return animate((t) => {
      ctx.clearRect(0, 0, w, h);
      // highlight: 0 → 1 over half a second, once every day is in
      const hl = Math.max(0, Math.min(1, (t - H) / 0.5)), hle = 1 - Math.pow(1 - hl, 3);
      days.forEach(([, v], i) => {
        const p = pop((t - 0.15 - (i / n) * LOAD) / POP);
        if (!p) return;
        const l = Math.sqrt(v / max);
        ctx.fillStyle = pal.soft.replace(")", ` / ${(0.1 + 0.6 * l) * (1 - 0.45 * hle)})`);  // the rest dim a little
        box(i, size * 0.72 * p);
        ctx.fill();
      });
      if (pi < 0 || !hl) return;
      const breathe = 0.5 + 0.5 * Math.sin((t - H) * 3.2 - Math.PI / 2);
      const s = size * 0.72 * (1 + hle * (0.32 + 0.14 * breathe));
      ctx.save();
      ctx.shadowColor = pal.accent;
      ctx.shadowBlur = size * hle * (1.8 + 1 * breathe);
      ctx.fillStyle = `hsl(${pal.hue} 100% 84%)`;  // a bright core inside the accent-coloured glow
      ctx.globalAlpha = hle;
      box(pi, s); ctx.fill(); ctx.fill();  // twice: a fuller glow
      ctx.restore();
    }, H + 0.6, from);
  },

  /* dot-matrix world, framed on the places you went; flights draw in order */
  flights(cv, { pal, data, from }) {
    const { ctx, w, h } = fitCanvas(cv);
    const { places, flights, home, timing, withYear } = data;
    const codes = [...new Set([home, ...flights.flatMap((f) => [f.from, f.to])])].filter((c) => places[c]);
    // the narrowest band of longitudes that holds every place (may cross the date line)
    const lons = codes.map((c) => places[c][1]).sort((a, b) => a - b);
    let gap = -1, gi = 0;
    lons.forEach((l, i) => {
      const g = (i + 1 < lons.length ? lons[i + 1] : lons[0] + 360) - l;
      if (g > gap) { gap = g; gi = i; }
    });
    const covered = lons.length > 1 ? 360 - gap : 0;
    const west = lons.length > 1 ? lons[(gi + 1) % lons.length] : lons[0] || 0;
    const lon0 = west + covered / 2;
    const lats = codes.map((c) => places[c][0]);
    const lat0 = lats.length ? (Math.max(...lats) + Math.min(...lats)) / 2 : 20;
    const spanLon = Math.min(360, Math.max(80, covered * 1.35 + 30));
    const spanLat = Math.max(40, (Math.max(...lats, 0) - Math.min(...lats, 0)) * 1.4 + 30);
    const boxW = w * 0.94, boxH = h * 0.4, cx = w / 2, cy = h * 0.33;
    const k = Math.min(boxW / spanLon, boxH / spanLat);
    const wrap = (d) => ((d + 540) % 360) - 180;
    const proj = (lat, lon) => [cx + wrap(lon - lon0) * k, cy - (lat - lat0) * k];

    // land dots, drawn once
    const land = document.createElement("canvas");
    const dpr = cv.width / w;
    land.width = cv.width; land.height = cv.height;
    const lc = land.getContext("2d");
    lc.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = Math.max(0.7, WORLD.step * k * 0.3);
    lc.fillStyle = "rgba(255,255,255,0.22)";
    WORLD.rows.forEach((row, ri) => {
      const lat = WORLD.top - (ri + 0.5) * WORLD.step;
      for (let ci = 0; ci < WORLD.cols; ci++) {
        if (!((parseInt(row[ci >> 2], 16) >> (3 - (ci & 3))) & 1)) continue;
        const [x, y] = proj(lat, -180 + (ci + 0.5) * WORLD.step);
        if (x < -r || x > w + r || y < -r || y > h + r) continue;
        lc.beginPath(); lc.arc(x, y, r, 0, Math.PI * 2); lc.fill();
      }
    });
    const fade = lc.createLinearGradient(0, cy + boxH * 0.55, 0, cy + boxH * 0.95);
    fade.addColorStop(0, "rgba(0,0,0,0)"); fade.addColorStop(1, "rgba(0,0,0,1)");
    lc.globalCompositeOperation = "destination-out";
    lc.fillStyle = fade; lc.fillRect(0, cy + boxH * 0.55, w, h);

    const legs = flights.filter((f) => places[f.from] && places[f.to]).map((f, i) => {
      const a = proj(...places[f.from]), b = proj(...places[f.to]);
      const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - Math.max(18, dist * 0.32)];
      return { a, b, c, f, t0: timing[i].t0, fly: timing[i].fly };
    });
    const pt = (L, u) => [
      (1 - u) ** 2 * L.a[0] + 2 * (1 - u) * u * L.c[0] + u * u * L.b[0],
      (1 - u) ** 2 * L.a[1] + 2 * (1 - u) * u * L.c[1] + u * u * L.b[1]];
    const seen = new Set([home]);
    let boxes = [];  // labels drawn this frame, to keep them from overlapping
    const label = (code, [x, y], strong) => {
      const fs = Math.max(11, w * 0.026);
      ctx.font = `${strong ? 700 : 600} ${fs}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = strong ? "#fff" : "rgba(255,255,255,0.75)";
      const text = code === home ? "Home" : countryName(code);
      const tw = ctx.measureText(text).width;
      const align = x > w * 0.8 ? "right" : x < w * 0.2 ? "left" : "center";
      const left = align === "right" ? x - tw : align === "left" ? x : x - tw / 2;
      const off = Math.max(10, w * 0.022);
      for (const ty of [y - off, y + off + fs * 0.9, y - off - fs * 1.2]) {
        const box = [left - 3, ty - fs, left + tw + 3, ty + 3];
        if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
        boxes.push(box);
        ctx.textAlign = align;
        ctx.fillText(text, x, ty);
        return;
      }
    };

    const endT = legs.length ? legs[legs.length - 1].t0 + legs[legs.length - 1].fly + 0.05 : 1;
    return animate((t) => {
      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = Math.min(1, t / 0.8);
      ctx.drawImage(land, 0, 0, w, h);
      ctx.globalAlpha = 1;
      let active = null, current = null;  // the leg in the air; the latest leg (its caption stays while the card shows)
      legs.forEach((L) => {
        const u = Math.max(0, Math.min(1, (t - L.t0) / L.fly));
        if (t >= L.t0) current = L;
        if (u <= 0) return;
        const ease = 1 - Math.pow(1 - u, 3);
        ctx.strokeStyle = u < 1 ? pal.soft : pal.soft.replace(")", " / 0.45)");
        ctx.lineWidth = u < 1 ? 2.4 : 1.6;
        ctx.setLineDash(u < 1 ? [] : [4, 5]);
        ctx.beginPath();
        const steps = 40;
        for (let s = 0; s <= steps * ease; s++) {
          const [x, y] = pt(L, s / steps);
          s ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        if (u < 1) {
          active = L;
          const [x, y] = pt(L, ease);
          const g = ctx.createRadialGradient(x, y, 0, x, y, 14);
          g.addColorStop(0, "rgba(255,255,255,0.9)"); g.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 14, 0, Math.PI * 2); ctx.fill();
        } else seen.add(L.f.to);
      });
      boxes = [];
      // labels: the place being flown to first, then home, then the rest
      const focus = active || current;  // the place flown to stays bold while its card shows
      const order = [...codes].sort((a, b) => (focus && b === focus.f.to) - (focus && a === focus.f.to) || (b === home) - (a === home));
      order.forEach((c) => {
        if (!seen.has(c) && !(active && (active.f.from === c || active.f.to === c))) return;
        const p = proj(...places[c]);
        const isHome = c === home;
        const pulse = 1 + 0.25 * Math.sin(t * 3 + p[0]);
        ctx.fillStyle = isHome ? "#fff" : pal.accent;
        ctx.beginPath(); ctx.arc(p[0], p[1], (isHome ? 4.5 : 5.5) * pulse, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.8)"; ctx.lineWidth = 1.5; ctx.stroke();
        label(c, p, focus && focus.f.to === c);
      });
      // the latest leg, spelled out (with the year in All time)
      if (current) {
        const active = current;
        ctx.font = `700 ${Math.max(12, w * 0.03)}px Inter, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillStyle = "rgba(255,255,255,0.92)";
        const fromName = active.f.from === home ? "Home" : countryName(active.f.from);
        const to = active.f.to === home ? "home" : countryName(active.f.to);
        ctx.fillText(`${fmtDate(active.f.date, { month: "short", day: "numeric", year: withYear ? "numeric" : undefined })}  ·  ${fromName} → ${to}`, cx, h * 0.115);
      }
    }, endT, from);
  },

  /* one dot per new artist */
  dots(cv, { pal, data, from }) {
    const { ctx, w, h } = fitCanvas(cv);
    const n = Math.min(600, Math.max(1, data.count));
    const rnd = (i) => { const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
    const pts = Array.from({ length: n }, (_, i) => ({ x: rnd(i), y: rnd(i + 999), d: rnd(i + 5) }));
    return animate((t) => {
      ctx.clearRect(0, 0, w, h);
      const shown = Math.min(n, Math.floor((t / 2.4) * n));
      for (let i = 0; i < shown; i++) {
        const p = pts[i];
        const tw = 0.5 + 0.5 * Math.sin(t * 2 + p.d * 9);
        ctx.fillStyle = (p.d > 0.85 ? pal.accent : pal.soft).replace(")", ` / ${0.25 + 0.55 * tw})`);
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, 1.6 + p.d * 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }, 2.5, from);
  },

  /* stars rushing past, like flying through space; boost(v) speeds it up or calms it */
  stars(cv, { pal, from }) {
    const { ctx, w, h } = fitCanvas(cv);
    const back = blobsDrawer(ctx, w, h, pal);
    const N = Math.round(Math.min(320, (w * h) / 2400));
    const cx = w / 2, cy = h * 0.47, sc = Math.max(w, h) * 0.32;
    const fresh = (s, far) => { s.x = Math.random() * 2 - 1; s.y = Math.random() * 2 - 1; s.z = far ? 1 : 0.15 + Math.random() * 0.85; s.c = Math.random(); return s; };
    const st = Array.from({ length: N }, () => fresh({}, false));
    // after a resize, carry on at the same pace (a boost in progress stays)
    let speed = from?.speed ?? 0.09, target = from?.target ?? 0.09, last = from ? from.t : 0;
    const anim = animate((t) => {
      const dt = Math.min(0.05, Math.max(0, t - last)); last = t;
      speed += (target - speed) * Math.min(1, dt * 2.2);
      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = 0.55; back(t); ctx.globalAlpha = 1;
      ctx.lineCap = "round";
      for (const s of st) {
        const z0 = s.z;
        s.z -= speed * dt;
        if (s.z <= 0.04) { fresh(s, true); continue; }
        const x = cx + (s.x * sc) / s.z, y = cy + (s.y * sc) / s.z;
        if (x < -40 || x > w + 40 || y < -40 || y > h + 40) { fresh(s, true); continue; }
        const tail = Math.min(z0 + speed * 0.07, 1.2);
        const x1 = cx + (s.x * sc) / tail, y1 = cy + (s.y * sc) / tail;
        const near = 1 - s.z;
        ctx.strokeStyle = (s.c > 0.8 ? pal.accent : s.c > 0.4 ? pal.soft : "hsl(0 0% 100%)").replace(")", ` / ${(0.15 + near * 0.75).toFixed(2)})`);
        ctx.lineWidth = 0.6 + near * 2.2;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x, y); ctx.stroke();
      }
    }, 2.5, from);
    return { ...anim, state: () => ({ ...anim.state(), speed, target }), boost(v) { target = v; } };
  },

  /* equaliser along the bottom; follows the preview when one is playing */
  eq(cv, { pal, from }) {
    const { ctx, w, h } = fitCanvas(cv);
    const n = 32;
    const back = blobsDrawer(ctx, w, h, pal);
    return animate((t) => {
      ctx.clearRect(0, 0, w, h);
      back(t);
      const levels = Sound.levels(n);
      const bw = w / n;
      for (let i = 0; i < n; i++) {
        const synth = 0.25 + 0.2 * Math.sin(t * 3.1 + i * 0.7) + 0.15 * Math.sin(t * 5.3 + i * 1.9);
        const v = levels ? levels[i] : synth * 0.6;
        const bh = Math.max(3, v * h * 0.1);
        ctx.fillStyle = pal.accent.replace(")", " / 0.45)");
        ctx.beginPath();
        ctx.roundRect(i * bw + bw * 0.2, h - bh - 4, bw * 0.6, bh, 3);
        ctx.fill();
      }
    }, 2.5, from);
  },
};

/* ================= sound (30 s previews) =================
 * Two decks so songs can crossfade. A cue is a key, or {key, lofi, at}:
 * lofi plays the song soft, muffled and warm, with an echo, a small room and
 * a touch of tape wobble, so it sits behind the scene. When the next cue is
 * the same song, it keeps playing from where it is and the sound opens up
 * (or closes down) in place. Scenes without a song get a soft ambient pad. Every song is levelled to the same loudness first.
 * Effects and levelling need a CORS-safe source; otherwise the song just
 * plays quieter. `at` starts the clip part-way in. */
const Sound = {
  // on at every visit; muting lasts until the tab is closed
  on: (localStorage.removeItem("rewrap-sound"), sessionStorage.getItem("rewrap-sound") !== "0"),
  deck: null, ctx: null, analyser: null, buf: null, urls: {}, cueId: 0,
  level: {},  // key -> gain that brings the track to a common loudness (or the promise of one)
  media: {},  // url -> promise of { src, gain }: each clip is downloaded once
  ready: {},  // url -> { src, gain } once it has arrived

  // Spotify's own 30 s previews only: static files, no API call to play them
  async url(key) {
    if (key in this.urls) return this.urls[key];
    const a = R.art[key];
    return (this.urls[key] = (a && a.preview) || null);
  },

  has(key) { const a = key && R.art[key]; return !!(a && a.preview); },

  // resolve a cue's song early and, with sound on, fetch and level it ahead of time
  prepare(cue) { const c = this.norm(cue); if (c) { this.url(c.key); if (this.on) this.measure(c.key); } },

  routable(u) { return !!u && (u.startsWith("/") || /^https:\/\/p\.scdn\.co\//.test(u)); },

  // what an <audio> should play: the copy already downloaded, else the link itself
  src(u) { return (this.ready[u] && this.ready[u].src) || u; },

  // Download a clip once. Its bytes become a local blob that playback reuses,
  // and the same bytes are decoded once to measure its loudness: the louder
  // passages (70th percentile of 0.4 s windows), turned into a gain toward a
  // common level. The decoded samples aren't kept, only the gain.
  load(u) {
    if (u in this.media) return this.media[u];
    return (this.media[u] = (async () => {
      let out = { src: null, gain: 1 };
      try {
        const res = await fetch(u);
        if (!res.ok) throw new Error(res.status);
        const bytes = await res.arrayBuffer();
        out.src = URL.createObjectURL(new Blob([bytes], { type: res.headers.get("content-type") || "audio/mpeg" }));
        if (this.audio()) {
          const b = await this.ctx.decodeAudioData(bytes);  // takes the bytes over; the blob has its own copy
          const d = b.getChannelData(0), win = Math.floor(b.sampleRate * 0.4), rms = [];
          for (let i = 0; i + win <= d.length; i += win) {
            let sum = 0;
            for (let j = i; j < i + win; j += 4) sum += d[j] * d[j];
            rms.push(Math.sqrt(sum / (win / 4)));
          }
          rms.sort((x, y) => x - y);
          const loud = rms[Math.floor(rms.length * 0.7)] || 0;
          out.gain = loud > 0.005 ? Math.max(0.35, Math.min(2.2, 0.15 / loud)) : 1;
        }
      } catch (e) { /* plays from the link, unlevelled */ }
      return (this.ready[u] = out);
    })());
  },

  // the levelling gain for a song: a number once known, else a promise of one
  measure(key) {
    if (key in this.level) return this.level[key];
    return (this.level[key] = (async () => {
      const u = await this.url(key);
      if (!this.routable(u) || !this.audio()) return (this.level[key] = 1);
      return (this.level[key] = (await this.load(u)).gain);
    })());
  },

  norm(cue) {
    if (!cue) return null;
    return typeof cue === "string" ? { key: cue } : cue.key ? cue : null;
  },

  audio() {
    if (!this.ctx) {
      try {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 128;
        // a gentle compressor after the decks catches peaks the levelling misses
        this.master = this.ctx.createDynamicsCompressor();
        this.master.threshold.value = -16; this.master.knee.value = 10; this.master.ratio.value = 3;
        this.master.connect(this.analyser);
        this.analyser.connect(this.ctx.destination);
        this.buf = new Uint8Array(this.analyser.frequencyBinCount);
      } catch (e) { this.ctx = null; }
    }
    if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
    return this.ctx;
  },

  // Lo-fi vs full sound, as settings of one chain, so a song can move between
  // them in place: muffled, warm, roomy and a touch of tape wobble, or clean.
  LOFI: { hp: 160, lp: 1900, warm: 4, presence: -5, echo: 0.26, verb: 0.42, wow: 0.0009, vol: 0.24 },
  FULL: { hp: 10, lp: 20000, warm: 0, presence: 0, echo: 0, verb: 0, wow: 0, vol: 0.9 },

  reverb() {  // a soft 2.4 s room, made once
    if (this.ir) return this.ir;
    const ctx = this.ctx, len = Math.floor(ctx.sampleRate * 2.4);
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    return (this.ir = b);
  },

  // source -> highpass -> wobble -> warmth -> presence dip -> lowpass -> dry / echo / room -> level -> fade -> master
  chain(deck, el) {
    const ctx = this.ctx, src = ctx.createMediaElementSource(el);
    const n = {};
    n.hp = ctx.createBiquadFilter(); n.hp.type = "highpass"; n.hp.Q.value = 0.5;
    n.wow = ctx.createDelay(0.1); n.wow.delayTime.value = 0.015;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.55;
    n.wowDepth = ctx.createGain(); n.wowDepth.gain.value = 0;
    lfo.connect(n.wowDepth); n.wowDepth.connect(n.wow.delayTime); lfo.start();
    n.warm = ctx.createBiquadFilter(); n.warm.type = "lowshelf"; n.warm.frequency.value = 240;
    n.presence = ctx.createBiquadFilter(); n.presence.type = "peaking"; n.presence.frequency.value = 3200; n.presence.Q.value = 0.8;
    n.lp = ctx.createBiquadFilter(); n.lp.type = "lowpass"; n.lp.Q.value = 0.4;
    const delay = ctx.createDelay(1); delay.delayTime.value = 0.38;
    const fb = ctx.createGain(); fb.gain.value = 0.3;
    const dark = ctx.createBiquadFilter(); dark.type = "lowpass"; dark.frequency.value = 1600;
    n.echo = ctx.createGain();
    const room = ctx.createConvolver(); room.buffer = this.reverb();
    n.verb = ctx.createGain();
    n.level = ctx.createGain(); n.fade = ctx.createGain(); n.fade.gain.value = 0;
    src.connect(n.hp); n.hp.connect(n.wow); n.wow.connect(n.warm); n.warm.connect(n.presence); n.presence.connect(n.lp);
    n.lp.connect(n.level);
    n.lp.connect(delay); delay.connect(dark); dark.connect(fb); fb.connect(delay); dark.connect(n.echo); n.echo.connect(n.level);
    n.lp.connect(room); room.connect(n.verb); n.verb.connect(n.level);
    n.level.connect(n.fade); n.fade.connect(this.master);
    deck.n = n; deck.gain = n.fade; deck.stopLfo = () => { try { lfo.stop(); } catch (e) { /* done */ } };
  },

  // move a deck's chain to lo-fi or full over `secs`
  shape(deck, lofi, secs) {
    const n = deck.n, P = lofi ? this.LOFI : this.FULL, t = this.ctx.currentTime, end = t + Math.max(0.02, secs);
    const to = (param, v, exp) => {
      param.cancelScheduledValues(t); param.setValueAtTime(param.value, t);
      if (exp) param.exponentialRampToValueAtTime(v, end); else param.linearRampToValueAtTime(v, end);
    };
    to(n.hp.frequency, P.hp, true); to(n.lp.frequency, P.lp, true);
    to(n.warm.gain, P.warm); to(n.presence.gain, P.presence);
    to(n.echo.gain, P.echo); to(n.verb.gain, P.verb); to(n.wowDepth.gain, P.wow);
  },

  async play(cue, { instant = false } = {}) {
    const c = this.norm(cue);
    if (!this.on) return;
    if (!c) { this.cueId++; this.retire(1400); this.ambient(true); return; }  // no song here: ambient bed
    const lofi = !!c.lofi;
    const d = this.deck;
    if (d && d.key === c.key) {
      // same song: keep playing from where it is; only the sound changes
      this.cueId++;
      if (d.el.paused && !S.paused) d.el.play().catch(() => {});
      d.target = (lofi ? this.LOFI : this.FULL).vol;
      if (d.lofi !== lofi) {
        d.lofi = lofi;
        const secs = lofi ? 1.4 : 2.6;  // opening up takes a little longer
        if (d.n) this.shape(d, lofi, secs);
        this.fadeDeck(d, d.target, secs * 1000);
      } else this.fadeDeck(d, d.target, 500);
      return;
    }
    const id = ++this.cueId;
    const u = await this.url(c.key);
    if (id !== this.cueId || !this.on || !S.open) return;  // a newer cue won
    this.retire(instant ? 150 : 1400);
    if (!u) { this.ambient(true); return; }  // this song has no preview
    const el = new Audio();
    const routed = this.routable(u) && this.audio();
    if (routed) el.crossOrigin = "anonymous";
    el.src = routed ? this.src(u) : u;  // the downloaded copy when it's here
    el.loop = true;  // a song can carry over several scenes
    el.volume = 0;
    const deck = { key: c.key, lofi, el, target: lofi ? this.LOFI.vol : this.FULL.vol, gain: null, n: null };
    if (routed) {
      try {
        this.chain(deck, el);
        this.shape(deck, lofi, 0);
        const lv = this.level[c.key], level = deck.n.level.gain;
        level.value = typeof lv === "number" ? lv : 1;
        if (typeof lv !== "number") {
          Promise.resolve(this.measure(c.key)).then((g) => {
            const t = this.ctx.currentTime;
            level.cancelScheduledValues(t); level.setValueAtTime(level.value, t); level.linearRampToValueAtTime(g, t + 1.2);
          });
        }
        el.volume = 1;
      } catch (e) { deck.gain = null; deck.n = null; el.volume = 0; }
    }
    if (!deck.gain) deck.target = lofi ? 0.3 : 0.85;  // no effects possible: just quieter
    if (c.at) el.addEventListener("loadedmetadata", () => { if (el.duration > c.at + 6) el.currentTime = c.at; }, { once: true });
    this.deck = deck;
    this.ambient(false);
    try { await el.play(); } catch (e) { this.ambient(true); return; }
    if (S.paused) el.pause();
    this.fadeDeck(deck, deck.target, instant ? 200 : 1200);
  },

  fadeDeck(deck, vol, ms, then) {
    clearTimeout(deck.done);
    if (deck.gain) {
      const g = deck.gain.gain, t = this.ctx.currentTime;
      g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(vol, t + ms / 1000);
      if (then) deck.done = setTimeout(then, ms + 60);
      return;
    }
    cancelAnimationFrame(deck.raf);
    const el = deck.el, v0 = el.volume, t0 = performance.now();
    const step = (now) => {
      const f = Math.min(1, (now - t0) / ms);
      el.volume = Math.max(0, Math.min(1, v0 + (vol - v0) * f));
      if (f < 1) deck.raf = requestAnimationFrame(step);
      else if (then) then();
    };
    deck.raf = requestAnimationFrame(step);
  },

  retire(ms) {
    const d = this.deck;
    if (!d) return;
    this.deck = null;
    this.fadeDeck(d, 0, ms, () => { d.el.pause(); d.el.removeAttribute("src"); d.el.load(); if (d.stopLfo) d.stopLfo(); });
  },

  levels(n) {
    const d = this.deck;
    if (!this.analyser || ((!d || d.el.paused) && !this.amb)) return null;
    this.analyser.getByteFrequencyData(this.buf);
    if (!this.buf.some((v) => v > 0)) return null;  // nothing routed through (no CORS)
    // log-spaced bins, highs lifted, laid out from the centre outwards
    const len = this.buf.length * 0.8, half = Math.ceil(n / 2), side = [];
    for (let i = 0; i < half; i++) {
      const a = Math.floor(Math.pow(len, i / half)), b = Math.max(a + 1, Math.floor(Math.pow(len, (i + 1) / half)));
      let s = 0;
      for (let j = a; j < b; j++) s += this.buf[j] || 0;
      side.push(Math.min(1, (s / (b - a) / 255) * (0.75 + i / half)));
    }
    return [...side.slice().reverse(), ...side].slice(0, n);
  },

  stop(ms = 500) { this.cueId++; this.retire(ms); this.ambient(false); },

  pause(p) {
    if (this.amb) this.ramp(this.amb.bus.gain, p ? 0 : this.amb.vol, p ? 0.3 : 1);
    const d = this.deck;
    if (!d) return;
    if (p) d.el.pause(); else d.el.play().catch(() => {});
  },

  ramp(param, v, secs) {
    const t = this.ctx.currentTime;
    param.cancelScheduledValues(t); param.setValueAtTime(param.value, t); param.linearRampToValueAtTime(v, t + secs);
  },

  /* A generated ambient bed for scenes without a song, or when a song has no
   * Spotify preview (see ambient.js). Three take turns, a new one each time
   * the bed starts: late-night keys, night drift, tide. */
  AMB_BEDS: ["keys", "drift", "tide"],
  ambN: 0,
  ambient(on) {
    if (!on) {
      const a = this.amb;
      if (!a) return;
      this.amb = null;
      a.stop(1.2);
      return;
    }
    if (!this.on || !this.audio()) return;
    const paused = S.open && S.paused;
    if (this.amb) { this.ramp(this.amb.bus.gain, paused ? 0 : this.amb.vol, 1); return; }
    const id = this.AMB_BEDS[this.ambN++ % this.AMB_BEDS.length], bed = Ambients[id];
    const run = bed.start(this.ctx, this.master);
    this.amb = { id, bus: run.bus, vol: bed.vol, stop: (secs) => run.stop(secs) };
    if (paused) this.ramp(run.bus.gain, 0, 0.3);
  },

  toggle() {
    this.on = !this.on;
    sessionStorage.setItem("rewrap-sound", this.on ? "1" : "0");
    renderSoundBtn();
    if (!this.on) { this.stop(300); if (window.Preview) Preview.stop(300); return; }
    const sc = S.open && S.scenes[S.i];
    if (sc) { this.play(currentCue(sc)); prepareScene(S.scenes[S.i + 1]); }  // the rest load as the story gets there
  },
};

// fetch and level a scene's songs ahead of time (only while sound is on)
function prepareScene(sc) {
  if (sc && Sound.on) [sc.audio, ...sc.beats.map((b) => b[1] && b[1].audio)].forEach((c) => Sound.prepare(c));
}

// the cue a scene is on right now: its own, or the last audio beat fired
function currentCue(sc) {
  const c = S.clock;
  let cue = sc.audio || null;
  if (c) sc.beats.slice(0, c.fired).forEach((b) => { if (b[1] && b[1].audio) cue = b[1].audio; });
  return cue;
}

function renderSoundBtn() {
  for (const b of [$("#story-sound"), $("#dash-sound")]) {
    if (!b) continue;
    b.setAttribute("aria-pressed", Sound.on ? "true" : "false");
    b.setAttribute("aria-label", Sound.on ? "Sound on" : "Sound off");
    b.classList.toggle("off", !Sound.on);
    b.innerHTML = soundIcon();
  }
}

function soundIcon() {
  return Sound.on
    ? `<svg viewBox="0 0 24 24" width="18" height="18"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>`
    : `<svg viewBox="0 0 24 24" width="18" height="18"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
}

/* ================= scene helpers ================= */

/* words that rise in one after another once their parent is revealed */
function kin(text, cls = "") {
  return `<span class="kin ${cls}">${String(text).split(/(\s+)/).map((w, i) =>
    /^\s+$/.test(w) ? w : `<span class="w" style="--i:${i}"><span>${esc(w)}</span></span>`).join("")}</span>`;
}

const PAL = {
  intro: paletteFrom("#1db954"),
  minutes: paletteFrom("#3aa6d9"),
  rhythm: paletteFrom("#0aa2c0"),
  discover: paletteFrom("#18b57a"),
  type: paletteFrom("#d43d8a"),
  outro: paletteFrom("#1db954"),
  travel: paletteFrom("#2f6fd6"),
  days: paletteFrom("#e0a10a"),
  months: paletteFrom("#7b5cff"),
  guessSong: paletteFrom("#5b4fd6"),
  guessArtist: paletteFrom("#b0379a"),
  thenNow: paletteFrom("#e0703a"),
  streak: paletteFrom("#e2483d"),
};

function palFor(key, fallback) {
  const a = R.art[key];
  return a && a.color && !a.hidden ? paletteFrom(a.color) : fallback;
}

function scene(o) {
  const sc = { dur: 8000, visual: "blobs", beats: [], ...o };
  sc.beats = [...sc.beats].sort((a, b) => a[0] - b[0]);  // the clock fires them in order
  return sc;
}

/* ================= flight pacing =================
 * Each flight gets its own time in the air and a pause after it lands.
 * A flight out to a trip is weighted by that trip: how long you stayed and how
 * much you listened there (half each, square-rooted so mid-sized trips still
 * register). Big trips fly slower and the story pauses on them; short ones and
 * flights home zip past. A few flights get stretched a little; when there are too
 * many for the time budget, small trips shrink to a quick minimum first and the
 * biggest trips keep their pause.
 * Returns [{t0, fly}] in seconds. */
function paceFlights(flights, stays, days, startMs) {
  const tripOf = flights.map((f) => stays.find((s) => s.country === f.to && s.start === f.date) || null);
  const maxD = Math.max(1, ...stays.map(days)), maxM = Math.max(1, ...stays.map((s) => s.minutes || 0));
  const raw = flights.map((f, k) => {
    const s = tripOf[k];
    if (!s) return { fly: 650, dwell: 150 };  // home, or a connection: zip
    const w = 0.5 * Math.sqrt(days(s) / maxD) + 0.5 * Math.sqrt((s.minutes || 0) / maxM);
    return { w, fly: 650 + 700 * w, dwell: 250 + 2400 * Math.pow(w, 1.3) };
  });
  const total = raw.reduce((n, r) => n + r.fly + r.dwell, 0);
  const budget = Math.min(32000, 12000 + flights.length * 450);
  let legs;
  if (total <= budget) {
    const scale = total < 6500 ? Math.min(1.4, 6500 / total) : 1;  // a few flights: give them a little more room
    legs = raw.map((r) => ({ fly: r.fly * scale, dwell: r.dwell * scale }));
  } else {
    // too many to show at full pace: every flight drops to a quick minimum, and the
    // time left goes to the biggest trips (by weight squared), so they still linger
    const floor = raw.map((r, k) => tripOf[k] ? { fly: 420, dwell: 120 } : { fly: 340, dwell: 40 });
    const spare = Math.max(0, budget - floor.reduce((n, f) => n + f.fly + f.dwell, 0));
    const e = raw.map((r, k) => tripOf[k] ? Math.pow(r.w, 2) : 0), sum = e.reduce((a, b) => a + b, 0) || 1;
    legs = floor.map((f, k) => {
      const room = Math.min(spare * e[k] / sum, raw[k].fly + raw[k].dwell - f.fly - f.dwell);
      return { fly: f.fly + room * 0.3, dwell: f.dwell + room * 0.7 };
    });
  }
  let t = startMs;
  return legs.map((r) => {
    const out = { t0: t / 1000, fly: r.fly / 1000 };
    t += r.fly + r.dwell;
    return out;
  });
}

/* ================= guess your #1 =================
 * Five covers fly in like stars and settle in a pentagon. Hover to peek
 * (tap on a phone), click to pick. Then they shuffle, crossing in front of
 * and behind each other, until the real #1 comes forward. The scene waits
 * for a pick for as long as it takes: nothing moves the story forward until one
 * is chosen (a tap or click while the covers fly in lands them instead). */
const GUESS = {
  R: 24,            // pentagon radius, in frame units
  FLY: 1500,        // fly-in time per cube (ms)
  WAIT_AT: 2700,    // when the scene stops to wait for a pick
  SHUFFLE: [560, 460, 380, 330, 310, 330, 380, 470, 600],  // one swap round each
};

function pentagon(k, r = GUESS.R) {
  const a = (-90 + k * 72) * Math.PI / 180;
  return [r * Math.cos(a), r * Math.sin(a) + 2];
}

function guessScene({ id, name, kind, items, kicker, question, reveal }) {
  const artist = kind === "artist";
  const shuffleMs = GUESS.SHUFFLE.reduce((a, b) => a + b, 0);
  const at = GUESS.WAIT_AT + 150, revealAt = at + shuffleMs + 250;
  const face = (x) => artHTML(x.key, x.name, "gc-art", false);
  // every cover gets a random corner of the pentagon, so the top one isn't always
  // your #1. The covers sit in the page in corner order: they fly in and take
  // focus in that order too. data-i stays the item's rank (0 = the real #1).
  const slots = items.map((_, i) => i).sort(() => Math.random() - 0.5);
  const order = items.map((_, i) => i).sort((a, b) => slots[a] - slots[b]);
  const cubes = order.map((i) => {
    const x = items[i], k = slots[i];
    const [px, py] = pentagon(k);
    const dir = (k * 137 + 40) * Math.PI / 180;  // where it flies in from: far away, off to one side
    const col = (R.art[x.key] && R.art[x.key].color) || `hsl(${nameHue(x.name)} 45% 40%)`;
    return `<button class="g-cube" data-i="${i}" aria-label="${esc(x.name)}${artist ? "" : ", " + esc(x.artist)}"
        style="--i:${k};--x:${px.toFixed(1)};--y:${py.toFixed(1)};--x0:${(Math.cos(dir) * 46).toFixed(1)};--y0:${(Math.sin(dir) * 60).toFixed(1)};--cc:${col}">
        <span class="g-spin"><span class="cube">
          <span class="f front">${face(x)}</span><span class="f back">${face(x)}</span>
          <span class="f right"></span><span class="f left"></span><span class="f top"></span><span class="f bottom"></span>
        </span></span>
        <span class="g-tip"><b>${esc(x.name)}</b>${artist ? "" : `<span>${esc(x.artist)}</span>`}</span>
      </button>`;
  }).join("");
  const touch = matchMedia("(hover: none)").matches;
  return scene({
    // a palette of its own: the #1's cover colour would give the answer away
    id, name, pal: artist ? PAL.guessArtist : PAL.guessSong, visual: "stars", dur: revealAt + 4800,
    vdata: { kind }, guess: { items, kind },
    // shared only once revealed (see shareable())
    share: () => {
      const pick = S.picks[id], top = items[0];
      return { kicker: artist ? "My #1 artist" : "My #1 song", pal: palFor(top.key, PAL.intro),
        cover: { key: top.key, name: top.name, round: artist }, head: top.name, by: artist ? "" : top.artist,
        sub: pick == null ? "" : pick === 0 ? "I guessed it right." : `I guessed my #${pick + 1}. So close.` };
    },
    html: `
      <div class="s-guess" data-kind="${kind}" data-n="${items.length}">
        <p class="s-kicker b">${esc(kicker)}</p>
        <h2 class="s-head g-q b">${esc(question)}</h2>
        <div class="g-field">${cubes}
          <div class="g-res"><p class="g-verdict"></p><b class="g-name"></b>${artist ? "" : `<span class="g-by"></span>`}</div></div>
        <p class="g-hint b">${touch ? "Tap a cover to peek, tap again to pick." : "Hover a cover to peek, click to pick."}</p>
      </div>`,
    beats: [
      [150, ".s-kicker"], [450, ".s-head"],
      [500, { stagger: ".g-cube", step: 170 }],
      [1900, ".g-hint"],
      [GUESS.WAIT_AT, { wait: true }],
      // these two never run before a pick (see fire())
      [at, { needsPick: true, run: (root, instant) => Guess.shuffle(root, instant) }],
      [revealAt, { needsPick: true, run: (root, instant) => Guess.reveal(root, instant, items) }],
      ...(reveal ? [[revealAt, { audio: reveal }]] : []),
      [revealAt + 500, ".g-verdict"], [revealAt + 900, ".g-name"], [revealAt + 1150, ".g-by"],
    ],
  });
}

const Guess = {
  // the scene reached its question: hold the clock until a pick, however long
  wait(root, instant) {
    root = root.querySelector(".s-guess") || root;  // beats pass the whole scene
    root.dataset.ready = "1";
    const c = S.clock;
    if (instant || !c || root.dataset.pick != null) return;
    c.waiting = true;
    if (S.nudge) { S.nudge = false; this.nudge(root); }  // got here by jumping ahead: say why it stopped
  },

  // a guess answered earlier in this sitting plays through with the same pick
  restore(el, sc) {
    const pick = S.picks[sc.id], root = el.querySelector(".s-guess");
    if (pick == null || !root) return;
    root.dataset.pick = pick;
    el.querySelector(`.g-cube[data-i="${pick}"]`)?.classList.add("picked");
    const hint = root.querySelector(".g-hint");
    if (hint) hint.textContent = "Your pick is locked in.";
  },

  // the guess in front that still needs a pick, if any: forward moves stop here
  open() {
    const sc = S.scenes[S.i];
    if (!S.open || !sc || !sc.id.startsWith("guess-")) return null;
    const root = $("#story-stage .scene:last-child .s-guess");
    return root && root.dataset.pick == null ? root : null;
  },

  // someone tried to move on before picking: land the covers if they're still
  // flying in, otherwise point at them
  nudge(root) {
    if (!root.dataset.ready) return this.land(root);
    const hint = root.querySelector(".g-hint");
    if (!hint) return;
    hint.textContent = "Pick one to keep going!";
    hint.classList.add("in");
    hint.classList.remove("shake"); void hint.offsetWidth; hint.classList.add("shake");
  },

  // finish the fly-in now: every cover settles in its place, ready to pick
  land(root) {
    const c = S.clock;
    if (c && c.t < GUESS.WAIT_AT - 1) { fire(GUESS.WAIT_AT - 1, true); c.t = GUESS.WAIT_AT - 1; setFill(); }
    root.dataset.ready = "1";
    // a running transition keeps its own timing, so freeze each cover where it is
    // right now and send it the rest of the way quickly
    root.querySelectorAll(".g-cube").forEach((el) => {
      const cs = getComputedStyle(el), tf = cs.transform, op = cs.opacity;
      el.style.transition = "none"; el.style.transform = tf; el.style.opacity = op;
      void el.offsetWidth;
      el.style.transition = "transform 0.42s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.3s ease";
      el.style.transform = ""; el.style.opacity = "";
      setTimeout(() => { if (el.style.transition.startsWith("transform 0.42s")) el.style.transition = ""; }, 500);
    });
  },

  pick(btn) {
    const root = btn.closest(".s-guess");
    if (!root || root.dataset.pick != null || root.classList.contains("shuffling") || root.classList.contains("revealed")) return;
    if (!root.dataset.ready) return this.land(root);  // still flying in: a click lands them, it doesn't pick
    if (matchMedia("(hover: none)").matches && !btn.classList.contains("peek")) {  // a phone: first tap peeks
      root.querySelectorAll(".g-cube.peek").forEach((b) => b.classList.remove("peek"));
      btn.classList.add("peek");
      return;
    }
    root.dataset.pick = btn.dataset.i;
    const sc = S.scenes[S.i];
    if (sc && sc.guess) S.picks[sc.id] = +btn.dataset.i;
    root.querySelectorAll(".g-cube").forEach((b) => b.classList.remove("peek"));
    btn.classList.add("picked");
    const hint = root.querySelector(".g-hint");
    if (hint) hint.textContent = "Locked in. Let's see…";
    const c = S.clock;
    if (c && c.waiting) c.waiting = false;
  },

  // swap places a few times, faster then slower, passing in front of and behind each other
  shuffle(root, instant) {
    root = root.querySelector(".s-guess") || root;
    const cubes = [...root.querySelectorAll(".g-cube")];
    if (instant || REDUCED || cubes.length < 2) return;
    root.classList.add("shuffling");
    const hint = root.querySelector(".g-hint");
    if (hint && root.dataset.pick == null) hint.textContent = "Shuffling…";
    if (S.vis && S.vis.boost) S.vis.boost(0.55);
    const slot = cubes.map((_, i) => i);
    let t = 0;
    GUESS.SHUFFLE.forEach((ms) => {
      setTimeout(() => {
        if (root.classList.contains("revealed") || !root.isConnected) return;  // skipped ahead
        // two disjoint swaps a round, so paths cross in the middle
        const order = slot.map((_, i) => i).sort(() => Math.random() - 0.5);
        for (let k = 0; k + 1 < order.length && k < 4; k += 2) {
          const a = order[k], b = order[k + 1];
          [slot[a], slot[b]] = [slot[b], slot[a]];
        }
        cubes.forEach((el, i) => {
          const [x, y] = pentagon(slot[i]);
          el.style.transitionDelay = "0ms";
          el.style.setProperty("--mv", `${ms}ms`);
          el.style.setProperty("--x", x.toFixed(1));
          el.style.setProperty("--y", y.toFixed(1));
          el.style.setProperty("--z", Math.round((Math.random() * 2 - 1) * 160));
        });
      }, t);
      t += ms;
    });
    cubes.forEach((el) => {
      const sp = el.querySelector(".g-spin");
      if (sp && sp.animate) sp.animate([{ transform: "rotateY(0deg)" }, { transform: `rotateY(${el.dataset.i % 2 ? -720 : 720}deg)` }],
        { duration: t, easing: "cubic-bezier(0.45, 0, 0.35, 1)" });
    });
  },

  // the real #1 comes forward; the rest fall back into the stars
  reveal(root, instant, items) {
    root = root.querySelector(".s-guess") || root;
    const cubes = [...root.querySelectorAll(".g-cube")];
    if (!cubes.length) return;
    root.classList.remove("shuffling");
    root.classList.add("revealed");
    if (instant) root.classList.add("quick");
    if (S.vis && S.vis.boost) S.vis.boost(0.025);
    cubes.forEach((el) => el.querySelector(".g-spin")?.getAnimations?.().forEach((a) => a.cancel()));
    cubes.forEach((el, i) => {
      el.style.transitionDelay = "0ms";
      el.style.setProperty("--mv", instant ? "1ms" : "1300ms");
      if (el.dataset.i === "0") {  // the real #1, wherever it ended up
        el.classList.add("win");
        el.style.setProperty("--x", 0); el.style.setProperty("--y", -3);
        el.style.setProperty("--z", 0); el.style.setProperty("--s", 1.75);
        const cube = el.querySelector(".cube");  // stop the idle sway where it is, then face front
        if (cube) {
          cube.style.transform = getComputedStyle(cube).transform;
          cube.style.animation = "none";
          void cube.offsetWidth;
          cube.style.transition = instant ? "none" : "transform 1.2s cubic-bezier(0.2, 0.8, 0.2, 1)";
          cube.style.transform = "rotateX(0deg) rotateY(0deg)";
        }
      } else {
        const [x, y] = pentagon(i, GUESS.R * 2.1);
        el.classList.add("lose");
        el.style.setProperty("--x", x.toFixed(1)); el.style.setProperty("--y", y.toFixed(1));
        el.style.setProperty("--z", -700); el.style.setProperty("--s", 0.6);
      }
    });
    const pick = root.dataset.pick == null ? null : +root.dataset.pick;
    const artist = root.dataset.kind === "artist", top = items[0];
    const verdict = pick == null ? (artist ? "Your #1 artist" : "Your #1 song")
      : pick === 0 ? "You got it!" : `Ahh, almost, almost!<span class="g-pick">Your pick was your #${pick + 1}.</span>`;
    root.querySelector(".g-verdict").innerHTML = verdict;  // our own text only
    root.querySelector(".g-name").textContent = top.name;
    const by = root.querySelector(".g-by");
    if (by) by.textContent = top.artist;
    const hint = root.querySelector(".g-hint");
    if (hint) hint.classList.add("gone");
    if (pick === 0) root.classList.add("right");
    updateShare();  // the answer is out: now it can be shared
  },
};

/* ================= the story ================= */

/* Your rarest favourite: ranked by how many fans its artist has on Deezer, the
 * same number the scene shows; the song's own Deezer rank only breaks ties. */
function rareFavourite(p) {
  const pool = (p.rarity_pool || [])
    .map((t) => ({ ...t, rank: R.art[t.key]?.dz_rank, fans: R.art[t.artist_key]?.dz_fans }))
    .filter((t) => t.fans > 0);
  if (pool.length < 8) return null;
  pool.sort((a, b) => a.fans - b.fans || (a.rank ?? Infinity) - (b.rank ?? Infinity));
  const pick = pool.find((t) => t.plays >= 5) || pool[0];
  // half your minutes went to artists with fewer fans than this
  const arts = (p.top_artists || []).slice(0, 40)
    .map((a) => ({ m: a.minutes, f: R.art[a.key]?.dz_fans })).filter((a) => a.f > 0).sort((a, b) => a.f - b.f);
  let medianFans = null;
  const tot = arts.reduce((n, a) => n + a.m, 0);
  if (arts.length >= 5) {
    let run = 0;
    for (const a of arts) { run += a.m; if (run >= tot / 2) { medianFans = a.f; break; } }
  }
  return { pick, medianFans };
}

function buildScenes() {
  const p = period();
  const all = R.year === "all";
  const yl = all ? "all time" : R.year;
  const Y = all ? "All time" : R.year;
  const out = [];
  const tt = p.top_tracks || [];
  const ta = p.top_artists || [];
  // a sound cue for a song, if it has a preview: {key, lofi, at}
  const cue = (t, o = {}) => (t && Sound.has(t.key) ? { key: t.key, ...o } : null);
  const anyCue = (list, o) => { for (const t of list) { const c = cue(t, o); if (c) return c; } return null; };
  // music for the scenes before the guesses gives nothing away: none of your top
  // five songs, and nothing by your top artists (or at least not by the #1s).
  // skip picks a later song, so two scenes don't share one.
  const safeCue = (skip, o) => {
    const rest = tt.slice(5, 60), top = new Set(ta.slice(0, 5).map((a) => a.name));
    for (const list of [rest.filter((t) => !top.has(t.artist)), rest.filter((t) => t.artist !== ta[0]?.name && t.artist !== tt[0]?.artist)]) {
      const ok = list.filter((t) => Sound.has(t.key));
      if (ok.length) return cue(ok[Math.min(skip, ok.length - 1)], o);
    }
    return null;
  };
  // for the share image: a row is a cover (or none), a name, a line under it and a value
  const row = (x, sub, val, round = false) => ({ key: x.key, name: x.name, sub, val, round });

  /* 1 — intro */
  {
    const cov = p.coverage;
    const years = R.data.meta.years.length;
    const sub = all ? `${years} years of listening, played back.`
      : cov.partial ? `Your export covers ${fmtDate(cov.start)} to ${fmtDate(cov.end)}.`
        : "Here's how it sounded.";
    out.push(scene({
      id: "intro", name: "Intro", pal: PAL.intro, visual: "bands", dur: 5200,
      html: `
        <div class="s-center">
          <p class="s-kicker b">Rewrapped</p>
          <h1 class="s-title b">${kin(all ? "Your whole story" : `Your ${R.year}`)}</h1>
          <p class="s-sub b">${esc(sub)}</p>
          <p class="s-hint b">${Sound.on ? "Sound is on." : "Turn on sound (top right): every scene has its own music."}</p>
        </div>`,
      beats: [[200, ".s-kicker"], [500, ".s-title"], [1700, ".s-sub"], [2400, ".s-hint"]],
      share: () => ({ kicker: "Rewrapped", head: all ? "My whole story" : `My ${R.year}`, sub,
        num: p.minutes, unit: "minutes of music" }),
    }));
  }

  /* 2 — minutes */
  {
    const days = p.minutes / 1440;
    const perDay = p.minutes / Math.max(1, p.coverage?.days || 365);
    let delta = "";
    const vs = p.vs_last_year;
    if (!all && vs && typeof vs.change_pct === "number") {
      // a year still in progress is held against the same stretch of the year before
      const c = vs.change_pct, py = vs.prev_year || +R.year - 1;
      const than = vs.same_window ? `the same days of ${py}` : `${py}`;
      delta = Math.abs(c) < 2 ? `Almost exactly as much as ${than}.`
        : `That's ${fmtPct(Math.abs(c))} ${c > 0 ? "more" : "less"} than ${than}.`;
    }
    const minSub = `That's ${fmt(days, 1)} days of sound, about ${fmt(perDay)} minutes a day. ${delta}`.trim();
    out.push(scene({
      id: "minutes", name: "Minutes", pal: PAL.minutes, dur: 8000, audio: safeCue(0, { lofi: true, at: 4 }),
      share: () => ({ kicker: all ? "Minutes, all time" : `Minutes in ${R.year}`, num: p.minutes, unit: "minutes", sub: minSub }),
      html: `
        <div class="s-center">
          <p class="s-lead b">${all ? "Since your first play, you've listened for" : `In ${R.year} you listened for`}</p>
          <div class="s-num b"><span class="count">0</span></div>
          <p class="s-unit b">minutes</p>
          <p class="s-sub b">${esc(minSub)}</p>
        </div>`,
      beats: [[200, ".s-lead"], [900, ".s-num"], [950, { count: ".count", to: p.minutes, dur: 2200 }], [1300, ".s-unit"], [3600, ".s-sub"]],
    }));
  }

  /* 3a — guess your #1 song */
  if (tt.length >= 3) {
    out.push(guessScene({
      id: "guess-song", name: "Guess your song", kind: "song", items: tt.slice(0, 5),
      kicker: "Guess your #1", question: all ? "Which song have you listened to the most, ever?" : `Which song did you listen to the most in ${R.year}?`,
      reveal: cue(tt[0], { lofi: true }),
    }));
  }

  /* 3 — #1 song */
  if (tt[0]) {
    const t = tt[0];
    const first = t.first_played_in_period;
    const pal = palFor(t.key, PAL.intro);
    const firstLine = !first || all ? ""
      : parseDate(first) - parseDate(`${R.year}-01-01`) < 8 * 864e5 ? "It was with you from the first week of the year."
        : `It first showed up on ${fmtDate(first)}.`;
    out.push(scene({
      id: "song", name: "Top song", pal, visual: "rays", dur: 9500, audio: cue(t),
      html: `
        <div class="s-center">
          <p class="s-kicker b">Your song of ${esc(yl)}</p>
          <div class="s-cover b">${artHTML(t.key, t.name, "cover")}</div>
          <h2 class="s-name b">${esc(t.name)}</h2>
          <p class="s-by b">${esc(t.artist)}</p>
          <p class="s-stat b">You played it <b class="count">0</b> times, for ${fmt(t.minutes)} minutes.</p>
          ${firstLine ? `<p class="s-sub b">${firstLine}</p>` : ""}
        </div>`,
      beats: [[200, ".s-kicker"], [700, ".s-cover"], [1700, ".s-name"], [2100, ".s-by"], [3100, ".s-stat"],
        [3150, { count: ".count", to: t.plays, dur: 1600 }], [5200, ".s-sub"]],
      share: () => ({ kicker: `My song of ${yl}`, cover: { key: t.key, name: t.name }, head: t.name, by: t.artist,
        num: t.plays, unit: `plays · ${fmt(t.minutes)} minutes`, sub: firstLine.replace("with you", "with me") }),
    }));
  }

  /* 4 — top songs list */
  if (tt.length >= 3) {
    const list = tt.slice(0, 5);
    out.push(scene({
      id: "songs", name: "Top songs", pal: palFor(tt[0].key, PAL.intro), visual: "eq", dur: 8500, audio: cue(tt[0]),
      html: `
        <div class="s-list-wrap">
          <p class="s-kicker b">Your top songs</p>
          <ol class="s-list">${list.map((t, i) => `
            <li class="li">${artHTML(t.key, t.name, "a")}<span class="rk">${i + 1}</span>
              <span class="nm"><b>${esc(t.name)}</b><span>${esc(t.artist)}</span></span>
              <span class="v"><span>${fmt(t.plays)}<small>plays</small></span><span>${fmt(t.minutes)}<small>min</small></span></span></li>`).join("")}</ol>
        </div>`,
      beats: [[200, ".s-kicker"], [600, { stagger: ".li", step: 380 }]],
      share: () => ({ kicker: `My top songs · ${Y}`, ranked: true, rows: list.map((t) => row(t, t.artist, `${fmt(t.plays)} plays`)) }),
    }));
  }

  /* 5a — guess your #1 artist */
  if (ta.length >= 3) {
    out.push(guessScene({
      id: "guess-artist", name: "Guess your artist", kind: "artist", items: ta.slice(0, 5),
      kicker: "Guess your #1 artist", question: all ? "Who have you listened to the most, ever?" : `Who did you listen to the most in ${R.year}?`,
      reveal: cue(ta[0].top_track, { lofi: true }),
    }));
  }

  /* 5 — #1 artist */
  if (ta[0]) {
    const a = ta[0];
    const pal = palFor(a.key, PAL.type);
    const foundThisYear = !all && a.first_played && a.first_played.startsWith(R.year) && !p.discovery?.baseline;
    const go = a.top_track ? `Your go-to: “${esc(a.top_track.name)}”, ${plural(a.top_track.plays, "play")}.` : "";
    out.push(scene({
      id: "artist", name: "Top artist", pal, visual: "rays", dur: 9000, audio: cue(a.top_track),
      html: `
        <div class="s-center">
          <p class="s-kicker b">Your top artist</p>
          <div class="s-portrait b">${artHTML(a.key, a.name, "cover", true)}</div>
          <h2 class="s-name big b">${esc(a.name)}</h2>
          <p class="s-stat b"><b class="count">0</b> minutes together</p>
          <p class="s-sub b">${fmtPct(a.share, 1)} of your listening time. ${go}</p>
          ${foundThisYear ? `<p class="s-badge b">You first played them on ${fmtDate(a.first_played)}.</p>` : ""}
        </div>`,
      beats: [[200, ".s-kicker"], [700, ".s-portrait"], [1700, ".s-name"], [2600, ".s-stat"],
        [2650, { count: ".count", to: a.minutes, dur: 1700 }], [4600, ".s-sub"], [5800, ".s-badge"]],
      share: () => ({ kicker: `My top artist · ${Y}`, cover: { key: a.key, name: a.name, round: true }, head: a.name,
        num: a.minutes, unit: "minutes together", sub: `${fmtPct(a.share, 1)} of my listening time.` }),
    }));
  }

  /* 6 — top artists list */
  if (ta.length >= 3) {
    const list = ta.slice(0, 5);
    out.push(scene({
      id: "artists", name: "Top artists", pal: palFor(ta[0].key, PAL.type), visual: "blobs", dur: 8000,
      audio: cue(ta[0].top_track) || anyCue(ta.slice(1, 5).map((x) => x.top_track)),
      html: `
        <div class="s-list-wrap">
          <p class="s-kicker b">Your top artists</p>
          <ol class="s-list artists">${list.map((a, i) => `
            <li class="li">${artHTML(a.key, a.name, "a", true)}<span class="rk">${i + 1}</span>
              <span class="nm"><b>${esc(a.name)}</b><span>${fmtPct(a.share, 1)} of your listening time</span></span>
              <span class="v">${fmt(a.minutes)}<small>min</small></span></li>`).join("")}</ol>
        </div>`,
      beats: [[200, ".s-kicker"], [600, { stagger: ".li", step: 380 }]],
      share: () => ({ kicker: `My top artists · ${Y}`, ranked: true, rows: list.map((a) => row(a, `${fmtPct(a.share, 1)} of my listening time`, `${fmt(a.minutes)} min`, true)) }),
    }));
  }

  /* 7 — the album. How many times over you played it: from the album's real
   * runtime when the artwork step found it, else the build's estimate, but only
   * with at least three of its songs (one song on repeat isn't living in an album) */
  const al = (p.top_albums || [])[0];
  const alArt = al && R.art[al.key];
  const alRun = alArt && alArt.runtime_min > 0 ? alArt.runtime_min : null;
  const alTotal = alArt && alArt.tracks_total > 0 ? alArt.tracks_total : null;
  const alFull = !al ? null : alRun ? al.minutes / alRun : al.tracks_played >= 3 ? al.full_listens : null;
  if (al && al.tracks_played >= 3 && alFull != null && alFull >= 1.5) {
    const played = alTotal ? `${Math.min(al.tracks_played, alTotal)} of its ${alTotal} songs` : `${al.tracks_played} of its songs`;
    const alSub = `You played ${played}, enough to get through ${alRun ? "the whole album" : "all of them"} about ${fmt(alFull)} times.`;
    out.push(scene({
      id: "album", name: "Album", pal: palFor(al.key, PAL.months), visual: "blobs", dur: 8500,
      audio: (() => { const opts = (al.songs || []).filter((t) => Sound.has(t.key)); const t = opts[Math.floor(Math.random() * opts.length)]; return cue(t, { lofi: true, at: 6 }); })(),
      html: `
        <div class="s-center">
          <p class="s-kicker b">The album you lived in</p>
          <div class="s-cover tilt b">${artHTML(al.key, al.name, "cover")}</div>
          <h2 class="s-name b">${esc(al.name)}</h2>
          <p class="s-by b">${esc(al.artist)}</p>
          <p class="s-stat b"><b class="count">0</b> minutes</p>
          <p class="s-sub b">${esc(alSub)}</p>
        </div>`,
      beats: [[200, ".s-kicker"], [700, ".s-cover"], [1600, ".s-name"], [1900, ".s-by"], [2800, ".s-stat"],
        [2850, { count: ".count", to: al.minutes, dur: 1500 }], [4500, ".s-sub"]],
      share: () => ({ kicker: "The album I lived in", cover: { key: al.key, name: al.name }, head: al.name, by: al.artist,
        num: al.minutes, unit: "minutes", sub: alSub.replace(/^You/, "I") }),
    }));
  }

  /* 8 — phases (year) / your years (all time) */
  if (all && p.years && p.years.length > 1) {
    const ys = p.years.filter((y) => y.top_artist);
    const step = 1700;
    out.push(scene({
      id: "years", name: "Your years", pal: PAL.months, visual: "blobs", dur: 1400 + ys.length * step + 3000,
      audio: cue(ys[0]?.top_track, { at: 8 }),
      html: `
        <div class="s-list-wrap">
          <p class="s-kicker b">Year by year</p>
          <h2 class="s-head b">${kin("Who led each year")}</h2>
          <ol class="s-years">${ys.map((y, i) => `
            <li class="li y${i}">${artHTML(y.top_artist.key, y.top_artist.name, "a", true)}
              <b class="yr">${y.year}</b><span class="nm"><b>${esc(y.top_artist.name)}</b><span>${fmt(y.minutes)} min that year</span></span></li>`).join("")}</ol>
        </div>`,
      beats: [[200, ".s-kicker"], [500, ".s-head"],
        ...ys.flatMap((y, i) => [[1400 + i * step, `.y${i}`], ...(i && cue(y.top_track) ? [[1400 + i * step, { audio: cue(y.top_track, { at: 8 }) }]] : [])])],
      share: () => ({ kicker: "Year by year", head: "Who led each year",
        rows: ys.slice(-5).map((y) => row(y.top_artist, `${fmt(y.minutes)} min that year`, String(y.year), true)) }),
    }));
  } else if (!all && p.phases && p.phases.length) {
    const ph = p.phases.slice(0, 3);
    const months = p.months;
    const step = 2600;
    out.push(scene({
      id: "phases", name: "Phases", pal: palFor(ph[0].artist.key, PAL.months), visual: "blobs",
      dur: 2300 + ph.length * step + 3000, audio: cue(ph[0].track, { at: 8 }),
      html: `
        <div class="s-list-wrap">
          <p class="s-kicker b">${esc(R.year)} had phases</p>
          <div class="s-strip">${months.map((m, i) => `<div class="mo${m ? "" : " none"}">${m ? artHTML(m.top_track.key, m.top_track.name, "a") : ""}<span class="mo-l">${MONU[i]}</span></div>`).join("")}</div>
          <ol class="s-phases">${ph.map((f, i) => `
            <li class="li p${i}">${artHTML(f.artist.key, f.artist.name, "a", true)}
              <span class="nm"><span class="when">${MONU[f.start - 1]}${f.end > f.start ? " – " + MONU[f.end - 1] : ""}</span>
              <b>${esc(f.artist.name)} era</b><span>“${esc(f.track.name)}” on repeat</span></span></li>`).join("")}</ol>
        </div>`,
      beats: [[200, ".s-kicker"], [600, { stagger: ".mo", step: 90 }],
        ...ph.flatMap((f, i) => [[2300 + i * step, `.p${i}`], ...(i && cue(f.track) ? [[2300 + i * step, { audio: cue(f.track, { at: 8 }) }]] : [])])],
      share: () => ({ kicker: `${R.year} had phases`,
        rows: ph.map((f) => ({ key: f.artist.key, name: `${f.artist.name} era`, round: true,
          sub: `${MONU[f.start - 1]}${f.end > f.start ? " – " + MONU[f.end - 1] : ""} · “${f.track.name}” on repeat` })) }),
    }));
  }

  /* 8b — on the move: trips abroad, from where your streams came from.
   * Each flight gets the same time, so more travel means a longer scene; each
   * trip's card lands with its song, the songs blending into each other. */
  {
    const tv = p.travel, places = R.data.meta.places || {};
    const stays = (tv?.stays || []).filter((s) => places[s.country]);
    if (stays.length && places[tv.home]) {
      const ys = all ? null : `${R.year}-01-01`, ye = all ? null : `${R.year}-12-31`;
      const clipDays = (s) => {
        const a = parseDate(ys && s.start < ys ? ys : s.start), b = parseDate(ye && s.end > ye ? ye : s.end);
        return Math.round((b - a) / 864e5) + 1;
      };
      const MAX_LEGS = 36;
      let flights = (tv.flights || []).filter((f) => places[f.from] && places[f.to]);
      const capped = flights.length > MAX_LEGS;
      if (capped) flights = flights.slice(-MAX_LEGS);
      const start = 1400;
      const timing = paceFlights(flights, stays, clipDays, start);
      const away = stays.reduce((n, s) => n + clipDays(s), 0);
      const countries = [...new Set(stays.map((s) => s.country))];
      // when each trip's card lands: the arrival of its flight in
      // when each trip's card lands (its flight in arrives) and when that flight took off
      const legOf = stays.map((s) => flights.findIndex((f) => f.to === s.country && f.date === s.start));
      const cards = stays.map((s, i) => {
        const k = legOf[i];
        if (k < 0) return i === 0 ? { s, i, t: start, dep: start } : null;
        return { s, i, t: Math.round((timing[k].t0 + timing[k].fly) * 1000), dep: Math.round(timing[k].t0 * 1000) };
      }).filter(Boolean).sort((a, b) => a.t - b.t);
      const head = countries.length === 1
        ? `${fmt(away)} ${away === 1 ? "day" : "days"} in ${countryName(countries[0])}.`
        : `${countries.length} countries, ${fmt(away)} days away.`;
      const range = (s) => {
        const a = fmtDate(s.start, { month: "short", day: "numeric" });
        const sameMonth = s.start.slice(0, 7) === s.end.slice(0, 7);
        const b = fmtDate(s.end, sameMonth ? { day: "numeric" } : { month: "short", day: "numeric" });
        return `${a} – ${b}${all ? `, ${s.start.slice(0, 4)}` : ""}`;
      };
      const last = timing[timing.length - 1];
      const legsEnd = last ? Math.round((last.t0 + last.fly) * 1000) : start;
      const beats = [[300, ".s-kicker"], [600, ".s-head"]];
      cards.forEach((c, k) => {
        beats.push([c.t, `.stay.c${k}`]);
        if (k) beats.push([c.dep, { hide: `.stay.c${k - 1}` }]);  // the last trip's card leaves as the next flight takes off
        // change the music only for a trip the story stays on: quick ones would just stutter
        const stay = (k + 1 < cards.length ? cards[k + 1].t : legsEnd + 4000) - c.t;
        const cc = cue(c.s.top_track, { at: 8 });
        if (cc && k && stay >= 2200) beats.push([c.t, { audio: cc }]);
      });
      beats.push([legsEnd + 300, ".s-foot"]);
      out.push(scene({
        id: "travel", name: "On the move", pal: PAL.travel, visual: "flights",
        dur: Math.max(9500, legsEnd + 4000),
        audio: cue(cards[0]?.s.top_track, { at: 8 }),
        vdata: { places, flights, home: tv.home, timing, withYear: all },
        share: () => ({ kicker: "My music went places", head,
          rows: cards.slice(-5).map(({ s }) => ({ key: s.top_track?.key, name: countryName(s.country),
            sub: `${range(s)}${s.top_track ? ` · “${s.top_track.name}”` : ""}`, val: plural(clipDays(s), "day") })) }),
        html: `
          <div class="s-bottom tall">
            <p class="s-kicker b">${capped ? `Your last ${MAX_LEGS} flights` : "Your music went places"}</p>
            <h2 class="s-head b">${kin(head)}</h2>
            <div class="stays">${cards.map(({ s }, k) => `
              <div class="stay b c${k}">
                ${s.top_track ? artHTML(s.top_track.key, s.top_track.name, "a") : `<span class="a art-ph"><span>${esc(s.country)}</span></span>`}
                <span class="nm"><em>${esc(range(s))} · ${plural(clipDays(s), "day")}</em><b>${esc(countryName(s.country))}</b>
                  <span>${s.top_track ? `On repeat: “${esc(s.top_track.name)}”` : `${fmt(s.minutes)} minutes of music`}</span></span>
              </div>`).join("")}</div>
            <p class="s-hint s-foot b">${plural(stays.length, "trip")}, ${plural(flights.length, "flight")}${capped ? " shown" : ""}.</p>
          </div>`,
        beats,
      }));
    }
  }

  /* 9 — biggest day */
  const bd = p.biggest_day;
  if (bd && bd.minutes > 0) {
    const ratio = bd.minutes / Math.max(1, bd.avg_day_minutes);
    out.push(scene({
      id: "day", name: "Biggest day", pal: PAL.days, visual: all ? "blobs" : "days", dur: 8500, audio: cue(bd.top_track, { at: 4 }),
      vdata: all ? null : { days: p.daily_minutes || [], peak: bd.date },
      share: () => ({ kicker: "My biggest day", head: fmtDate(bd.date, { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
        num: bd.minutes, unit: `minutes, ${fmt(ratio, 1)}× a normal day`,
        rows: bd.top_track ? [row(bd.top_track, bd.top_track.artist || "", "On repeat")] : [] }),
      html: `
        <div class="s-center s-top">
          <p class="s-kicker b">Your biggest day</p>
          <h2 class="s-head b">${kin(fmtDate(bd.date, { weekday: "long", month: "long", day: "numeric", year: all ? "numeric" : undefined }))}</h2>
        </div>
        <div class="s-bottom">
          <p class="s-stat b"><b class="count">0</b> minutes, ${fmt(ratio, 1)}× a normal day.</p>
          ${bd.top_track ? `<div class="s-chip b">${artHTML(bd.top_track.key, bd.top_track.name, "a")}<span>On repeat that day<b>${esc(bd.top_track.name)}</b></span></div>` : ""}
        </div>`,
      beats: all ? [[200, ".s-kicker"], [500, ".s-head"], [2800, ".s-stat"], [2850, { count: ".count", to: bd.minutes, dur: 1400 }], [4600, ".s-chip"]]
        // every day loads first; the date arrives as its square lights up
        : [[200, ".s-kicker"], [DAY_HIGHLIGHT * 1000 + 150, ".s-head"], [DAY_HIGHLIGHT * 1000 + 800, ".s-stat"],
          [DAY_HIGHLIGHT * 1000 + 850, { count: ".count", to: bd.minutes, dur: 1400 }], [DAY_HIGHLIGHT * 1000 + 2500, ".s-chip"]],
    }));
  }

  /* 10 — rhythm */
  {
    const hours = p.hours || [];
    if (hours.some((v) => v > 0)) {
      const peak = hours.indexOf(Math.max(...hours));
      const wd = p.weekdays.indexOf(Math.max(...p.weekdays));
      const when = peak < 5 ? "after midnight" : peak < 12 ? "in the morning" : peak < 17 ? "in the afternoon" : peak < 21 ? "in the evening" : "late at night";
      out.push(scene({
        id: "rhythm", name: "Rhythm", pal: PAL.rhythm, visual: "clock", vdata: hours, dur: 8500,
        audio: safeCue(1, { lofi: true, at: 10 }),  // gives nothing away: the guesses come next
        share: () => ({ kicker: "My rhythm", head: `I come alive ${when}.`, bars: { data: hours, hot: peak },
          sub: `Busiest hour: ${fmtHour(peak)}. Busiest day: ${WEEKDAYS[wd]}.` }),
        html: `
          <div class="s-bottom tall">
            <p class="s-kicker b">Your rhythm</p>
            <h2 class="s-head b">${kin(`You come alive ${when}.`)}</h2>
            <p class="s-sub b">Your busiest hour was ${fmtHour(peak)}, and your busiest day was ${WEEKDAYS[wd]}.${p.night_pct >= 5 ? ` ${fmtPct(p.night_pct)} of your listening happened between midnight and 5 AM.` : ""}</p>
          </div>`,
        beats: [[1800, ".s-kicker"], [2100, ".s-head"], [3800, ".s-sub"]],
      }));
    }
  }

  /* 11 — discovery */
  if (!all && p.discovery && !p.discovery.baseline && p.discovery.new_artists > 0) {
    const d = p.discovery;
    const best = d.best_new[0];
    const back = p.dormant_returns?.tracks?.[0];
    out.push(scene({
      id: "discovery", name: "Discovery", pal: PAL.discover, visual: "dots", vdata: { count: d.new_artists }, dur: 9500,
      audio: anyCue(d.best_new.slice(0, 3).map((b) => b.top_track), { at: 6 }),
      share: () => ({ kicker: `New to me in ${R.year}`, num: d.new_artists, unit: "artists I'd never played before",
        rows: d.best_new.slice(0, 3).map((b) => row(b, `since ${fmtDate(b.first_played, { month: "short", day: "numeric" })}`, `${fmt(b.minutes)} min`, true)) }),
      html: `
        <div class="s-center">
          <p class="s-kicker b">New to you</p>
          <div class="s-num b"><span class="count">0</span></div>
          <p class="s-unit b">artists you'd never played before</p>
          ${best ? `<div class="s-chip big b">${artHTML(best.key, best.name, "a", true)}<span>Best new find<b>${esc(best.name)}</b><em>${fmt(best.minutes)} minutes since ${fmtDate(best.first_played, { month: "short", day: "numeric" })}</em></span></div>` : ""}
          ${back ? `<p class="s-sub b">And one came back: “${esc(back.name)}” by ${esc(back.artist)}, after ${fmt(back.gap_years, 1)} years away.</p>` : ""}
        </div>`,
      beats: [[200, ".s-kicker"], [600, ".s-num"], [650, { count: ".count", to: d.new_artists, dur: 1800 }], [1200, ".s-unit"],
        [3200, ".s-chip"], [5600, ".s-sub"]],
    }));
  } else if (all && p.years) {
    const ys = p.years.filter((y) => y.year !== R.data.meta.years[0] && !y.partial);
    const best = ys.sort((a, b) => b.new_artists - a.new_artists)[0];
    out.push(scene({
      id: "discovery", name: "Discovery", pal: PAL.discover, visual: "dots", vdata: { count: p.unique_artists }, dur: 8000,
      audio: anyCue([tt[3], tt[4], tt[1]], { lofi: true, at: 6 }),
      share: () => ({ kicker: "Every artist, ever", num: p.unique_artists, unit: "artists in my history",
        sub: best ? `I found the most new ones in ${best.year}: ${fmt(best.new_artists)}.` : "" }),
      html: `
        <div class="s-center">
          <p class="s-kicker b">Every artist, ever</p>
          <div class="s-num b"><span class="count">0</span></div>
          <p class="s-unit b">artists in your history</p>
          ${best ? `<p class="s-sub b">You found the most new ones in ${best.year}: ${fmt(best.new_artists)}.</p>` : ""}
        </div>`,
      beats: [[200, ".s-kicker"], [600, ".s-num"], [650, { count: ".count", to: p.unique_artists, dur: 1800 }], [1200, ".s-unit"], [3400, ".s-sub"]],
    }));
  }

  /* 11b — rarity: the favourite the rest of the world hasn't found */
  {
    const rr = rareFavourite(p);
    if (rr) {
      const t = rr.pick;
      const pal = palFor(t.key, PAL.discover);
      out.push(scene({
        id: "rarity", name: "Rarest favourite", pal, visual: "dots", vdata: { count: 40 }, dur: 9500,
        audio: cue(t, { at: 6 }),
        html: `
          <div class="s-center rare">
            <p class="s-kicker b">Your rarest favourite</p>
            <div class="s-cover b">${artHTML(t.key, t.name, "cover")}</div>
            <h2 class="s-name b">${esc(t.name)}</h2>
            <p class="s-by b">${esc(t.artist)}</p>
            <p class="s-stat b">You played it <b class="count">0</b> times.</p>
            ${t.fans != null ? `<p class="s-sub b">${esc(t.artist)} has ${roundFans(t.fans)} fans.</p>` : ""}
            ${rr.medianFans != null ? `<p class="s-badge b">Half your listening went to artists with fewer than ${roundFans(rr.medianFans)} fans.</p>` : ""}
          </div>`,
        beats: [[200, ".s-kicker"], [700, ".s-cover"], [1600, ".s-name"], [1900, ".s-by"], [2700, ".s-stat"],
          [2750, { count: ".count", to: t.plays, dur: 1300 }], [4400, ".s-sub"], [6000, ".s-badge"]],
        share: () => ({ kicker: "My rarest favourite", cover: { key: t.key, name: t.name }, head: t.name, by: t.artist,
          num: t.fans, unit: `fans on Deezer · I played it ${plural(t.plays, "time")}` }),
      }));
    }
  }

  /* 11c — then vs now: last year's #1s against this year's, who fell out of
   * your top five and who climbed the most (years with a year before them) */
  {
    const py = String(+R.year - 1), prev = !all && R.data.per_year[py];
    const ptt = (prev && prev.top_tracks) || [], pta = (prev && prev.top_artists) || [];
    if (prev && ptt[0] && pta[0] && tt[0] && ta[0]) {
      const rankIn = (list, key) => { const i = list.findIndex((x) => x.key === key); return i < 0 ? null : i + 1; };
      const dropped = pta.slice(0, 5).find((a) => { const r = rankIn(ta, a.key); return !r || r > 5; });
      let climb = null;
      ta.forEach((a, i) => {
        const r0 = rankIn(pta, a.key);
        if (r0 && r0 - (i + 1) > 0 && (!climb || r0 - (i + 1) > climb.r0 - climb.r1)) climb = { a, r0, r1: i + 1 };
      });
      const sameArtist = pta[0].key === ta[0].key, sameSong = ptt[0].key === tt[0].key;
      const head = sameArtist && sameSong ? "Same #1s, two years running." : sameArtist ? "Some things don't change." : "A lot can change in a year.";
      const col = (y, t, a, cls) => `
        <div class="tvn-col ${cls} b">
          <span class="tvn-yr">${esc(y)}</span>
          <div class="tvn-item">${artHTML(t.key, t.name, "a")}<span class="nm"><em>#1 song</em><b>${esc(t.name)}</b><span>${esc(t.artist)}</span></span></div>
          <div class="tvn-item">${artHTML(a.key, a.name, "a", true)}<span class="nm"><em>#1 artist</em><b>${esc(a.name)}</b><span>${fmt(a.minutes)} min</span></span></div>
        </div>`;
      const dropR = dropped ? rankIn(ta, dropped.key) : null;
      const dropText = dropped ? `#${rankIn(pta, dropped.key)} in ${py}, ${dropR ? `now #${dropR}` : `now not in your top ${ta.length}`}` : "";
      out.push(scene({
        id: "then-vs-now", name: "Then vs now", pal: PAL.thenNow, visual: "blobs", dur: 10000,
        audio: cue(ptt[0], { at: 8 }),
        html: `
          <div class="s-list-wrap tvn">
            <p class="s-kicker b">Then vs now</p>
            <h2 class="s-head b">${kin(head)}</h2>
            <div class="tvn-grid">${col(py, ptt[0], pta[0], "then")}<span class="tvn-arrow b" aria-hidden="true">→</span>${col(R.year, tt[0], ta[0], "now")}</div>
            <div class="tvn-notes">${dropped ? `<div class="s-chip b tvn-drop">${artHTML(dropped.key, dropped.name, "a", true)}<span>Out of your top 5<b>${esc(dropped.name)}</b><em>${esc(dropText)}</em></span></div>` : ""}
            ${climb ? `<div class="s-chip b tvn-climb">${artHTML(climb.a.key, climb.a.name, "a", true)}<span>Biggest climber<b>${esc(climb.a.name)}</b><em>#${climb.r0} in ${esc(py)}, now #${climb.r1}</em></span></div>` : ""}</div>
          </div>`,
        beats: [[200, ".s-kicker"], [500, ".s-head"], [1500, ".tvn-col.then"], [2900, ".tvn-arrow"], [3200, ".tvn-col.now"],
          ...(cue(tt[0]) ? [[3200, { audio: cue(tt[0], { at: 8 }) }]] : []), [5200, ".tvn-drop"], [6400, ".tvn-climb"]],
        share: () => ({ kicker: `Then vs now · ${py} → ${R.year}`, head,
          rows: [row(ptt[0], `#1 song in ${py}`, ""), row(tt[0], `#1 song in ${R.year}`, ""),
            row(pta[0], `#1 artist in ${py}`, "", true), row(ta[0], `#1 artist in ${R.year}`, "", true),
            ...(climb ? [row(climb.a, `Biggest climber: #${climb.r0} → #${climb.r1}`, "", true)] : [])] }),
      }));
    }
  }

  /* 11d — streak & skip: the longest run of days with one artist, and the song
   * you skip the most yet keep coming back to (either may be missing) */
  {
    const st = p.artist_streak, sk = p.skip_magnet;
    if ((st && st.days) || (sk && sk.skips)) {
      const md = (d) => fmtDate(d, { month: "short", day: "numeric", year: all ? "numeric" : undefined });
      const tk = st && st.top_track;
      const skChip = (cls) => !sk ? "" : `<div class="${cls}">${artHTML(sk.key, sk.name, "a")}<span>${st ? `Skipped ${plural(sk.skips, "time")}` : (sk.artist ? esc(sk.artist) : "Skipped, and back again")}<b>${esc(sk.name)}</b><em>${st ? `…yet you played it ${plural(sk.plays, "time")}.` : `…and you still played it ${plural(sk.plays, "time")}.`}</em></span></div>`;
      const beats = [[200, ".s-kicker"], [600, ".s-num"], [650, { count: ".count", to: st ? st.days : sk.skips, dur: 1500 }], [1200, ".s-unit"], [1500, ".st-days"], [2600, ".st-who"]];
      if (st && sk) beats.push([4800, ".sk-card"], ...(cue(sk) ? [[4800, { audio: cue(sk, { lofi: true, at: 6 }) }]] : []));
      out.push(scene({
        id: "streak-skip", name: st ? "Streak" : "Skip magnet", pal: st ? palFor(st.key, PAL.streak) : PAL.streak, visual: "blobs",
        dur: st && sk ? 9500 : 7500,
        audio: st ? cue(tk, { at: 6 }) : cue(sk, { at: 6 }),
        html: `
          <div class="s-center streak">
            <p class="s-kicker b">${st ? "Your longest streak" : "Your skip magnet"}</p>
            <div class="s-num b"><span class="count">0</span></div>
            <p class="s-unit b">${st ? `days in a row with ${esc(st.name)}` : "skips"}</p>
            ${st ? `<div class="st-days b" aria-hidden="true">${Array.from({ length: Math.min(30, st.days) }, (_, k) => `<i style="--i:${k}"></i>`).join("")}${st.days > 30 ? "<b>+</b>" : ""}</div>` : ""}
            ${st ? `<div class="s-chip b st-who">${artHTML(tk ? tk.key : st.key, tk ? tk.name : st.name, "a")}<span>${esc(md(st.start))} – ${esc(md(st.end))}<b>${tk ? esc(tk.name) : esc(st.name)}</b><em>${tk ? "On repeat through it" : "Every single day"}</em></span></div>`
              : skChip("s-chip b st-who")}
            ${st && sk ? `<div class="sk-card b"><p class="sk-k">Your skip magnet</p>${skChip("s-chip")}</div>` : ""}
          </div>`,
        beats,
        share: () => st
          ? ({ kicker: "My longest streak", num: st.days, unit: `days in a row with ${st.name}`, sub: `${md(st.start)} – ${md(st.end)}`,
            rows: [...(tk ? [row(tk, "On repeat through it", "")] : []), ...(sk ? [row(sk, `Skip magnet · ${plural(sk.skips, "skip")}`, `${fmt(sk.plays)} plays`)] : [])] })
          : ({ kicker: "My skip magnet", cover: { key: sk.key, name: sk.name }, head: sk.name, by: sk.artist,
            num: sk.skips, unit: `skips, and still ${plural(sk.plays, "play")}` }),
      }));
    }
  }

  /* 12 — who you are: a character made of your stand-out traits */
  const who = character(p);
  {
    const tr = who.traits;
    const step = 1500, t0 = 3600;
    out.push(scene({
      id: "type", name: "Who you are", pal: PAL.type, visual: "bands", dur: t0 + tr.length * step + 3800,
      audio: anyCue([tt[2], tt[1], tt[0]], { lofi: true, at: 14 }),
      html: `
        <div class="s-center who">
          <p class="s-kicker b">You are</p>
          <h2 class="s-title type b">${kin(who.name)}</h2>
          <p class="s-by b">${esc(who.what)}</p>
          ${tr.length ? `<div class="s-traits">${tr.map((t, i) => `
            <div class="tp b t${i}"><b>${esc(t.name.replace(/^The /, ""))}</b><span>${esc(t.text)}</span></div>`).join("")}</div>` : ""}
        </div>`,
      beats: [[200, ".s-kicker"], [700, ".s-title"], [2000, ".s-by"], ...tr.map((t, i) => [t0 + i * step, `.t${i}`])],
      share: () => ({ kicker: "I am", head: who.name, by: who.what,
        rows: tr.slice(0, 4).map((t) => ({ name: t.name.replace(/^The /, ""), sub: t.text })) }),
    }));
  }

  /* 13 — summary */
  out.push(scene({
    id: "summary", name: "Summary", pal: PAL.outro, visual: "blobs", dur: 14000, audio: cue(tt[0], { at: 12 }),
    html: `
      <div class="s-summary">
        <div class="sum-card b">
          <div class="sum-head">${tt[0] ? artHTML(tt[0].key, tt[0].name, "a") : ""}<div><span>Rewrapped</span><b>${esc(Y)}</b></div></div>
          <div class="sum-cols">
            <div><h4>Top artists</h4><ol>${ta.slice(0, 5).map((a) => `<li>${esc(a.name)}</li>`).join("")}</ol></div>
            <div><h4>Top songs</h4><ol>${tt.slice(0, 5).map((t) => `<li>${esc(t.name)}</li>`).join("")}</ol></div>
          </div>
          <div class="sum-nums">
            <div><h4>Minutes</h4><b>${fmt(p.minutes)}</b></div>
            <div><h4>You are</h4><b class="sm">${esc(who.name.replace(/^The /, ""))}</b></div>
          </div>
        </div>
        <div class="sum-actions b">
          <button class="story-pill solid" id="story-save">Save as image</button>
          <button class="story-pill" id="story-replay">Watch again</button>
        </div>
      </div>`,
    beats: [[200, ".sum-card"], [1200, ".sum-actions"]],
    share: "summary",
  }));

  // nothing before the guesses names, shows or plays your #1 song or artist
  const ORDER = ["intro", "minutes", "rhythm", "guess-song", "song", "songs",
    "guess-artist", "artist", "artists", "then-vs-now", "travel", "phases", "years",
    "day", "discovery", "streak-skip", "rarity", "album", "type", "summary"];
  const rank = (sc) => { const i = ORDER.indexOf(sc.id); return i < 0 ? ORDER.length - 1 : i; };
  return out.sort((a, b) => rank(a) - rank(b));
}

/* ================= player engine ================= */

// picks: guess scene id -> the rank you picked, for this sitting; nudge: say why a jump stopped
const S = { open: false, i: 0, scenes: [], clock: null, raf: 0, vis: null, paused: false, picks: {}, nudge: false };

function sceneEl(sc) {
  const el = document.createElement("div");
  el.className = "scene";
  el.dataset.id = sc.id;
  const p = sc.pal;
  el.style.cssText = `--bg0:${p.bg0};--bg1:${p.bg1};--bg2:${p.bg2};--accent:${p.accent};--soft:${p.soft}`;
  el.innerHTML = `<canvas class="scene-canvas" aria-hidden="true"></canvas><div class="scene-body">${sc.html}</div>`;
  el.querySelectorAll("img").forEach((im) => { im.draggable = false; });  // hold-to-pause mustn't pick up a cover
  return el;
}

// resume: carry on from where the running visual is (a resize redraws it at the new size)
function startVisual(el, sc, resume = false) {
  const from = resume && S.vis && S.vis.state ? S.vis.state() : null;
  if (S.vis) S.vis.stop();
  S.vis = null;
  const cv = el.querySelector(".scene-canvas");
  const fn = Visuals[sc.visual];
  if (cv && fn) S.vis = fn(cv, { pal: sc.pal, data: sc.vdata, from });
}

function renderProgress() {
  $("#story-progress").innerHTML = S.scenes.map((sc, i) =>
    `<button class="seg ${i < S.i ? "done" : ""}" data-i="${i}" title="${esc(sc.name)}" aria-label="${esc(sc.name)}"><i></i></button>`).join("");
}

function setFill() {
  const sc = S.scenes[S.i], c = S.clock;
  const f = $(`#story-progress .seg[data-i="${S.i}"] i`);
  if (f && sc && c) f.style.transform = `scaleX(${Math.min(1, c.t / sc.dur)})`;
}

function countUp(el, to, dur, instant) {
  const dec = to < 10 && to % 1 ? 1 : 0;
  if (instant || REDUCED) { el.textContent = fmt(to, dec); return; }
  const t0 = performance.now();
  const step = (now) => {
    if (!S.open) return;
    const f = Math.min(1, (now - t0) / dur);
    const e = f === 1 ? 1 : 1 - Math.pow(2, -10 * f);
    el.textContent = fmt(to * e, dec);
    if (f < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function applyBeat(b, instant) {
  const root = $("#story-stage .scene:last-child");
  if (!root) return;
  const [, what] = b;
  if (typeof what === "string") {
    root.querySelectorAll(what).forEach((e) => e.classList.add("in"));
  } else if (what.count) {
    const e = root.querySelector(what.count);
    if (e) countUp(e, what.to, what.dur || 1500, instant);
  } else if (what.hide) {
    root.querySelectorAll(what.hide).forEach((e) => e.classList.add("gone"));
  } else if (what.wait) {
    Guess.wait(root, instant);
  } else if (what.run) {
    what.run(root, instant);
  } else if (what.audio) {
    Sound.play(what.audio, { instant });
  } else if (what.stagger) {
    root.querySelectorAll(what.stagger).forEach((e, k) => {
      e.style.transitionDelay = instant ? "0ms" : `${k * (what.step || 150)}ms`;
      e.classList.add("in");
    });
  }
}

// fires every beat up to upTo, in order. It stops at a guess that is waiting
// for a pick: nothing after it (the shuffle, the reveal) runs without one,
// however far the clock got.
function fire(upTo, instant = false) {
  const sc = S.scenes[S.i], c = S.clock;
  while (!c.waiting && c.fired < sc.beats.length && sc.beats[c.fired][0] <= upTo) {
    const b = sc.beats[c.fired];
    if (b[1].needsPick && Guess.open()) { c.waiting = true; c.t = Math.min(c.t, b[0]); break; }
    applyBeat(b, instant);
    c.fired++;
  }
}

function tick(now) {
  S.raf = requestAnimationFrame(tick);
  const c = S.clock, sc = S.scenes[S.i];
  if (!c || !S.open) return;
  const dt = Math.min(100, now - c.last);  // one slow frame can't leap over beats
  c.last = now;
  if (S.paused || c.done || c.waiting) return;
  c.t += dt;
  fire(c.t);
  if (c.waiting) return;
  setFill();
  if (c.t >= sc.dur) {
    if (S.i < S.scenes.length - 1) go(S.i + 1);
    else c.done = true;
  }
}

function go(i) {
  if (i < 0) i = 0;
  if (i >= S.scenes.length) { closeStory(); return; }
  const prevI = S.i;
  S.i = i;
  const sc = S.scenes[i];
  const stage = $("#story-stage");
  const old = $$(".scene", stage);
  old.forEach((o) => {
    o.classList.add(i >= prevI ? "out-fwd" : "out-back");
    setTimeout(() => o.remove(), 520);
  });
  const el = sceneEl(sc);
  el.classList.add(i >= prevI ? "in-fwd" : "in-back");
  stage.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  $("#story").style.setProperty("--glow", sc.pal.bg1);
  if (sc.guess) Guess.restore(el, sc);
  startVisual(el, sc);
  renderProgress();
  S.nudge = false;
  S.clock = { t: 0, last: performance.now(), fired: 0, done: false };
  setPaused(false);
  updateShare();
  // the address follows the story, so a link opens this very scene
  history.replaceState(null, "", `#story/${encodeURIComponent(R.year)}/${encodeURIComponent(sc.id)}`);
  // audio follows the scene
  Sound.play(sc.audio || null);  // no song: the ambient bed
  // this scene's later songs and the next scene's: fetched and levelled ahead of time
  prepareScene(sc);
  prepareScene(S.scenes[i + 1]);
}

/* any move forward (tap, Next, the right arrow, a later progress segment) */
function forward(i = S.i + 1) {
  const g = Guess.open();
  if (g) return Guess.nudge(g);  // no peeking: pick first
  // a jump ahead stops at the first guess you haven't answered yet
  for (let k = S.i + 1; k < Math.min(i, S.scenes.length); k++) {
    const sc = S.scenes[k];
    if (sc.guess && S.picks[sc.id] == null) { go(k); S.nudge = true; return; }
  }
  go(i);
}

/* Skip ahead: straight to the next scene. A scene still drawing its canvas
 * (the flights, the biggest day) races to the end of it first and then moves on
 * by itself after a moment, unless paused; a second press goes right away. */
const RUSH = { flights: 1.4, days: 0.6 };  // seconds to race through what's left
function skipAhead() {
  const sc = S.scenes[S.i], c = S.clock;
  if (!sc || !c) return;
  const g = Guess.open();
  if (g) return Guess.nudge(g);
  const rush = RUSH[sc.visual];
  if (!c.rushing && rush && S.vis && S.vis.rush && S.vis.running()) {
    const el = $("#story-stage .scene:last-child");
    if (el) el.classList.add("quick");
    S.vis.rush(rush);
    fire(Infinity, true);
    c.rushing = true;
    c.t = Math.max(c.t, sc.dur - (rush * 1000 + 1200));  // the clock moves on when the race is over, plus a beat
    setFill();
    return;
  }
  if (S.i < S.scenes.length - 1) go(S.i + 1);
}

function setPaused(p) {
  S.paused = p;
  $("#story").classList.toggle("is-paused", p);
  Sound.pause(p);
}

// #story, #story/2025 or #story/2025/song -> { year, id }
function storyLink() {
  const m = /^#story(?:\/([^/]*))?(?:\/([^/]*))?$/.exec(location.hash);
  if (!m) return null;
  const dec = (v) => { try { return v ? decodeURIComponent(v) : null; } catch (e) { return null; } };
  return { year: dec(m[1]), id: dec(m[2]) };
}

function openStory() {
  if (!R.data) return;
  if (window.Preview) Preview.stop(200);
  // a link into the story picks its year and scene (while open, the address is our own)
  const link = S.open ? null : storyLink();
  const years = [...R.data.meta.years.map(String), "all"];
  if (link && link.year && link.year !== R.year && years.includes(link.year)) {
    if (typeof setYear === "function") setYear(link.year); else R.year = link.year;
  }
  S.scenes = buildScenes();
  if (!S.scenes.length) return;
  const start = link && link.id ? Math.max(0, S.scenes.findIndex((x) => x.id === link.id)) : 0;
  S.open = true;
  S.i = 0;
  S.picks = {};
  const st = $("#story");
  st.classList.add("open");
  st.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  $("#story-year").textContent = R.year === "all" ? "All time" : R.year;
  renderSoundBtn();
  $("#story-stage").innerHTML = "";
  cancelAnimationFrame(S.raf);
  S.raf = requestAnimationFrame(tick);
  go(start);
  const song = S.scenes.find((s) => s.audio);
  if (song) Sound.prepare(song.audio);  // resolve early
}

function closeStory() {
  S.open = false;
  cancelAnimationFrame(S.raf);
  if (S.vis) S.vis.stop();
  Sound.stop(200);
  const st = $("#story");
  st.classList.remove("open", "is-paused");
  st.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  $("#story-stage").innerHTML = "";
  history.replaceState(null, "", location.pathname + location.search);
}

/* ================= images: the summary and a card per scene =================
 * Drawn on a canvas at 1080 x 1920 and downloaded; nothing leaves the computer. */

const DISP = '"Bricolage Grotesque", Inter, sans-serif';

function loadImg(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const im = new Image();
    if (/^https?:/.test(src)) im.crossOrigin = "anonymous";  // a remote cover must not taint the canvas
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });
}

// the backdrop both images share: the palette's gradient, diagonal bands and a glow
function cardBase(x, W, H, pal) {
  const g = x.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, pal.bg1); g.addColorStop(0.6, pal.bg0); g.addColorStop(1, pal.bg2);
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.save(); x.translate(W / 2, H * 0.2); x.rotate(-0.42);
  for (let i = -4; i < 5; i++) { x.fillStyle = (i % 2 ? pal.accent : pal.soft).replace(")", " / 0.12)"); x.fillRect(i * 260, -900, 130, 1800); }
  x.restore();
  const r = x.createRadialGradient(W * 0.5, H * 0.3, 0, W * 0.5, H * 0.3, W * 0.9);
  r.addColorStop(0, pal.accent.replace(")", " / 0.22)")); r.addColorStop(1, pal.accent.replace(")", " / 0)"));
  x.fillStyle = r; x.fillRect(0, 0, W, H);
}

// shorten text with an ellipsis until it fits
function clipText(x, s, w) {
  let t = String(s);
  if (x.measureText(t).width <= w) return t;
  while (t.length > 1 && x.measureText(t + "…").width > w) t = [...t].slice(0, -1).join("");
  return t.trimEnd() + "…";
}

// break text into at most max lines of width w (the last one ellipsed)
function wrapText(x, s, w, max = 3) {
  const words = String(s).split(/\s+/).filter(Boolean), lines = [];
  let cur = "";
  for (const wd of words) {
    const tryL = cur ? cur + " " + wd : wd;
    if (x.measureText(tryL).width <= w || !cur) cur = tryL;
    else { lines.push(cur); cur = wd; }
  }
  if (cur) lines.push(cur);
  if (lines.length > max) { lines.length = max; lines[max - 1] += "…"; }
  return lines.map((l) => clipText(x, l, w));
}

// a cover (or a lettered placeholder), square or round, with a soft shadow
function drawCover(x, im, name, X, Y, size, round, pal) {
  const path = () => { x.beginPath(); if (round) x.arc(X + size / 2, Y + size / 2, size / 2, 0, Math.PI * 2); else x.roundRect(X, Y, size, size, size * 0.045); };
  x.save();
  x.shadowColor = "rgba(0,0,0,0.45)"; x.shadowBlur = size * 0.1; x.shadowOffsetY = size * 0.04;
  x.fillStyle = im ? pal.bg1 : `hsl(${nameHue(name || "?")} 45% 40%)`;
  path(); x.fill();
  x.restore();
  if (im) { x.save(); path(); x.clip(); x.drawImage(im, X, Y, size, size); x.restore(); return; }
  x.fillStyle = "rgba(255,255,255,0.92)"; x.textAlign = "center"; x.textBaseline = "middle";
  x.font = `800 ${Math.round(size * 0.42)}px ${DISP}`;
  x.fillText(initials(name), X + size / 2, Y + size / 2 + size * 0.02);
  x.textBaseline = "alphabetic";
}

// the mark at the foot of every image
function drawMark(x, W, H, pal) {
  x.textAlign = "left"; x.font = `800 60px ${DISP}`;
  const w1 = x.measureText("rewrapped").width, w2 = x.measureText(".").width, X = (W - w1 - w2) / 2;
  x.fillStyle = "#fff"; x.fillText("rewrapped", X, H - 120);
  x.fillStyle = pal.accent; x.fillText(".", X + w1, H - 120);
  x.fillStyle = "rgba(255,255,255,0.5)"; x.font = `500 26px Inter, sans-serif`; x.textAlign = "center";
  x.fillText("Rebuilt from my own listening history", W / 2, H - 70);
}

function download(cv, name, redraw) {
  let href;
  try { href = cv.toDataURL("image/png"); } catch (e) { return redraw && redraw(); }  // a cover tainted it: again, without covers
  const a = document.createElement("a");
  a.download = name;
  a.href = href;
  a.click();
}

const spaced = (x, px) => { if ("letterSpacing" in x) x.letterSpacing = `${px}px`; };

/* A card for one scene: its kicker, a cover, the headline, the big number and
 * up to five rows, laid out top to bottom and centred in the frame. */
async function drawShare(spec, pal, name, covers = true) {
  const W = 1080, H = 1920, PAD = 90, TW = W - PAD * 2;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const x = cv.getContext("2d");
  await document.fonts.ready;
  const rows = (spec.rows || []).slice(0, 5);
  const keys = [spec.cover && spec.cover.key, ...rows.map((r) => r.key)];
  const imgs = await Promise.all(keys.map((k) => covers && k ? loadImg(artFor(k)?.img) : null));
  cardBase(x, W, H, pal);

  // measure every block first, so the whole stack can sit in the middle
  const layout = (coverSize, subOn, k = 1) => {  // k: how big the rows are drawn
    const B = [];
    if (spec.kicker) B.push({ h: 60, draw(y) { spaced(x, 6); x.font = `700 32px Inter, sans-serif`; x.fillStyle = pal.soft; x.textAlign = "center"; x.fillText(clipText(x, String(spec.kicker).toUpperCase(), TW), W / 2, y + 36); spaced(x, 0); } });
    if (spec.cover && coverSize) B.push({ h: coverSize + 20, draw(y) { drawCover(x, imgs[0], spec.cover.name, (W - coverSize) / 2, y + 10, coverSize, spec.cover.round, pal); } });
    if (spec.head) {
      let px = String(spec.head).length > 28 ? 84 : 104;
      x.font = `800 ${px}px ${DISP}`;
      let lines = wrapText(x, spec.head, TW, 3);
      if (lines.length === 3 && px > 84) { px = 84; x.font = `800 ${px}px ${DISP}`; lines = wrapText(x, spec.head, TW, 3); }
      const lh = px * 1.02, ff = x.font;
      B.push({ h: lines.length * lh + 10, draw(y) { spaced(x, -px * 0.03); x.font = ff; x.fillStyle = "#fff"; x.textAlign = "center"; lines.forEach((l, i) => x.fillText(l, W / 2, y + px * 0.86 + i * lh)); spaced(x, 0); } });
    }
    if (spec.by) {
      x.font = `500 42px Inter, sans-serif`;
      const bl = wrapText(x, spec.by, TW, 3);
      B.push({ h: bl.length * 56 + 8, draw(y) { x.font = `500 42px Inter, sans-serif`; x.fillStyle = "rgba(255,255,255,0.78)"; x.textAlign = "center"; bl.forEach((l, i) => x.fillText(l, W / 2, y + 46 + i * 56)); } });
    }
    if (spec.num != null && !Number.isNaN(+spec.num)) {
      const n = fmt(spec.num);
      let px = 230; x.font = `800 ${px}px ${DISP}`;
      while (x.measureText(n).width > TW && px > 120) { px -= 10; x.font = `800 ${px}px ${DISP}`; }
      const fn = x.font;
      B.push({ h: px * 0.98, draw(y) { spaced(x, -px * 0.04); x.font = fn; x.fillStyle = pal.soft; x.textAlign = "center"; x.fillText(n, W / 2, y + px * 0.8); spaced(x, 0); } });
      if (spec.unit) {
        x.font = `700 48px ${DISP}`;
        const ul = wrapText(x, spec.unit, TW, 2);
        B.push({ h: ul.length * 58 + 6, draw(y) { x.font = `700 48px ${DISP}`; x.fillStyle = "#fff"; x.textAlign = "center"; ul.forEach((l, i) => x.fillText(l, W / 2, y + 46 + i * 58)); } });
      }
    }
    if (spec.sub && subOn) {
      x.font = `500 38px Inter, sans-serif`;
      const sl = wrapText(x, spec.sub, TW - 60, 3);
      B.push({ h: sl.length * 54 + 6, draw(y) { x.font = `500 38px Inter, sans-serif`; x.fillStyle = "rgba(255,255,255,0.86)"; x.textAlign = "center"; sl.forEach((l, i) => x.fillText(l, W / 2, y + 40 + i * 54)); } });
    }
    if (spec.bars && spec.bars.data && spec.bars.data.length) {
      const d = spec.bars.data, max = Math.max(...d, 1), bh = 240, slot = TW / d.length;
      B.push({ h: bh + 60, draw(y) {
        d.forEach((v, i) => {
          const h = Math.max(6, (bh - 20) * v / max);
          x.fillStyle = i === spec.bars.hot ? pal.accent : pal.soft.replace(")", " / 0.45)");
          x.beginPath(); x.roundRect(PAD + i * slot + slot * 0.18, y + bh - h, slot * 0.64, h, [8, 8, 2, 2]); x.fill();
        });
        x.font = `500 26px Inter, sans-serif`; x.fillStyle = "rgba(255,255,255,0.55)";
        [[0, "12 AM", "left"], [6, "6 AM", "center"], [12, "12 PM", "center"], [18, "6 PM", "center"], [24, "12 AM", "right"]].forEach(([h, t, al]) => {
          x.textAlign = al; x.fillText(t, PAD + h * slot, y + bh + 44);
        });
      } });
    }
    if (rows.length) {
      const words = rows.every((r) => !r.key);  // rows of words only (traits): their line can run to two
      const rh = (words ? 170 : 132) * k, gap = 14 * k, cs = 100 * k, panel = rows.length * rh + (rows.length - 1) * gap + 48;
      B.push({ h: panel, draw(y) {
        x.fillStyle = "rgba(0,0,0,0.26)";
        x.beginPath(); x.roundRect(PAD - 30, y, TW + 60, panel, 36); x.fill();
        rows.forEach((r, i) => {
          const ry = y + 24 + i * (rh + gap), mid = ry + rh / 2;
          let X = PAD;
          if (spec.ranked) {
            x.font = `800 ${54 * k}px ${DISP}`; x.fillStyle = pal.soft; x.textAlign = "center";
            x.fillText(String(i + 1), X + 22 * k, mid + 19 * k); X += 64 * k;
          }
          if (r.key) { drawCover(x, imgs[1 + i], r.name, X, mid - cs / 2, cs, r.round, pal); X += cs + 28 * k; }
          x.font = `700 ${36 * k}px ${DISP}`;
          const vw = r.val ? x.measureText(r.val).width + 24 : 0;
          if (r.val) { x.fillStyle = pal.soft; x.textAlign = "right"; x.fillText(r.val, PAD + TW, mid + 12 * k); }
          const tw = PAD + TW - X - vw;
          x.textAlign = "left";
          x.font = `500 ${30 * k}px Inter, sans-serif`;
          const sl = r.sub ? wrapText(x, r.sub, tw, words ? 2 : 1) : [];
          const top = mid - (sl.length * 40 * k) / 2 + 9 * k;  // name and its lines, centred in the row
          x.font = `700 ${44 * k}px ${DISP}`; x.fillStyle = "#fff";
          x.fillText(clipText(x, r.name, tw), X, sl.length ? top : mid + 15 * k);
          x.font = `500 ${30 * k}px Inter, sans-serif`; x.fillStyle = "rgba(255,255,255,0.7)";
          sl.forEach((l, j) => x.fillText(l, X, top + 44 * k + j * 40 * k));
        });
      } });
    }
    return B;
  };
  const GAP = 30, TOP = 150, ROOM = H - 260 - TOP;
  const big = spec.cover ? (rows.length ? 380 : 600) : 0;
  let blocks = null;
  // the roomiest version that fits: bigger rows first, then smaller covers, then no line under
  for (const [c, sub, k] of [[big, true, 1.25], [big, true, 1], [Math.min(big, 420), true, 1], [Math.min(big, 300), true, 1], [Math.min(big, 300), false, 1], [0, false, 1]]) {
    blocks = layout(c, sub, rows.length ? k : 1);
    if (blocks.reduce((n, b) => n + b.h, 0) + GAP * (blocks.length - 1) <= ROOM) break;
  }
  const total = blocks.reduce((n, b) => n + b.h, 0) + GAP * (blocks.length - 1);
  let y = TOP + Math.max(0, (ROOM - total) / 2);
  blocks.forEach((b) => { b.draw(y); y += b.h + GAP; });
  drawMark(x, W, H, pal);
  download(cv, name, covers ? () => drawShare(spec, pal, name, false) : null);
}

// the scene in front can be shared (a guess only once its answer is out)
function shareable() {
  const sc = S.open && S.scenes[S.i];
  if (!sc || !sc.share) return false;
  if (sc.guess) return !!$("#story-stage .scene:last-child .s-guess.revealed");
  return true;
}

function updateShare() {
  const b = $("#story-share");
  if (!b) return;
  const ok = shareable();
  b.classList.toggle("is-off", !ok);
  b.disabled = !ok;
}

function shareScene() {
  if (!shareable()) return;
  const sc = S.scenes[S.i];
  if (sc.share === "summary") return saveSummary();
  const spec = sc.share();
  return drawShare(spec, spec.pal || sc.pal, `rewrapped-${R.year}-${sc.id}.png`);
}

async function saveSummary(covers = true) {
  const p = period();
  const W = 1080, H = 1920;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const x = cv.getContext("2d");
  await document.fonts.ready;
  const tt = p.top_tracks || [], ta = p.top_artists || [];
  const pal = palFor(tt[0]?.key, PAL.outro);
  cardBase(x, W, H, pal);
  const im = covers ? await loadImg(artFor(tt[0]?.key)?.img) : null;
  const cs = 560;
  drawCover(x, im, tt[0]?.name, (W - cs) / 2, 150, cs, false, pal);
  x.fillStyle = "#fff";
  x.textAlign = "center";
  x.font = `800 64px ${DISP}`;
  x.fillText(R.year === "all" ? "All time, rewrapped" : `${R.year}, rewrapped`, W / 2, 830);
  x.textAlign = "left";
  const col = (title, rows, X) => {
    x.fillStyle = "rgba(255,255,255,0.65)"; x.font = `600 30px Inter, sans-serif`; x.fillText(title, X, 960);
    rows.forEach((r, i) => {
      x.font = `700 40px ${DISP}`;
      x.fillStyle = "rgba(255,255,255,0.45)"; x.fillText(String(i + 1), X, 1030 + i * 70);
      x.fillStyle = "#fff"; x.fillText(clipText(x, r, 380), X + 50, 1030 + i * 70);
    });
  };
  col("Top artists", ta.slice(0, 5).map((a) => a.name), 90);
  col("Top songs", tt.slice(0, 5).map((t) => t.name), 570);
  const ty = character(p);
  x.fillStyle = "rgba(255,255,255,0.65)"; x.font = `600 30px Inter, sans-serif`;
  x.fillText("Minutes listened", 90, 1480); x.fillText("You are", 570, 1480);
  x.fillStyle = "#fff"; x.font = `800 86px ${DISP}`; x.fillText(fmt(p.minutes), 90, 1575);
  x.font = `800 52px ${DISP}`; x.fillText(clipText(x, ty ? ty.name.replace(/^The /, "") : "–", 420), 570, 1565);
  drawMark(x, W, H, pal);
  download(cv, `rewrapped-${R.year}.png`, covers ? () => saveSummary(false) : null);
}

/* ================= wiring ================= */

(function initStory() {
  const stage = $("#story-stage");
  // share: a picture of the scene in front, saved to this computer
  const share = document.createElement("button");
  share.className = "story-btn";
  share.id = "story-share";
  share.title = "Save this scene as an image";
  share.setAttribute("aria-label", "Save this scene as an image");
  share.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 13v5.5A1.5 1.5 0 006.5 20h11a1.5 1.5 0 001.5-1.5V13" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>`;
  $("#story-sound").before(share);
  share.addEventListener("click", shareScene);
  const skip = $("#story-skip");
  skip.title = "Next scene (S)";
  $("#story-close").addEventListener("click", closeStory);
  $("#story-prev").addEventListener("click", () => go(S.i - 1));
  $("#story-next").addEventListener("click", () => forward());
  $("#story-skip").addEventListener("click", skipAhead);
  $("#story-sound").addEventListener("click", () => Sound.toggle());
  $("#story-backdrop").addEventListener("click", closeStory);
  $("#story-progress").addEventListener("click", (e) => {
    const b = e.target.closest(".seg");
    if (b) +b.dataset.i > S.i ? forward(+b.dataset.i) : go(+b.dataset.i);
  });
  stage.addEventListener("click", (e) => {
    if (e.target.closest("#story-replay")) { e.stopPropagation(); S.picks = {}; go(0); }  // from the top: guess again
    if (e.target.closest("#story-save")) { e.stopPropagation(); saveSummary(); }
    const cube = e.target.closest(".g-cube");
    if (cube) { e.stopPropagation(); Guess.pick(cube); }
  });

  /* hold to pause, tap left third = back, elsewhere = forward */
  let downT = 0, downX = 0, downY = 0, held = false, holdTimer = 0, onBtn = false;
  stage.addEventListener("pointerdown", (e) => {
    onBtn = !!e.target.closest("button");
    downT = performance.now(); downX = e.clientX; downY = e.clientY; held = false;
    clearTimeout(holdTimer);
    if (!onBtn) holdTimer = setTimeout(() => { held = true; setPaused(true); }, 220);
  });
  const up = (e) => {
    clearTimeout(holdTimer);
    if (onBtn) return;
    if (held) { held = false; setPaused(false); return; }
    if (e.type !== "pointerup" || performance.now() - downT > 400 || Math.hypot(e.clientX - downX, e.clientY - downY) > 14) return;
    const r = stage.getBoundingClientRect();
    if (e.clientX - r.left < r.width / 3) go(S.i - 1); else forward();
  };
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);

  document.addEventListener("keydown", (e) => {
    if (!S.open) return;
    const k = e.key.toLowerCase();
    if (k === "escape") closeStory();
    else if (k === "arrowright") forward();
    else if (k === "arrowleft") go(S.i - 1);
    else if (k === " ") { e.preventDefault(); setPaused(!S.paused); }
    else if (k === "s") skipAhead();
    else if (k === "m") Sound.toggle();
    else return;
    e.preventDefault();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden && S.open) setPaused(true); });
  let rz = 0;
  addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(() => {
      if (!S.open) return;
      const el = $("#story-stage .scene:last-child");
      if (el) startVisual(el, S.scenes[S.i], true);  // same moment, new size: no replay
    }, 150);
  });

  // a link straight into the story (#story/2025/song) opens it once the data is in
  const fromLink = () => { if (storyLink() && R.data && R.year && !S.open) openStory(); };
  addEventListener("hashchange", fromLink);
  let tries = 0;
  const wait = setInterval(() => { if ((R.data && R.year) || ++tries > 300) { clearInterval(wait); fromLink(); } }, 100);
})();
