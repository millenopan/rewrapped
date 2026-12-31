/* Rewrapped — one artist across every year: a side panel on wide screens,
 * a bottom sheet on phones. Opened with ArtistPage.open("ar:…") from any
 * artist name marked data-artist. Reads lifetime.artist_pages; for an
 * artist without a page it pieces together what the yearly top lists know. */
const ArtistPage = (() => {
  let root = null, sheet = null, lastFocus = null, curKey = null, closing = 0;
  let inerted = [];
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  const pickIn = (lists, key) => lists.map((l) => (l || []).find((a) => a.key === key)).find(Boolean) || null;

  /* everything we know about one artist, from the page or the year lists */
  function gather(key) {
    const life = R.data.lifetime || {};
    const pg = life.artist_pages?.[key] || null;
    const years = (R.data.meta.years || []).map(String);
    const ranks = [], byYear = {};
    let first = null, last = null, any = null;
    for (const y of years) {
      const p = R.data.per_year?.[y];
      if (!p) continue;
      const i = (p.top_artists || []).findIndex((a) => a.key === key);
      if (i >= 0) ranks.push({ year: y, rank: i + 1, of: p.top_artists.length });
      const e = pickIn([p.top_artists, p.top_artists_minutes, p.top_artists_plays], key);
      if (!e) continue;
      byYear[y] = e; any = any || e; last = y;
      if (e.first_played && (!first || e.first_played < first)) first = e.first_played;
    }
    const le = pickIn([life.top_artists, life.top_artists_minutes, life.top_artists_plays], key);
    // not in any artist list: an artist known only from a song
    const only = !pg && !le && !any ? tracksFor(null, key) : null;
    if (only && !only.length) return null;
    const name = pg?.name || le?.name || any?.name || only?.[0]?.artist || "Unknown artist";
    const sum = (f) => (only || Object.values(byYear)).reduce((n, e) => n + (+e[f] || 0), 0);
    const yearsMin = pg?.years || Object.fromEntries(Object.entries(byYear).map(([y, e]) => [y, e.minutes || 0]));
    let peakYear = null;
    for (const [y, m] of Object.entries(yearsMin)) if (!peakYear || m > yearsMin[peakYear]) peakYear = y;
    return {
      key, name, full: !!pg,
      minutes: pg?.minutes ?? le?.minutes ?? sum("minutes"),
      plays: pg?.plays ?? le?.plays ?? sum("plays"),
      first: pg?.first_played || le?.first_played || first,
      last: pg?.last_played || null,
      lastYear: last,
      months: pg?.months && Object.keys(pg.months).length ? pg.months : null,
      peakMonth: pg?.peak_month || null,
      peakYear,
      yearsMin, ranks,
      tracks: pg?.top_tracks?.length ? pg.top_tracks.slice(0, 5) : only || tracksFor(name, key),
    };
  }

  // the artist's most played songs in any list we have (most plays wins)
  function tracksFor(name, key) {
    const life = R.data.lifetime || {};
    const lists = [life, ...Object.values(R.data.per_year || {})].filter(Boolean);
    const keyOf = typeof arKey === "function" ? arKey : null;
    const best = new Map();
    for (const p of lists) for (const l of [p.top_tracks, p.top_tracks_plays, p.top_tracks_minutes]) {
      for (const t of l || []) {
        if (t.artist !== name && !(key && keyOf && keyOf(t.artist, t.key) === key)) continue;
        const had = best.get(t.key);
        if (!had || (t.plays || 0) > (had.plays || 0)) best.set(t.key, t);
      }
    }
    return [...best.values()].sort((a, b) => (b.plays || 0) - (a.plays || 0)).slice(0, 5);
  }

  const monthLabel = (ym, year = "numeric") => fmtDate(`${ym}-01`, { month: "short", year });

  function chart(el, a) {
    if (a.months) {
      const keys = Object.keys(a.months).sort();
      const start = (a.first || keys[0]).slice(0, 7), end = (a.last || keys[keys.length - 1]).slice(0, 7);
      const lo = start < keys[0] ? start : keys[0], hi = end > keys[keys.length - 1] ? end : keys[keys.length - 1];
      const span = [];
      let [y, m] = lo.split("-").map(Number);
      const [hy, hm] = hi.split("-").map(Number);
      while (y < hy || (y === hy && m <= hm)) { span.push(`${y}-${String(m).padStart(2, "0")}`); if (++m > 12) { m = 1; y++; } }
      const vals = span.map((k) => +a.months[k] || 0);
      const n = span.length, w = el.clientWidth || 480;
      let labels;
      if (n <= 14) labels = span.map((k, i) => (n > 8 && i % 2 ? "" : MONU[+k.slice(5) - 1]));
      else {
        const nYears = Math.ceil(n / 12), step = w / nYears < 52 ? 2 : 1;  // keep year labels from touching
        labels = span.map((k) => (k.endsWith("-01") && +k.slice(0, 4) % step === 0 ? `JAN ’${k.slice(2, 4)}` : ""));
        if (!labels.some(Boolean)) labels[0] = monthLabel(span[0]);
      }
      const peak = a.peakMonth ? span.indexOf(a.peakMonth) : vals.indexOf(Math.max(...vals));
      barChart(el, {
        values: vals, labels, highlight: peak, height: 180, aria: `Minutes per month listening to ${a.name}`,
        tips: span.map((k, i) => `<b>${monthLabel(k)}</b><br>${fmt(vals[i])} min`),
      });
      return "Minutes by month";
    }
    const ys = (R.data.meta.years || []).map(String);
    const vals = ys.map((y) => +a.yearsMin[y] || 0);
    if (!vals.some((v) => v > 0)) return null;
    barChart(el, {
      values: vals, labels: ys, highlight: ys.indexOf(a.peakYear), height: 180, aria: `Minutes per year listening to ${a.name}`,
      tips: ys.map((y, i) => `<b>${y}</b><br>${vals[i] ? fmt(vals[i]) + " min" : "not in your top lists"}`),
    });
    return "Minutes by year";
  }

  function html(a) {
    const d = (iso) => fmtDate(iso, { month: "short", day: "numeric", year: "numeric" });
    const when = [a.first && `First played ${d(a.first)}`, a.last ? `last played ${d(a.last)}` : a.lastYear && `in your top lists until ${a.lastYear}`]
      .filter(Boolean).join(" · ");
    const peakMin = a.peakMonth && a.months ? a.months[a.peakMonth] : a.yearsMin[a.peakYear];
    const peak = a.peakMonth ? [monthLabel(a.peakMonth), "peak month"] : a.peakYear ? [a.peakYear, "peak year"] : null;
    const stat = (v, l, s = "") => `<div class="stat"><b>${v}</b><span>${l}</span>${s ? `<small>${s}</small>` : ""}</div>`;
    const ranks = a.ranks.length
      ? `<ul class="ap-years">${a.ranks.map((r) => `<li class="${r.rank === 1 ? "top" : ""}"><b>#${r.rank}</b><span>${esc(r.year)}</span></li>`).join("")}</ul>`
      : `<p class="empty">Never in a year's top ${fmt((R.data.per_year?.[R.data.meta.years.at(-1)]?.top_artists || []).length || 50)}.</p>`;
    const tracks = a.tracks.length ? `<div class="rows">${a.tracks.map((t, i) => `
      <div class="row">${artHTML(t.key, t.name, "art sm")}
        <span class="names"><span class="n"><i class="ap-rank">${i + 1}</i>${esc(t.name)}</span><span class="s">${esc(t.album || "")}</span></span>
        <span class="r">${fmt(t.plays)} plays${t.minutes != null ? `<small>${fmt(t.minutes)} min</small>` : ""}</span></div>`).join("")}</div>`
      : `<p class="empty">No songs to show.</p>`;
    return `
      <div class="ap-backdrop" data-close></div>
      <section class="ap-sheet" role="dialog" aria-modal="true" aria-labelledby="ap-title" tabindex="-1">
        <div class="ap-grab" aria-hidden="true"></div>
        <button class="ap-close" type="button" data-close aria-label="Close" title="Close (Esc)">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
        </button>
        <header class="ap-head">
          ${artHTML(a.key, a.name, "ap-art", true)}
          <div class="ap-id"><p class="kicker">Artist</p><h2 id="ap-title">${esc(a.name)}</h2>${when ? `<p class="ap-when">${esc(when)}</p>` : ""}</div>
        </header>
        <div class="ap-stats">
          ${stat(fmt(a.minutes), "minutes", `${fmt(a.minutes / 60, 1)} hours`)}
          ${stat(fmt(a.plays), "plays")}
          ${peak ? stat(esc(peak[0]), peak[1], peakMin ? `${fmt(peakMin)} min` : "") : ""}
        </div>
        <div class="ap-card"><h3 class="ap-chart-h">Minutes by month</h3><div class="ap-chart"></div></div>
        <div class="ap-card"><h3>In your top artists</h3>${ranks}</div>
        <div class="ap-card"><h3>Top songs</h3>${tracks}</div>
        ${a.full ? "" : `<p class="note ap-note">Totals come from your yearly top lists.</p>`}
      </section>`;
  }

  const focusables = () => [...sheet.querySelectorAll('button, [href], input, select, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.offsetParent !== null);

  function onKey(e) {
    if (!root) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== "Tab") return;
    const f = focusables();
    if (!f.length) { e.preventDefault(); return; }
    const a = document.activeElement;
    if (e.shiftKey && (a === f[0] || a === sheet || !sheet.contains(a))) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && (a === f[f.length - 1] || !sheet.contains(a))) { e.preventDefault(); f[0].focus(); }
  }

  function open(key) {
    if (!key || !R.data) return;
    if (root && key === curKey && !closing) return;
    const a = gather(key);
    if (!a) return;
    if (closing) { clearTimeout(closing); closing = 0; root?.remove(); root = null; }
    if (typeof Preview !== "undefined") Preview.pin(key);  // their song keeps playing while the page is open
    if (typeof tip !== "undefined") tip.hide();
    const fresh = !root;
    if (fresh) {
      lastFocus = document.activeElement;
      root = document.createElement("div");
      root.className = "ap";
      document.body.append(root);
      const sw = innerWidth - document.documentElement.clientWidth;
      document.documentElement.classList.add("ap-lock");
      if (sw > 0) document.body.style.paddingRight = `${sw}px`;
      inerted = [...document.body.children].filter((el) => el !== root && !el.inert && el.tagName !== "SCRIPT");
      inerted.forEach((el) => (el.inert = true));
      document.addEventListener("keydown", onKey, true);
      root.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) close(); });
    }
    curKey = key;
    root.innerHTML = html(a);
    sheet = root.querySelector(".ap-sheet");
    sheet.scrollTop = 0;
    const box = root.querySelector(".ap-chart");
    if (fresh && !reduced()) requestAnimationFrame(() => root && root.classList.add("open"));
    else root.classList.add("open");
    const head = chart(box, a);
    if (head) root.querySelector(".ap-chart-h").textContent = head; else box.closest(".ap-card").hidden = true;
    root.querySelector(".ap-close").focus({ preventScroll: true });
  }

  function close() {
    if (!root || closing) return;
    const el = root;
    if (typeof Preview !== "undefined") { if (Preview.target && el.contains(Preview.target)) Preview.leave(); Preview.unpin(0.6); }
    if (typeof tip !== "undefined") tip.hide();
    document.removeEventListener("keydown", onKey, true);
    inerted.forEach((x) => (x.inert = false));
    inerted = [];
    document.documentElement.classList.remove("ap-lock");
    document.body.style.paddingRight = "";
    el.classList.remove("open");
    const done = () => { clearTimeout(closing); closing = 0; el.remove(); if (root === el) { root = null; sheet = null; curKey = null; } };
    closing = setTimeout(done, reduced() ? 0 : 280);
    const f = lastFocus;
    lastFocus = null;
    if (f && document.contains(f)) f.focus({ preventScroll: true });
  }

  /* artist names anywhere on the page: data-artist="ar:…" (click or Enter).
   * Opening is idempotent, so this is safe next to the dashboard's own handler. */
  document.addEventListener("click", (e) => {
    const t = e.target.closest?.("[data-artist]");
    if (t && !t.closest(".ap") && !e.defaultPrevented) open(t.dataset.artist);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const t = e.target.closest?.("[data-artist]");
    if (!t || t.closest(".ap") || /^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    e.preventDefault();
    open(t.dataset.artist);
  });

  return { open, close, get key() { return root ? curKey : null; } };
})();
window.ArtistPage = ArtistPage;
