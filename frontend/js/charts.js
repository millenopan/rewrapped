/* Rewrapped — small SVG/HTML charts with hover tooltips. One accent per
   single-series chart; sequential heat uses one hue mixed toward the card. */

const tip = (() => {
  let el;
  return {
    show(html, x, y) {
      if (!el) {
        el = document.createElement("div");
        el.className = "tip";
        el.setAttribute("role", "tooltip");
        document.body.appendChild(el);
      }
      el.innerHTML = html;
      el.style.opacity = "1";
      const r = el.getBoundingClientRect();
      const left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x - r.width / 2));
      const top = y - r.height - 14 < 8 ? y + 18 : y - r.height - 14;
      el.style.transform = `translate(${left}px, ${top}px)`;
    },
    hide() { if (el) el.style.opacity = "0"; },
  };
})();

// hover tips; a redraw swaps the lookup instead of stacking listeners
function bindTips(root, getHTML) {
  root._tipHTML = getHTML;
  if (root._tipBound) return;
  root._tipBound = true;
  root.addEventListener("pointermove", (e) => {
    const t = e.target.closest("[data-i]");
    if (!t || !root.contains(t)) { tip.hide(); return; }
    const html = root._tipHTML(t);
    if (html) tip.show(html, e.clientX, e.clientY); else tip.hide();
  });
  root.addEventListener("pointerleave", () => tip.hide());
}

// a tip's markup as plain words, for screen readers ("<b>MON</b><br>40 min" -> "MON, 40 min")
function tipText(html) {
  const d = document.createElement("div");
  d.innerHTML = String(html || "").replace(/<br\s*\/?>/gi, ", ");
  return d.textContent;
}

