/* Rewrapped — artwork review grid. */

const RV = { cat: {}, kind: "all", show: "all", q: "", open: null, focusForm: false };
const RV_MAX = 600;

function rvCard(key, it) {
  const a = R.art[key] || {};
  const has = a.img && !a.hidden;
  const fixed = a.source === "override";
  const sub = it.kind === "artist" ? "Artist" : `${it.artist}${it.kind === "album" ? " · album" : ""}`;
  const form = RV.open === key ? `
    <form data-k="${esc(key)}">
      <input name="link" placeholder="Spotify link" autocomplete="off" aria-label="Spotify link for ${esc(it.name)}">
      <span class="hint">open.spotify.com/${it.kind === "artist" ? "artist" : it.kind === "album" ? "album or track" : "track"}/…</span>
      <span class="err"></span>
      <div class="acts"><button type="submit">Save</button><button type="button" data-act="cancel">Cancel</button></div>
    </form>` : `
    <div class="acts">
      <button type="button" data-act="fix">Fix</button>
      ${fixed ? `<button type="button" data-act="clear">Undo fix</button>` : `<button type="button" data-act="hide">No image</button>`}
    </div>`;
  return `<div class="rv" data-k="${esc(key)}">
    ${artHTML(has ? key : "__none__", it.name, "art", it.kind === "artist")}
    <span class="n" title="${esc(it.name)}">${esc(it.name)}</span>
    <span class="s" title="${esc(sub)}">${esc(sub)}</span>
    <div class="meta">${fixed ? `<span class="badge fix">fixed by you</span>` : ""}${!has ? `<span class="badge miss">${a.hidden ? "hidden" : "missing"}</span>` : ""}${a.preview ? `<span class="badge">preview</span>` : ""}</div>
    ${form}
  </div>`;
}

function rvRender() {
  const q = norm(RV.q);
  const rows = Object.entries(RV.cat).filter(([k, it]) => {
    if (RV.kind !== "all" && it.kind !== RV.kind) return false;
    const a = R.art[k] || {};
    if (RV.show === "missing" && a.img && !a.hidden) return false;
    if (RV.show === "fixed" && a.source !== "override") return false;
    if (q && !norm(`${it.name} ${it.artist || ""}`).includes(q)) return false;
    return true;
  });
  $("#rv-count").textContent = rows.length > RV_MAX ? `${fmt(rows.length)} items · showing the first ${fmt(RV_MAX)}, search to narrow` : `${fmt(rows.length)} items`;
  $("#rv-grid").innerHTML = rows.slice(0, RV_MAX).map(([k, it]) => rvCard(k, it)).join("") ||
    `<p class="empty">Nothing matches.</p>`;
  // focus the link field only right after Fix was pressed, never while typing a search
  if (RV.focusForm) {
    RV.focusForm = false;
    $("#rv-grid form input")?.focus();
  }
}

function norm(s) { return String(s || "").normalize("NFKC").toLowerCase(); }

async function rvSend(key, body) {
  const r = await fetch("/api/override", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || "Couldn't save that.");
  R.art[key] = j;
}

(async function () {
  const [c, a] = await Promise.all([fetch("/api/catalog"), fetch("/api/artwork")]);
  if (!c.ok) {
    $("#rv-count").textContent = "";
    $("#rv-grid").innerHTML = `<p class="empty">No catalog yet. Import your Spotify export from the <a href="/">dashboard</a> first.</p>`;
    return;
  }
  RV.cat = await c.json();
  R.art = await a.json().catch(() => ({}));
  rvRender();
  for (const [id, field] of [["#rv-kind", "kind"], ["#rv-show", "show"]]) {
    $(id).addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      $$("button", $(id)).forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
      RV[field] = b.dataset.v;
      rvRender();
    });
  }
  $("#rv-q").addEventListener("input", (e) => { RV.q = e.target.value; rvRender(); });
  $("#rv-grid").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    const card = b.closest(".rv");
    const key = card.dataset.k;
    const act = b.dataset.act;
    if (act === "fix") { RV.open = key; RV.focusForm = true; rvRender(); return; }
    if (act === "cancel") { RV.open = null; rvRender(); return; }
    try { await rvSend(key, act === "hide" ? { hide: true } : { clear: true }); } catch (err) { alert(err.message); }
    rvRender();
  });
  $("#rv-grid").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, key = f.dataset.k;
    f.querySelector(".err").textContent = "Saving…";
    try {
      await rvSend(key, { link: f.link.value });
      RV.open = null;
      rvRender();
    } catch (err) { f.querySelector(".err").textContent = err.message; }
  });
})();
