/* Rewrapped — shareable images. Share.card(kind, year) draws a 1080×1350
 * PNG in the browser and saves it to this computer: nothing is uploaded.
 * kind: "hero" (the headline numbers), "top" (top 5 songs and artists) or
 * "wrapped" (what Spotify's Wrapped counted vs the full year).
 * Share.render(kind, year) gives the canvas without saving it. */
const Share = (() => {
  const W = 1080, H = 1350, PAD = 80;
  const C = {
    bg: "#0f0f0f", text: "#ffffff", text2: "#b3b3b3", text3: "#7c7c7c",
    accent: "#1db954", hi: "#1ed760", blue: "#3aa6d9", teal: "#2ab7ca", warm: "#f3a46b",
    tile: "rgba(255, 255, 255, 0.05)", edge: "rgba(255, 255, 255, 0.10)",
  };
  const DISPLAY = '"Bricolage Grotesque", "Inter", system-ui, sans-serif';
  const BODY = '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif';
  const imgs = new Map();
  let busy = false;

  /* ---------- drawing helpers ---------- */

  async function fontsReady() {
    if (!document.fonts?.load) return;
    const want = [`800 100px ${DISPLAY}`, `700 60px ${DISPLAY}`, `400 30px ${BODY}`, `600 30px ${BODY}`, `700 30px ${BODY}`];
    await Promise.race([
      Promise.all(want.map((f) => document.fonts.load(f).catch(() => null))),
      new Promise((r) => setTimeout(r, 2500)),
    ]);
  }

  function loadImg(src) {
    if (!src) return Promise.resolve(null);
    if (!imgs.has(src)) {
      imgs.set(src, new Promise((res) => {
        const im = new Image();
        im.decoding = "async";
        im.onload = () => res(im);
        im.onerror = () => res(null);
        im.src = src;
      }));
    }
    return imgs.get(src);
  }

  // covers only from our own /artwork/ folder, so the canvas stays exportable
  const coverSrc = (key) => {
    const a = artFor(key);
    return a && typeof a.img === "string" && a.img.startsWith("/") && !a.img.startsWith("//") ? a.img : null;
  };

  function font(ctx, weight, size, fam = BODY) { ctx.font = `${weight} ${size}px ${fam}`; }
  function spacing(ctx, px) { if ("letterSpacing" in ctx) ctx.letterSpacing = `${px}px`; }

  // write text, cut with an ellipsis to fit maxW
  function text(ctx, s, x, y, maxW, align = "left") {
    s = String(s ?? "");
    ctx.textAlign = align;
    if (maxW && ctx.measureText(s).width > maxW) {
      const ch = [...s];
      let lo = 0, hi = ch.length;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ctx.measureText(ch.slice(0, mid).join("").trimEnd() + "…").width <= maxW) lo = mid; else hi = mid - 1; }
      s = ch.slice(0, lo).join("").trimEnd() + "…";
    }
    ctx.fillText(s, x, y);
    return ctx.measureText(s).width;
  }

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else { ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  }

  function tile(ctx, x, y, w, h, r = 28) {
    rr(ctx, x, y, w, h, r);
    ctx.fillStyle = C.tile; ctx.fill();
    ctx.strokeStyle = C.edge; ctx.lineWidth = 2; ctx.stroke();
  }

  function background(ctx) {
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);
    const blob = (x, y, rx, ry, rgba) => {
      ctx.save();
      ctx.translate(x, y); ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, rgba); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
      ctx.restore();
    };
    blob(160, 40, 760, 560, "rgba(29, 185, 84, 0.30)");
    blob(1020, 260, 640, 480, "rgba(58, 166, 217, 0.22)");
    blob(560, 1420, 860, 480, "rgba(42, 183, 202, 0.15)");
  }

  async function cover(ctx, key, name, x, y, s, round = false, r = 12) {
    const im = await loadImg(coverSrc(key));
    ctx.save();
    if (round) { ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s / 2, 0, Math.PI * 2); } else rr(ctx, x, y, s, s, r);
    ctx.clip();
    if (im) {
      const iw = im.naturalWidth || s, ih = im.naturalHeight || s, k = Math.max(s / iw, s / ih);
      ctx.drawImage(im, x + (s - iw * k) / 2, y + (s - ih * k) / 2, iw * k, ih * k);
    } else {  // lettered placeholder, same colours as the page's
      const h = nameHue(name || "?");
      const g = ctx.createLinearGradient(x, y, x + s, y + s);
      g.addColorStop(0, `hsl(${h} 55% 38%)`); g.addColorStop(1, `hsl(${(h + 40) % 360} 60% 22%)`);
      ctx.fillStyle = g; ctx.fillRect(x, y, s, s);
      ctx.fillStyle = "rgba(255,255,255,0.88)";
      font(ctx, 700, Math.round(s * 0.42), DISPLAY);
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(initials(name), x + s / 2, y + s / 2 + s * 0.02);
      ctx.textBaseline = "alphabetic";
    }
    ctx.restore();
  }

  function kicker(ctx, s, y, color = C.hi) {
    font(ctx, 700, 28); spacing(ctx, 6); ctx.fillStyle = color;
    text(ctx, s.toUpperCase(), PAD, y, W - 2 * PAD);
    spacing(ctx, 0);
  }

  // "rewrapped." in the page's green-teal-blue gradient
  function gradText(ctx, s, x, y) {
    const w = ctx.measureText(s).width;
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0.1, C.hi); g.addColorStop(0.55, C.teal); g.addColorStop(0.9, C.blue);
    ctx.fillStyle = g; ctx.textAlign = "left"; ctx.fillText(s, x, y);
  }

  function title(ctx, lines, y0, size, lh) {
    font(ctx, 800, size, DISPLAY); spacing(ctx, -size * 0.04);
    lines.forEach((l, i) => {
      if (l.grad) gradText(ctx, l.s, PAD - 4, y0 + i * lh);
      else { ctx.fillStyle = C.text; text(ctx, l.s, PAD - 4, y0 + i * lh, W - 2 * PAD); }
    });
    spacing(ctx, 0);
  }

  function footer(ctx, right) {
    ctx.fillStyle = "rgba(255,255,255,0.10)"; ctx.fillRect(PAD, H - 118, W - 2 * PAD, 2);
    font(ctx, 800, 40, DISPLAY); spacing(ctx, -0.8);
    ctx.fillStyle = C.text; ctx.textAlign = "left"; ctx.fillText("Re", PAD, H - 56);
    const w = ctx.measureText("Re").width;
    ctx.fillStyle = C.hi; ctx.fillText("wrapped", PAD + w, H - 56);
    spacing(ctx, 0);
    font(ctx, 500, 24); ctx.fillStyle = C.text3;
    text(ctx, right, W - PAD, H - 62, 560, "right");
  }

  /* ---------- data ---------- */

  function periodOf(year) {
    const all = year === "all";
    return { all, p: all ? R.data.lifetime : R.data.per_year[year], label: all ? "All time" : String(year) };
  }

  function span(p) {
    const c = p.coverage || {};
    return c.start && c.end ? `${fmtDate(c.start, { month: "short", year: "numeric" })} – ${fmtDate(c.end, { month: "short", year: "numeric" })}` : "";
  }

  function deltaText(p, year) {
    const v = p.vs_last_year;
    if (!v || v.change_pct == null) return null;
    const up = v.change_pct >= 0;
    return { s: `${up ? "▲" : "▼"} ${fmtPct(Math.abs(v.change_pct))} vs ${v.same_window ? "same days of " : ""}${v.prev_year ?? (year !== "all" ? +year - 1 : "")}`.trim(), up };
  }

  /* ---------- cards ---------- */

  async function hero(ctx, year) {
    const { all, p, label } = periodOf(year);
    kicker(ctx, all ? `All time · ${span(p)}` : `Rewrapped · ${label}${p.coverage?.partial ? " · partial year" : ""}`, 150);
    title(ctx, [{ s: all ? "Every year," : `Your ${label},` }, { s: "rewrapped.", grad: true }], 280, 128, 118);

    // minutes, the big one
    let y = 460;
    tile(ctx, PAD, y, W - 2 * PAD, 200);
    font(ctx, 800, 116, DISPLAY); spacing(ctx, -4); ctx.fillStyle = C.text;
    text(ctx, fmt(p.minutes), PAD + 40, y + 124, W - 2 * PAD - 80);
    spacing(ctx, 0);
    font(ctx, 600, 32); ctx.fillStyle = C.text;
    const lw = text(ctx, "minutes", PAD + 42, y + 170);
    font(ctx, 400, 28); ctx.fillStyle = C.text3;
    text(ctx, ` · ${fmt(p.minutes / 1440, 1)} days of sound`, PAD + 42 + lw, y + 170, 460);
    const d = deltaText(p, year);
    if (d) {
      font(ctx, 700, 28); ctx.fillStyle = d.up ? C.hi : C.warm;
      text(ctx, d.s, W - PAD - 40, y + 170, 380, "right");
    }

    // four smaller numbers
    const stats = [[p.plays, "plays"], [p.unique_tracks, "songs"], [p.unique_artists, "artists"], [p.days_listened, "days you pressed play"]];
    const tw = (W - 2 * PAD - 24) / 2, th = 150;
    stats.forEach(([v, l], i) => {
      const x = PAD + (i % 2) * (tw + 24), ty = 684 + Math.floor(i / 2) * (th + 24);
      tile(ctx, x, ty, tw, th);
      font(ctx, 800, 70, DISPLAY); spacing(ctx, -2); ctx.fillStyle = C.text;
      text(ctx, fmt(v), x + 34, ty + 86, tw - 68);
      spacing(ctx, 0);
      font(ctx, 600, 27); ctx.fillStyle = C.text2;
      text(ctx, l, x + 36, ty + 126, tw - 70);
    });

    // top artist and top song
    const ta = (p.top_artists || [])[0], tt = (p.top_tracks || [])[0];
    const picks = [["Top artist", ta, true], ["Top song", tt, false]].filter((x) => x[1]);
    const pw = picks.length > 1 ? tw : W - 2 * PAD, py = 1046, ph = 150;
    for (const [i, [lab, it, round]] of picks.entries()) {
      const x = PAD + i * (tw + 24);
      tile(ctx, x, py, pw, ph);
      await cover(ctx, it.key, it.name, x + 22, py + 22, 106, round, 14);
      const tx = x + 150, mw = pw - 150 - 24;
      font(ctx, 700, 21); spacing(ctx, 3.5); ctx.fillStyle = C.hi;
      text(ctx, lab.toUpperCase(), tx, py + 54, mw);
      spacing(ctx, 0);
      font(ctx, 700, 36, DISPLAY); ctx.fillStyle = C.text;
      text(ctx, it.name, tx, py + 96, mw);
      if (it.artist) { font(ctx, 400, 25); ctx.fillStyle = C.text2; text(ctx, it.artist, tx, py + 130, mw); }
      else { font(ctx, 400, 25); ctx.fillStyle = C.text2; text(ctx, `${fmt(it.minutes)} min`, tx, py + 130, mw); }
    }
    footer(ctx, all ? "Every year of my listening" : `My ${label} in music`);
  }

  async function top(ctx, year) {
    const { all, p, label } = periodOf(year);
    kicker(ctx, all ? `All time · ${span(p)}` : `Rewrapped · ${label}`, 150);
    title(ctx, [{ s: all ? "All-time top" : `Top of ${label}` }], 238, 100, 0);
    const section = async (head, items, round, y0) => {
      const h = 448;
      tile(ctx, PAD, y0, W - 2 * PAD, h);
      font(ctx, 700, 22); spacing(ctx, 4); ctx.fillStyle = C.text3;
      text(ctx, head.toUpperCase(), PAD + 36, y0 + 48);
      spacing(ctx, 0);
      if (!items.length) { font(ctx, 400, 28); ctx.fillStyle = C.text3; text(ctx, "Nothing for this period.", PAD + 36, y0 + 110); return; }
      for (const [i, it] of items.slice(0, 5).entries()) {
        const ry = y0 + 70 + i * 74, s = 62;
        font(ctx, 700, 34, DISPLAY); ctx.fillStyle = i === 0 ? C.accent : C.text3;
        text(ctx, String(i + 1), PAD + 62, ry + 43, 40, "right");
        await cover(ctx, it.key, it.name, PAD + 84, ry, s, round, 10);
        const tx = PAD + 84 + s + 22, rw = 190, mw = W - PAD - 36 - rw - tx;
        font(ctx, 600, 31); ctx.fillStyle = C.text;
        text(ctx, it.name, tx, ry + (round ? 42 : 28), mw);
        if (!round) { font(ctx, 400, 23); ctx.fillStyle = C.text2; text(ctx, it.artist || "", tx, ry + 58, mw); }
        font(ctx, 400, 23); ctx.fillStyle = C.text3;
        const uw = text(ctx, round ? " min" : " plays", W - PAD - 36, ry + 42, 120, "right");
        font(ctx, 700, 27); ctx.fillStyle = C.text;
        text(ctx, fmt(round ? it.minutes : it.plays), W - PAD - 36 - uw, ry + 42, rw - uw, "right");
      }
    };
    await section("Top songs", p.top_tracks || [], false, 276);
    await section("Top artists", p.top_artists || [], true, 276 + 448 + 20);
    footer(ctx, "Ranked by plays and minutes together");
  }

  function auditYear(year) {
    if (year !== "all" && R.data.per_year[year]?.wrapped_audit?.top_tracks) return String(year);
    if (year !== "all") return null;
    const ys = (R.data.meta.years || []).map(String).filter((y) => R.data.per_year[y]?.wrapped_audit?.top_tracks);
    return ys.length ? ys[ys.length - 1] : null;
  }

  async function wrapped(ctx, year) {
    const y = auditYear(year);
    const p = R.data.per_year[y], a = p.wrapped_audit;
    kicker(ctx, `Rewrapped · ${y}`, 150);
    title(ctx, [{ s: "Wrapped vs." }, { s: "Rewrapped.", grad: true }], 262, 104, 104);
    font(ctx, 400, 29); ctx.fillStyle = C.text2;
    const cut = a.cutoff ? fmtDate(a.cutoff, { month: "long", day: "numeric" }) : null;
    text(ctx, `Same history, two rulebooks.${cut ? ` Wrapped stops around ${cut}.` : ""}`, PAD, 424, W - 2 * PAD);

    // minutes each one saw
    let ty = 466;
    tile(ctx, PAD, ty, W - 2 * PAD, 262);
    const total = a.minutes_total || 0, counted = a.minutes_counted || 0, lost = Math.max(0, total - counted);
    const bars = [["Rewrapped", total, C.hi], ["Wrapped", counted, "rgba(255,255,255,0.38)"]];
    const bx = PAD + 36, bw = W - 2 * PAD - 72;
    bars.forEach(([lab, v, col], i) => {
      const by = ty + 40 + i * 92;
      font(ctx, 600, 27); ctx.fillStyle = i ? C.text2 : C.text;
      text(ctx, lab, bx, by + 26);
      font(ctx, 700, 27); ctx.fillStyle = C.text;
      text(ctx, `${fmt(v)} min`, bx + bw, by + 26, 360, "right");
      rr(ctx, bx, by + 42, bw, 16, 8); ctx.fillStyle = "rgba(255,255,255,0.08)"; ctx.fill();
      const w = Math.max(16, total ? (bw * v) / total : 0);
      rr(ctx, bx, by + 42, w, 16, 8); ctx.fillStyle = col; ctx.fill();
    });
    font(ctx, 400, 25); ctx.fillStyle = C.text3;
    text(ctx, `Wrapped missed ${fmt(lost)} minutes (${fmtPct((100 * lost) / Math.max(1, total))}) of my music.`, bx, ty + 236, bw);

    // top 5 songs, side by side
    ty = 750;
    const th = 450;
    tile(ctx, PAD, ty, W - 2 * PAD, th);
    const ours = p.top_tracks || [], theirs = a.top_tracks || [];
    const inTheirs = new Set(theirs.slice(0, 10).map((t) => t.key));
    const colW = (W - 2 * PAD - 72 - 30) / 2;
    const col = async (head, list, x, mine) => {
      font(ctx, 700, 21); spacing(ctx, 3.5); ctx.fillStyle = mine ? C.hi : C.text3;
      text(ctx, head.toUpperCase(), x, ty + 52, colW);
      spacing(ctx, 0);
      for (const [i, t] of list.slice(0, 5).entries()) {
        const ry = ty + 78 + i * 72, s = 56;
        font(ctx, 700, 24); ctx.fillStyle = C.text3;
        text(ctx, String(i + 1), x + 18, ry + 37, 30, "right");
        await cover(ctx, t.key, t.name, x + 32, ry, s, false, 9);
        const tx = x + 32 + s + 16, mw = colW - (tx - x);
        font(ctx, 600, 25); ctx.fillStyle = C.text;
        text(ctx, t.name, tx, ry + 24, mw);
        const fresh = mine && !inTheirs.has(t.key);
        font(ctx, fresh ? 600 : 400, 20); ctx.fillStyle = fresh ? C.blue : C.text2;
        text(ctx, fresh ? "not in Wrapped's top 10" : t.artist || "", tx, ry + 52, mw);
      }
    };
    await col("Wrapped would show", theirs, PAD + 36, false);
    await col("Rewrapped", ours, PAD + 36 + colW + 30, true);
    footer(ctx, "Not affiliated with Spotify. Wrapped is Spotify's.");
  }

  const KINDS = { hero, top, wrapped };

  /* ---------- public ---------- */

  async function render(kind, year = R.year) {
    year = String(year ?? R.year);
    if (!R.data || !KINDS[kind]) throw new Error("unknown card");
    if (year !== "all" && !R.data.per_year[year]) throw new Error("unknown year");
    if (kind === "wrapped" && !auditYear(year)) throw new Error("no_audit");
    await fontsReady();
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    ctx.textBaseline = "alphabetic";
    background(ctx);
    await KINDS[kind](ctx, year);
    return cv;
  }

  function toast(msg) {
    let t = document.querySelector(".sh-toast");
    if (!t) { t = document.createElement("div"); t.className = "sh-toast"; t.setAttribute("role", "status"); document.body.append(t); }
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove("show"), 2800);
  }

  async function card(kind, year = R.year) {
    if (busy) return null;
    busy = true;
    const btns = [...document.querySelectorAll(`[data-share="${kind}"]`)];
    btns.forEach((b) => b.setAttribute("aria-busy", "true"));
    try {
      const cv = await render(kind, year);
      const y = String(year ?? R.year);
      const name = `rewrapped-${y === "all" ? "all-time" : kind === "wrapped" ? auditYear(y) : y}-${kind}.png`;
      const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
      if (!blob) throw new Error("no image");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name; a.hidden = true;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`Saved ${name}`);
      return cv;
    } catch (e) {
      toast(e.message === "no_audit" ? "Pick a single year to compare with Wrapped." : "Couldn't make the image.");
      return null;
    } finally {
      busy = false;
      btns.forEach((b) => b.removeAttribute("aria-busy"));
    }
  }

  return { card, render, W, H };
})();
window.Share = Share;
