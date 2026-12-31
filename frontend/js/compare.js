/* Rewrapped — one year against another: top 10 songs and artists with how
 * far each one moved. Compare.render(el, "2025" | "all") fills the box; the
 * two pickers change it in place. */
const Compare = (() => {
  const years = () => (R.data?.meta?.years || []).map(String).filter((y) => R.data.per_year?.[y]);

  // default pair for the dashboard's year: that year vs the one before;
  // for all time, the latest two full years
  function defaults(year) {
    const ys = years();
    if (ys.length < 2) return null;
    if (year !== "all" && ys.includes(year)) {
      const i = ys.indexOf(year);
      return i > 0 ? [year, ys[i - 1]] : [year, ys[i + 1]];
    }
    const full = ys.filter((y) => !R.data.per_year[y].coverage?.partial);
    const pool = full.length >= 2 ? full : ys;
    return [pool[pool.length - 1], pool[pool.length - 2]];
  }

  function move(rank, was) {
    if (was == null) return `<em class="cmp-mv new" title="Not in the other year's top list">NEW</em>`;
    const d = was - rank;
    if (d > 0) return `<em class="cmp-mv up" aria-label="up ${d}">▲${d}</em>`;
    if (d < 0) return `<em class="cmp-mv down" aria-label="down ${-d}">▼${-d}</em>`;
    return `<em class="cmp-mv same" aria-label="same rank">=</em>`;
  }

  function list(title, kind, a, b, ya, yb) {
    const cur = (a || []).slice(0, 10);
    const prev = new Map((b || []).map((x, i) => [x.key, i + 1]));
    const now = new Map((a || []).map((x, i) => [x.key, i + 1]));
    const round = kind === "artists";
    const sub = (x) => (round ? `${fmt(x.minutes)} min` : x.artist || "");
    const rows = cur.map((x, i) => {
      const was = prev.get(x.key);
      const ar = round ? ` data-artist="${esc(x.key)}" class="names ar-link" tabindex="0" role="button"` : ` class="names"`;
      return `<div class="row cmp-row">
        <span class="cmp-rank">${i + 1}</span>${artHTML(x.key, x.name, "art xs", round)}
        <span${ar}><span class="n">${esc(x.name)}</span><span class="s">${esc(sub(x))}</span></span>
        <span class="cmp-r">${move(i + 1, was)}${was != null && was !== i + 1 ? `<small>#${was} in ${esc(yb)}</small>` : ""}</span></div>`;
    }).join("");
    const out = (b || []).slice(0, 10).filter((x) => !(now.get(x.key) <= 10));
    const chips = out.map((x) => {
      const r = now.get(x.key);
      const ar = round ? ` data-artist="${esc(x.key)}" tabindex="0" role="button"` : "";
      return `<span class="chip cmp-out${round ? " ar-link" : ""}"${ar} title="${esc(x.name)}${r ? `: #${r} in ${ya}` : `: not in ${ya}'s top ${a.length}`}">${artHTML(x.key, x.name, "art xs", round)}<span class="cmp-out-n">${esc(x.name)}</span>${r ? `<small>#${r}</small>` : ""}</span>`;
    }).join("");
    return `<div class="card cmp-card"><h3>${title}</h3>
      ${rows ? `<div class="rows cmp-list">${rows}</div>` : `<p class="empty">Nothing for ${esc(ya)}.</p>`}
      ${out.length ? `<h4 class="cmp-h4">Dropped out of the top 10 <small>was in ${esc(yb)}'s</small></h4><div class="chips cmp-chips">${chips}</div>` : ""}
    </div>`;
  }

  function select(name, val, label) {
    return `<span class="cmp-pick"><select data-cmp="${name}" aria-label="${label}">
      ${years().map((y) => `<option value="${y}"${y === val ? " selected" : ""}>${y}${R.data.per_year[y].coverage?.partial ? "*" : ""}</option>`).join("")}
    </select></span>`;
  }

  function draw(el) {
    const [ya, yb] = el._cmp;
    const A = R.data.per_year[ya], B = R.data.per_year[yb];
    el.innerHTML = `
      <div class="cmp-head">
        <div><h3 class="sub-h">Year against year</h3><p class="lede">Your top 10 in one year, and how far each moved since the other.</p></div>
        <div class="cmp-pickers">
          ${select("a", ya, "Year to show")}
          <span class="cmp-vs">vs</span>
          ${select("b", yb, "Year to compare against")}
          <button type="button" class="cmp-swap" data-cmp-swap aria-label="Swap the two years" title="Swap">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 7h11l-3-3M17 17H6l3 3" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
      </div>
      ${ya === yb ? `<p class="empty cmp-same">Pick two different years.</p>` : `<div class="grid g2 cmp-grid">
        ${list("Top songs", "songs", A.top_tracks, B.top_tracks, ya, yb)}
        ${list("Top artists", "artists", A.top_artists, B.top_artists, ya, yb)}
      </div>`}`;
  }

  function render(el, year) {
    if (!el || !R.data) return;
    const pair = defaults(String(year));
    el.classList.add("cmp");
    if (!pair) { el.innerHTML = ""; el.hidden = true; return; }
    el.hidden = false;
    el._cmp = pair;
    draw(el);
    if (!el._cmpBound) {
      el._cmpBound = true;
      el.addEventListener("change", (e) => {
        const s = e.target.closest("select[data-cmp]");
        if (!s) return;
        el._cmp[s.dataset.cmp === "a" ? 0 : 1] = s.value;
        draw(el);
        el.querySelector(`select[data-cmp="${s.dataset.cmp}"]`)?.focus();
      });
      el.addEventListener("click", (e) => {
        if (!e.target.closest("[data-cmp-swap]")) return;
        el._cmp.reverse();
        draw(el);
        el.querySelector("[data-cmp-swap]")?.focus();
      });
    }
  }

  return { render };
})();
window.Compare = Compare;
