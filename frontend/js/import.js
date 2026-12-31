/* Rewrapped — first-run import, rebuild and progress (window.Importer) */
(() => {
  const BUSY = ["importing", "building", "artwork"];
  const STAGES = ["Uploading", "Unpacking", "Crunching the numbers", "Covers and previews"];
  const STAGE_OF = { importing: 1, building: 2, artwork: 3 };
  const PRIVACY_URL = "https://www.spotify.com/account/privacy/";
  const num = (n) => Number(n).toLocaleString();

  let root = null, view = "start", pollTimer = null, misses = 0, lastFocus = null, startedWith = "";
  let pill = null, pillTimer = null;

  async function getStatus() {
    const r = await fetch("/api/status", { cache: "no-store" });
    if (!r.ok) throw new Error("status " + r.status);
    return r.json();
  }

  /* ---------- the full-page overlay ---------- */

  function build() {
    root = document.createElement("div");
    root.className = "imp";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-labelledby", "imp-title");
    root.innerHTML = `
      <div class="imp-bg" aria-hidden="true"><i></i><i></i><i></i></div>
      <button class="imp-x" type="button" aria-label="Close" title="Close (Esc)">
        <svg viewBox="0 0 24 24" width="18" height="18"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
      </button>
      <div class="imp-in">
        <div class="imp-brand">Re<span>wrapped</span></div>

        <section class="imp-view" data-view="start">
          <p class="kicker">Get started</p>
          <h1 class="imp-title" id="imp-title">Your Spotify years, <span class="grad">rewrapped.</span></h1>
          <p class="imp-sub">Every song since you joined, as a dashboard and a story you tap through.
            It all runs on this computer.</p>
          <div class="imp-grid">
            <div class="imp-card imp-steps">
              <h2>Get your data from Spotify</h2>
              <ol>
                <li>Open <a href="${PRIVACY_URL}" target="_blank" rel="noopener noreferrer">Spotify's Privacy page</a> and sign in.</li>
                <li>Under <b>Download your data</b>, tick <b>Extended streaming history</b> and press <b>Request data</b>.</li>
                <li>Confirm with the link in the email Spotify sends you.</li>
                <li>Wait for the “your data is ready” email. Often a few days, at most about 30.</li>
                <li>Download <b>my_spotify_data.zip</b> and drop it here.</li>
              </ol>
            </div>
            <label class="imp-drop" tabindex="0">
              <input type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden>
              <span class="imp-drop-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="30" height="30"><path d="M12 15V4m0 0l-4.5 4.5M12 4l4.5 4.5M5 14v3.5A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5V14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </span>
              <b>Drop my_spotify_data.zip here</b>
              <span class="imp-drop-or">or <u>choose the file</u></span>
              <small>No need to unzip it. The file never leaves this computer.</small>
            </label>
          </div>
        </section>

        <section class="imp-view" data-view="work" aria-live="polite">
          <p class="kicker">Hang tight</p>
          <h1 class="imp-title imp-work-title">Unwrapping your history</h1>
          <ol class="imp-stages"></ol>
          <div class="imp-bar"><i></i></div>
          <p class="imp-detail"></p>
          <p class="imp-hint">Keep this tab and the Rewrapped window open. The first cover lookup can take a while.</p>
          <button class="play imp-early" type="button" hidden>Open my dashboard now</button>
        </section>

        <section class="imp-view" data-view="done">
          <div class="imp-check" aria-hidden="true"><svg viewBox="0 0 24 24" width="38" height="38"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
          <h1 class="imp-title">All <span class="grad">set.</span></h1>
          <p class="imp-sub imp-done-note">Opening your dashboard…</p>
        </section>

        <section class="imp-view" data-view="error" role="alert">
          <p class="kicker imp-kicker-warn">Hmm</p>
          <h1 class="imp-title">That didn't work.</h1>
          <p class="imp-sub imp-err"></p>
          <div class="imp-actions">
            <button class="play imp-retry" type="button">Try again</button>
            <button class="imp-ghost imp-dismiss" type="button">Close</button>
          </div>
        </section>
      </div>`;
    document.body.appendChild(root);

    const input = root.querySelector("input[type=file]");
    const drop = root.querySelector(".imp-drop");
    input.addEventListener("change", () => { if (input.files[0]) upload(input.files[0]); input.value = ""; });
    drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } });
    let depth = 0;
    root.addEventListener("dragenter", (e) => { e.preventDefault(); if (view === "start") { depth++; drop.classList.add("over"); } });
    root.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; drop.classList.remove("over"); } });
    root.addEventListener("dragover", (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = view === "start" ? "copy" : "none"; });
    root.addEventListener("drop", (e) => {
      e.preventDefault(); depth = 0; drop.classList.remove("over");
      if (view !== "start") return;
      const files = [...(e.dataTransfer?.files || [])];
      const zip = files.find((f) => /\.zip$/i.test(f.name));
      if (zip) upload(zip);
      else if (files.length) fail(files.some((f) => /\.json$/i.test(f.name))
        ? "Drop the zip itself, not the files inside it: my_spotify_data.zip, just as Spotify sent it."
        : "That isn't a zip. Drop the my_spotify_data.zip file from Spotify's email.");
    });
    root.querySelector(".imp-x").addEventListener("click", hide);
    root.querySelector(".imp-dismiss").addEventListener("click", hide);
    root.querySelector(".imp-retry").addEventListener("click", () => {
      if (startedWith === "rebuild") rebuildNow(); else setView("start");
    });
    root.querySelector(".imp-early").addEventListener("click", () => location.reload());
    root.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && closable()) { e.stopPropagation(); hide(); }
      if (e.key === "Tab") trapFocus(e);
    });
    root.querySelector(".imp-stages").innerHTML = STAGES.map((s) => `<li><span class="imp-dot"></span>${s}</li>`).join("");
  }

  function closable() { return view === "start" || view === "error"; }

  function trapFocus(e) {
    const f = [...root.querySelectorAll("a[href], button, [tabindex='0']")].filter((el) => !el.closest("[hidden]") && el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function open() {
    if (!root) build();
    if (!root.classList.contains("on")) {
      lastFocus = document.activeElement;
      root.classList.add("on");
      document.documentElement.classList.add("imp-lock");
    }
    hidePill();
  }

  function hide() {
    stopPolling();
    if (!root) return;
    root.classList.remove("on");
    document.documentElement.classList.remove("imp-lock");
    lastFocus?.focus?.();
  }

  function setView(v) {
    view = v;
    root.querySelectorAll(".imp-view").forEach((s) => (s.hidden = s.dataset.view !== v));
    root.querySelector(".imp-x").hidden = !closable();
    const target = { start: ".imp-drop", error: ".imp-retry" }[v];
    if (target) requestAnimationFrame(() => root.querySelector(target)?.focus({ preventScroll: true }));
  }

  function fail(msg) {
    stopPolling();
    root.querySelector(".imp-err").textContent = msg || "Something went wrong. Please try again.";
    root.querySelector(".imp-retry").textContent = startedWith === "rebuild" ? "Try again" : "Choose the file again";
    setView("error");
  }

  /* ---------- progress ---------- */

  function stage(i, fraction, detail, title) {
    setView("work");
    root.querySelectorAll(".imp-stages li").forEach((li, j) => {
      li.className = j < i ? "done" : j === i ? "now" : "";
    });
    // a rebuild has nothing to upload or unpack
    root.querySelectorAll(".imp-stages li").forEach((li, j) => (li.hidden = startedWith === "rebuild" && j < 2));
    const bar = root.querySelector(".imp-bar");
    bar.classList.toggle("indet", fraction == null);
    bar.firstElementChild.style.width = fraction == null ? "" : `${Math.max(2, Math.min(100, fraction * 100)).toFixed(1)}%`;
    root.querySelector(".imp-detail").textContent = detail || "";
    root.querySelector(".imp-work-title").textContent = title ||
      (startedWith === "rebuild" ? "Rebuilding your stats" : "Unwrapping your history");
    root.querySelector(".imp-early").hidden = i !== 3;
  }

  function showStatus(s) {
    const p = s.progress || {};
    if (s.state === "importing") stage(1, null, "Pulling your listening history out of the zip…");
    else if (s.state === "building") stage(2, null, "Counting every play, skip and late night. Usually under a minute.");
    else if (s.state === "artwork") {
      const known = p.total > 0;
      const phase = p.label && p.label !== "Done" ? p.label : "Covers and previews";
      stage(3, known ? p.done / p.total : null,
        known ? `${phase} · ${num(p.done)} of ${num(p.total)}` : "Finding covers and 30-second previews…",
        "Your stats are ready. Adding the covers…");
    }
  }

  function stopPolling() { clearTimeout(pollTimer); pollTimer = null; }

  function poll() {
    stopPolling();
    misses = 0;
    const tick = async () => {
      let s;
      try { s = await getStatus(); misses = 0; }
      catch (e) {
        if (++misses >= 6) return fail("Lost touch with Rewrapped. Is its window still open? Start it again, then reload this page.");
        pollTimer = setTimeout(tick, 1500);
        return;
      }
      if (BUSY.includes(s.state)) { showStatus(s); pollTimer = setTimeout(tick, 800); return; }
      if (s.state === "error") return fail(s.message);
      if (s.state === "ready") return finish(s.message);
      fail(s.message || "No listening history found in that export.");
    };
    tick();
  }

  function finish(note) {
    stopPolling();
    stage(3, 1, "", "Your stats are ready.");
    setView("done");
    root.querySelector(".imp-done-note").textContent = note || "Opening your dashboard…";
    setTimeout(() => location.reload(), note ? 3200 : 900);
  }

  /* ---------- actions ---------- */

  function upload(file) {
    if (!/\.zip$/i.test(file.name)) return fail("That isn't a zip. Drop the my_spotify_data.zip file from Spotify's email.");
    startedWith = "import";
    stage(0, 0, `Sending ${file.name} to Rewrapped on this computer…`);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/import");
    xhr.setRequestHeader("X-Rewrapped", "1");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) stage(0, e.loaded / e.total, `Reading ${file.name} · ${Math.round((e.loaded / e.total) * 100)}%`);
    };
    xhr.onload = () => {
      let j = {};
      try { j = JSON.parse(xhr.responseText); } catch (e) { /* not JSON */ }
      if (xhr.status === 202) { stage(1, null, "Pulling your listening history out of the zip…"); poll(); }
      else if (xhr.status === 409) poll();        // something is already running: follow it
      else fail(j.message || "The upload didn't go through. Please try again.");
    };
    xhr.onerror = () => fail("Couldn't reach Rewrapped. Is its window still open?");
    const fd = new FormData();
    fd.append("file", file, file.name);
    xhr.send(fd);
  }

  async function rebuildNow() {
    startedWith = "rebuild";
    open();
    stage(2, null, "Starting…");
    try {
      const r = await fetch("/api/rebuild", { method: "POST", headers: { "X-Rewrapped": "1" } });
      const j = await r.json().catch(() => ({}));
      if (r.status === 202 || r.status === 409) return poll();
      if (j.error === "no_export") { startedWith = "import"; setView("start"); return; }
      fail(j.message || j.detail || "Couldn't start the rebuild.");
    } catch (e) {
      fail("Couldn't reach Rewrapped. Is its window still open?");
    }
  }

  /* ---------- rebuild confirmation ---------- */

  function confirmRebuild() {
    return new Promise((resolve) => {
      const back = document.createElement("div");
      back.className = "imp-modal";
      back.innerHTML = `
        <div class="imp-dialog" role="alertdialog" aria-modal="true" aria-labelledby="imp-dlg-t" aria-describedby="imp-dlg-d">
          <h2 id="imp-dlg-t">Rebuild your stats?</h2>
          <p id="imp-dlg-d">Rewrapped reads your export again and checks for new covers. It takes about a minute.</p>
          <p class="imp-dlg-alt">Got a newer export from Spotify? <button class="link" type="button" data-a="import">Import it instead</button></p>
          <div class="imp-actions">
            <button class="imp-ghost" type="button" data-a="cancel">Cancel</button>
            <button class="play" type="button" data-a="rebuild">Rebuild</button>
          </div>
        </div>`;
      const prev = document.activeElement;
      const done = (a) => { back.remove(); document.removeEventListener("keydown", onKey, true); prev?.focus?.(); resolve(a); };
      const onKey = (e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done("cancel"); }
        if (e.key === "Tab") {
          const b = [...back.querySelectorAll("button")], i = b.indexOf(document.activeElement);
          e.preventDefault();
          b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus();
        }
      };
      back.addEventListener("click", (e) => {
        const a = e.target.closest("button")?.dataset.a;
        if (a) done(a); else if (e.target === back) done("cancel");
      });
      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(back);
      back.querySelector("[data-a=rebuild]").focus();
    });
  }

  /* ---------- background pill (a job is running while you browse) ---------- */

  function hidePill() { clearTimeout(pillTimer); pill?.remove(); pill = null; }

  function showPill(text, { spin = false, action = null, onAction = null, pct = null } = {}) {
    if (!pill) {
      pill = document.createElement("div");
      pill.className = "imp-pill";
      pill.setAttribute("role", "status");
      document.body.appendChild(pill);
    }
    pill.innerHTML = `${spin ? '<span class="imp-spin" aria-hidden="true"></span>' : ""}<span class="imp-pill-t"></span>${action ? '<button type="button" class="imp-pill-b"></button>' : ""}<button type="button" class="imp-pill-x" aria-label="Dismiss">×</button>`;
    pill.querySelector(".imp-pill-t").textContent = text + (pct != null ? ` · ${pct}%` : "");
    if (action) { const b = pill.querySelector(".imp-pill-b"); b.textContent = action; b.onclick = onAction; }
    pill.querySelector(".imp-pill-x").onclick = hidePill;
  }

  function watchInBackground(first) {
    let sawBuild = false;
    const tick = async (s) => {
      if (root?.classList.contains("on")) return hidePill();
      try { s = s || (await getStatus()); } catch (e) { return; }
      if (BUSY.includes(s.state)) {
        sawBuild = sawBuild || s.state !== "artwork";
        const p = s.progress || {};
        const pct = s.state === "artwork" && p.total > 0 ? Math.round((p.done / p.total) * 100) : null;
        showPill(s.state === "artwork" ? "Adding covers and previews" : "Updating your stats", { spin: true, pct });
        pillTimer = setTimeout(() => tick(), 2000);
      } else if (s.state === "ready") {
        showPill(sawBuild ? "Your stats were updated" : "New covers are in", { action: "Refresh", onAction: () => location.reload() });
      } else if (s.state === "error" && s.message) {
        showPill(s.message);
      } else hidePill();
    };
    tick(first);
  }

  async function autoCheck() {
    if (root?.classList.contains("on")) return;
    try {
      const s = await getStatus();
      if (BUSY.includes(s.state) && !root?.classList.contains("on")) watchInBackground(s);
    } catch (e) { /* server not answering: the page shows its own error */ }
  }

  /* ---------- public ---------- */

  window.Importer = {
    async show() {
      open();
      startedWith = "import";
      setView("start");
      try {
        const s = await getStatus();
        if (BUSY.includes(s.state)) { startedWith = s.state === "importing" ? "import" : "rebuild"; showStatus(s); poll(); }
        else if (s.state === "error" && s.message) fail(s.message);
        else if (s.state === "ready" && document.body.classList.contains("no-data") && !sessionStorage.getItem("imp-reloaded")) {
          sessionStorage.setItem("imp-reloaded", "1");   // built meanwhile; reload once, never loop
          location.reload();
        }
      } catch (e) { /* stay on the start screen */ }
    },
    async rebuild() {
      const a = await confirmRebuild();
      if (a === "rebuild") rebuildNow();
      else if (a === "import") { startedWith = "import"; open(); setView("start"); }
    },
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(autoCheck, 700));
  else setTimeout(autoCheck, 700);
})();