// one polite live region, so arrow-key reading is announced
function announce(text) {
  let el = document.getElementById("sr-live");
  if (!el) {
    el = document.createElement("div");
    el.id = "sr-live"; el.className = "sr-only"; el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.textContent = text;
}

/* Keyboard reading for a chart: focus it, then arrows move from item to item
 * (the tip follows and the value is announced). items(): the elements in
 * order; step(key, i, n): the next index for a key, or null. */
function keyNav(box, items, html, step, start = 0) {
  let cur = -1;
  const show = (i) => {
    const els = items();
    if (!els.length) return;
    cur = Math.max(0, Math.min(els.length - 1, i));
    els.forEach((x, j) => x.classList.toggle("kb", j === cur));
    const r = els[cur].getBoundingClientRect(), h = html(els[cur], cur);
    if (h) { tip.show(h, r.left + r.width / 2, r.top); announce(tipText(h)); } else tip.hide();
  };
  box.addEventListener("focus", () => show(cur < 0 ? start : cur));
  box.addEventListener("blur", () => { tip.hide(); items().forEach((x) => x.classList.remove("kb")); });
  box.addEventListener("keydown", (e) => {
    const n = items().length;
    const to = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : step(e.key, cur, n);
    if (to == null) return;
    e.preventDefault();
    show(to);
  });
}

/* a round tick step so the axis reads 0 / 500 / 1,000 / 1,500 */
function niceStep(v, ticks = 3) {
  if (v <= 0) return 1;
  const raw = v / ticks;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

function shortNum(v) {
  if (v >= 1e6) return fmt(v / 1e6, 1) + "M";
  if (v >= 1e4) return fmt(v / 1e3, 0) + "k";
  if (v >= 1e3) return fmt(v / 1e3, 1) + "k";
  return fmt(v);
}

/**
 * Vertical bars. opts: values, labels (axis), tips (array of html),
 * labelEvery (or labelSteps: allowed spacings, the smallest that fits wins;
 * by default labels thin out on their own), highlight (index), muted (Set of
 * indexes), height, unit
 */
function barChart(el, opts) {
  const vals = opts.values.map((v) => +v || 0);
  const n = vals.length;
  // draw at the container's real width so text stays 11px at any size
  const W = Math.max(280, Math.round(el.clientWidth || 640)), H = opts.height || 220, padL = 40, padB = 26, padT = 10, padR = 4;
  const step = niceStep(Math.max(...vals));
  const ticks = Math.max(1, Math.ceil(Math.max(...vals) / step));
  const max = step * ticks;
  const iw = W - padL - padR, ih = H - padT - padB;
  const slot = iw / n, bw = Math.min(56, Math.max(3, slot - Math.max(2, slot * 0.28)));
  const y = (v) => padT + ih - (v / max) * ih;
  // thin the axis labels when they would run together (11px text, about 6.6px a letter)
  const longest = Math.max(0, ...(opts.labels || []).map((l) => String(l ?? "").length));
  const need = Math.max(1, Math.ceil((longest * 6.6 + 8) / slot));
  const every = opts.labelEvery || (opts.labelSteps ? opts.labelSteps.find((s) => s >= need) || opts.labelSteps.at(-1) : need);
  let g = "";
  for (let k = 0; k <= ticks; k++) {
    const v = step * k, yy = y(v);
    g += `<line x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}" class="grid"/>` +
      `<text x="${padL - 8}" y="${yy + 4}" class="axis" text-anchor="end">${shortNum(v)}</text>`;
  }
  let bars = "";
  vals.forEach((v, i) => {
    const x = padL + i * slot + (slot - bw) / 2;
    const h = Math.max(v > 0 ? 2 : 0, padT + ih - y(v));
    const r = Math.min(4, bw / 2, h);
    const top = padT + ih - h;
    const cls = i === opts.highlight ? "bar hi" : opts.muted?.has(i) ? "bar muted" : "bar";
    // rounded data end, square at the baseline
    const d = h <= 0 ? "" : `M${x},${padT + ih} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${padT + ih} Z`;
    bars += `<path d="${d}" class="${cls}"/>`;
    bars += `<rect x="${padL + i * slot}" y="${padT}" width="${slot}" height="${ih}" class="hit" data-i="${i}"/>`;
    if (opts.labels && i % every === 0) {
      bars += `<text x="${x + bw / 2}" y="${H - 8}" class="axis" text-anchor="middle">${esc(opts.labels[i])}</text>`;
    }
  });
  // the same numbers as a list for screen readers; the chart itself reads with arrow keys
  const list = (opts.tips || []).map((t) => `<li>${esc(tipText(t))}</li>`).join("");
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="chart" tabindex="0" role="img" aria-label="${esc(opts.aria || "bar chart")}. Use the arrow keys to read each bar.">${g}<line x1="${padL}" x2="${W - padR}" y1="${padT + ih}" y2="${padT + ih}" class="base"/>${bars}</svg>` +
    (list ? `<ul class="sr-only" aria-label="${esc(opts.aria || "Chart")}, as a list">${list}</ul>` : "");
  bindTips(el, (t) => opts.tips?.[+t.dataset.i]);
  const svg = el.querySelector("svg");
  keyNav(svg, () => [...svg.querySelectorAll(".hit")], (_, i) => opts.tips?.[i],
    (k, i) => (k === "ArrowRight" || k === "ArrowDown" ? i + 1 : k === "ArrowLeft" || k === "ArrowUp" ? i - 1 : null),
    opts.highlight >= 0 ? opts.highlight : 0);
}

/** Horizontal labelled bars (HTML): rows [{label, value, sub, html}] */
function hBars(el, rows, fmtVal) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  el.innerHTML = rows.map((r) => `
    <div class="hbar">
      <div class="hbar-label">${r.html || esc(r.label)}</div>
      <div class="hbar-track"><div class="hbar-fill" style="width:${(100 * r.value / max).toFixed(1)}%"></div></div>
      <div class="hbar-val">${fmtVal(r.value)}${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</div>
    </div>`).join("");
}

/** GitHub-style calendar for one year */
function calendar(el, year, daily) {
  const by = Object.fromEntries(daily || []);
  const vals = Object.values(by);
  const max = Math.max(...vals, 1);
  const jan1 = new Date(year, 0, 1);
  const offset = (jan1.getDay() + 6) % 7;
  const days = Math.round((new Date(year + 1, 0, 1) - jan1) / 864e5);
  let cells = "";
  for (let i = 0; i < offset; i++) cells += `<div class="cal-c empty"></div>`;
  for (let d = 0; d < days; d++) {
    const dt = new Date(year, 0, d + 1);
    const key = `${year}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    const v = by[key] || 0;
    const l = v <= 0 ? 0 : Math.max(0.1, Math.sqrt(v / max));
    cells += `<div class="cal-c" data-i="${key}" style="--l:${(l * 100).toFixed(0)}%"></div>`;
  }
  const months = MONU.map((m, i) => {
    const col = Math.floor((offset + Math.round((new Date(year, i, 1) - jan1) / 864e5)) / 7);
    return `<span style="grid-column:${col + 1}">${m}</span>`;
  }).join("");
  const played = vals.filter((v) => v > 0).length;
  const top = Object.entries(by).reduce((b, x) => (x[1] > (b?.[1] ?? -1) ? x : b), null);
  const label = `Minutes per day in ${year}: music on ${fmt(played)} days` +
    (top ? `, most on ${fmtDate(top[0], { month: "long", day: "numeric" })} (${fmt(top[1])} min)` : "") +
    ". Use the arrow keys to read each day: left and right move a week, up and down a day.";
  el.innerHTML = `<div class="cal-wrap"><div class="cal-months" aria-hidden="true">${months}</div><div class="cal" tabindex="0" role="img" aria-label="${esc(label)}">${cells}</div></div>`;
  const tipFor = (k) => `<b>${fmtDate(k, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</b><br>${by[k] ? fmt(by[k]) + " min" : "nothing played"}`;
  bindTips(el, (t) => tipFor(t.dataset.i));
  const cal = el.querySelector(".cal");
  const last = (daily || []).length ? daily[daily.length - 1][0] : null;
  const cellsIn = () => [...cal.querySelectorAll(".cal-c[data-i]")];
  keyNav(cal, cellsIn, (c) => tipFor(c.dataset.i),
    (k, i) => ({ ArrowDown: i + 1, ArrowUp: i - 1, ArrowRight: i + 7, ArrowLeft: i - 7 })[k] ?? null,
    Math.max(0, cellsIn().findIndex((c) => c.dataset.i === last)));
}
