/* Rewrapped — dashboard. */

const UI = { kind: "tracks", metric: "top", more: false };

/* ---------- hooks for the optional extras (artist pages, year compare,
 * share cards, importer). Each may be missing; the page works without. ---------- */
const hook = {
  artist: () => window.ArtistPage || (typeof ArtistPage !== "undefined" ? ArtistPage : null),
  compare: () => window.Compare || (typeof Compare !== "undefined" ? Compare : null),
  share: () => window.Share || (typeof Share !== "undefined" ? Share : null),
  importer: () => window.Importer || (typeof Importer !== "undefined" ? Importer : null),
};

/* an artist's name; a link to their page when artist pages are available */
function arLink(name, key) {
  if (!name) return "";
  if (!hook.artist()) return esc(name);
  return `<span class="ar-link" data-artist="${esc(key || arKey(name))}" tabindex="0" role="link">${esc(name)}</span>`;
}

const SHARE_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
function shareBtn(kind, label) {
  if (!hook.share()) return "";
  return `<button type="button" class="share-btn" data-share="${kind}" title="${esc(label)}" aria-label="${esc(label)}">${SHARE_ICON}</button>`;
}

/* the top list's bars fill from the left once the list scrolls into view,
 * and again each time it is redrawn while on screen */
const topIO = "IntersectionObserver" in window
  ? new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add("in"); topIO.unobserve(e.target); }
  }), { rootMargin: "0px 0px -15% 0px" })
  : null;
function fillBars() {
  const ol = $("#toplist");
  ol.classList.remove("in");
  if (!topIO) { ol.classList.add("in"); return; }
  topIO.unobserve(ol); topIO.observe(ol);
}

/* ---------- year picker ---------- */

function renderYears() {
  const years = R.data.meta.years.map(String);
  $("#years").innerHTML = [...years.map((y) => {
    const partial = R.data.per_year[y].coverage.partial;
    return `<button data-y="${y}" class="${R.year === y ? "on" : ""}" aria-pressed="${R.year === y}" ${partial ? `title="Partial year in your export" aria-label="${y}, partial year"` : ""}>${y}${partial ? "<i aria-hidden=\"true\">*</i>" : ""}</button>`;
  }), `<button data-y="all" class="${R.year === "all" ? "on" : ""}" aria-pressed="${R.year === "all"}">All time</button>`].join("");
  showYear(false);
}

// on a narrow screen the year strip scrolls: keep the chosen year in view
function showYear(smooth) {
  const nav = $("#years"), on = $("button.on", nav);
  if (!on || nav.scrollWidth <= nav.clientWidth) return;
  const n = nav.getBoundingClientRect(), b = on.getBoundingClientRect();
  const left = nav.scrollLeft + (b.left - n.left) - (nav.clientWidth - b.width) / 2;
  nav.scrollTo({ left: Math.max(0, left), behavior: smooth ? "smooth" : "auto" });
}

function setYear(y) {
  R.year = y;
  renderYears();
  renderPeriod();
}

/* ---------- hero ---------- */

function renderHero() {
  const p = period();
  const all = R.year === "all";
  const cov = p.coverage;
  const coverage = cov.partial
    ? `Your export covers ${fmtDate(cov.start)} to ${fmtDate(cov.end, { month: "long", day: "numeric", year: "numeric" })}, so this is a partial year.`
    : all ? `${fmtDate(cov.start, { month: "long", year: "numeric" })} to ${fmtDate(cov.end, { month: "long", year: "numeric" })}.`
      : "";
  let delta = "";
  const vs = all ? null : p.vs_last_year;
  if (vs && vs.change_pct != null) {
    const c = vs.change_pct, prev = vs.prev_year ?? +R.year - 1;
    const when = vs.same_window && vs.through
      ? `Compared with ${fmtRange(`${prev}-01-01`, vs.through)}: ${fmt(vs.minutes)} minutes`
      : `Compared with all of ${prev}${vs.minutes != null ? `: ${fmt(vs.minutes)} minutes` : ""}`;
    delta = `<span class="delta ${c >= 0 ? "up" : "down"}" title="${esc(when)}"><span aria-hidden="true">${c >= 0 ? "▲" : "▼"}</span><span class="sr-only">${c >= 0 ? "up" : "down"}</span> ${fmtPct(Math.abs(c))} vs ${vs.same_window ? "same days of " : ""}${prev}</span>`;
  }
  const music = p.minutes_by_content?.music || 0;
  const pods = (p.minutes_by_content?.podcast || 0) + (p.minutes_by_content?.video || 0);
  const split = pods / p.minutes > 0.02 ? ` · ${fmtPct(100 * music / p.minutes)} music, ${fmtPct(100 * pods / p.minutes)} podcasts` : "";
  const ta = (p.top_artists || [])[0], tt = (p.top_tracks || [])[0];
  const span = `${fmtDate(cov.start, { month: "short", year: "numeric" })} – ${fmtDate(cov.end, { month: "short", year: "numeric" })}`;
  const stats = [
    [p.minutes, "minutes", `${fmt(p.minutes / 1440, 1)} days of sound`],
    [p.plays, "plays", "streams of 30 seconds or more"],
    [p.unique_tracks, "songs", ""],
    [p.unique_artists, "artists", ""],
    [p.days_listened, "days", "you pressed play"],
  ];
  const pick = (label, item, key, round) => item ? `
    <div class="pick">
      ${artHTML(key, item.name, "pick-art", round)}
      <div><span>${label}</span><b>${round ? arLink(item.name, key) : esc(item.name)}</b>${item.artist ? `<i>${arLink(item.artist, arKey(item.artist, key))}</i>` : ""}</div>
    </div>` : "";
  $("#hero").innerHTML = `
    <div class="splash-bg" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="splash-in">
      <p class="kicker">${all ? `All time · ${span}` : `Rewrapped · ${R.year}`}${cov.partial && !all ? " · partial year" : ""}</p>
      <h1>${all ? "Every year," : `Your ${R.year},`}<br><span class="grad">rewrapped.</span></h1>
      <p class="hero-sub">${fmt(p.minutes)} minutes${split}. ${delta}</p>
      ${coverage && !all ? `<p class="hero-note">${esc(coverage)}</p>` : ""}
      <div class="hero-stats">
        ${stats.map(([v, l, sub], i) => `
          <div class="stat" style="--d:${0.08 * i}s">
            <b data-count="${v}">${fmt(v)}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ""}
          </div>`).join("")}
      </div>
      <div class="picks">
        ${pick("Top artist", ta, ta?.key, true)}
        ${pick("Top song", tt, tt?.key, false)}
      </div>
      <div class="hero-acts">
        <button class="play big-play" id="play-hero">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" fill="currentColor"/></svg>
          <span>Play ${all ? "the all-time story" : `your ${R.year} story`}</span>
        </button>
        ${shareBtn("hero", `Share a card of ${all ? "your all-time numbers" : `your ${R.year}`}`)}
      </div>
    </div>
    <a class="scroll-cue" href="#s-top">The details <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg></a>`;
  $("#play-hero").addEventListener("click", () => openStory());
  heroCountUp();
  $$(".yl").forEach((e) => (e.textContent = all ? "all time" : R.year));
}

function heroCountUp() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  $$("#hero [data-count]").forEach((el, i) => {
    const to = +el.dataset.count, t0 = performance.now() + 150 + i * 90, dur = 1300;
    el.textContent = "0";
    const step = (now) => {
      const f = Math.max(0, Math.min(1, (now - t0) / dur));
      el.textContent = fmt(to * (f === 1 ? 1 : 1 - Math.pow(2, -10 * f)));
      if (f < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/* ---------- top lists ---------- */

function renderTop() {
  const p = period();
  const k = UI.kind;
  $("#top-metric").style.visibility = k === "albums" ? "hidden" : "";
  const metric = k === "albums" ? "minutes" : UI.metric;
  const lists = {
    tracks: { top: p.top_tracks, plays: p.top_tracks_plays, minutes: p.top_tracks_minutes },
    artists: { top: p.top_artists, plays: p.top_artists_plays, minutes: p.top_artists_minutes },
  };
  let rows = k === "albums" ? p.top_albums : lists[k][metric];
  rows = (rows || []).slice(0, UI.more ? 25 : 10);
  const val = (r) => (metric === "top" ? Math.sqrt(r.plays * r.minutes) : r[metric]);
  const max = Math.max(...rows.map(val), 1);
  $("#toplist").innerHTML = rows.map((r, i) => {
    const sub = k === "artists" ? (r.share != null ? `${fmtPct(r.share, 1)} of your listening time` : "")
      : k === "albums" ? `${arLink(r.artist, arKey(r.artist, r.key))} · ${esc(plural(r.tracks_played, "song"))}` : arLink(r.artist, arKey(r.artist, r.key));
    const name = k === "artists" ? arLink(r.name, r.key) : esc(r.name);
    const value = metric === "top"
      ? `<span class="pair"><span><b>${fmt(r.plays)}</b> plays</span><span><b>${fmt(r.minutes)}</b> min</span></span>`
      : metric === "minutes" ? `<b>${fmt(r.minutes)}</b> min<small>${fmt(r.plays)} plays</small>`
        : `<b>${fmt(r.plays)}</b> plays<small>${fmt(r.minutes)} min</small>`;
    return `
      <li class="${i === 0 ? "first" : ""}" style="--w:${(100 * val(r) / max).toFixed(1)}%;--i:${i}">
        <span class="rank">${i + 1}</span>
        ${artHTML(r.key, r.name, "art", k === "artists")}
        <span class="names"><span class="n">${name}</span><span class="s">${sub}</span></span>
        <span class="val">${value}</span>
      </li>`;
  }).join("") || `<li class="empty">Nothing here for this period.</li>`;
  fillBars();
  $("#top-more").textContent = UI.more ? "Show top 10" : "Show top 25";
  $("#top-note").textContent = {
    top: "Ranked by plays and minutes together, so songs you play often and listen through win.",
    plays: "Plays count streams of 30 seconds or more.",
    minutes: "Minutes include partial plays.",
  }[metric];
}

/* ---------- rhythm ---------- */

function renderRhythm() {
  const p = period();
  const hours = p.hours;
  const peak = hours.indexOf(Math.max(...hours));
  const wd = p.weekdays;
  const topDay = wd.indexOf(Math.max(...wd));
  $("#rhythm-lede").textContent =
    `You listen most around ${fmtHour(peak)}, and most on ${WEEKDAYS[topDay]}s. ${fmtPct(p.night_pct, 1)} of your time was between midnight and 5 AM.`;
  barChart($("#c-hours"), {
    values: hours, labels: hours.map((_, h) => fmtHour(h).replace(" ", "")), labelSteps: [3, 4, 6],
    highlight: peak, aria: "Minutes by hour of day",
    tips: hours.map((v, h) => `<b>${fmtHour(h)}</b><br>${fmt(v)} min`),
  });
  barChart($("#c-weekdays"), {
    values: wd, labels: WEEKDAYS.map((d) => d.slice(0, 3).toUpperCase()), highlight: topDay, aria: "Minutes by weekday",
    tips: wd.map((v, i) => `<b>${WEEKDAYS[i]}</b><br>${fmt(v)} min`),
  });

  if (R.year === "all") {
    const ys = p.years;
    $("#c-span-title").textContent = "Year by year";
    barChart($("#c-span"), {
      values: ys.map((y) => y.minutes), labels: ys.map((y) => y.year + (y.partial ? "*" : "")),
      muted: new Set(ys.map((y, i) => (y.partial ? i : -1))), aria: "Minutes per year",
      tips: ys.map((y) => `<b>${y.year}${y.partial ? " (partial)" : ""}</b><br>${fmt(y.minutes)} min · ${fmt(y.plays)} plays` +
        (y.top_artist ? `<br>Top artist: ${esc(y.top_artist.name)}` : "")),
    });
  } else {
    const m = p.months;
    $("#c-span-title").textContent = "Month by month";
    const vals = m.map((x) => (x ? x.minutes : 0));
    barChart($("#c-span"), {
      values: vals, labels: MONU, highlight: vals.indexOf(Math.max(...vals)), aria: "Minutes per month",
      tips: m.map((x, i) => x ? `<b>${MONTHS[i]}</b><br>${fmt(x.minutes)} min<br>Top song: ${esc(x.top_track.name)}` : `<b>${MONTHS[i]}</b><br>No listening`),
    });
  }
}

/* ---------- discovery ---------- */

function statTile(value, label, note = "") {
  return `<div class="stat"><b>${value}</b><span>${label}</span>${note ? `<small>${note}</small>` : ""}</div>`;
}

// one row: cover, name, a line under it, a value on the right. An artist row
// (key "ar:…") links its name; a song row links its artist. `subHTML` is
// already-escaped markup, `sub` plain text.
function trackRow(t, right, round = false) {
  const isArtist = String(t.key || "").startsWith("ar:");
  const sub = t.subHTML ?? (t.sub != null ? esc(t.sub) : t.artist ? arLink(t.artist, arKey(t.artist, t.key)) : "");
  return `<div class="row">${artHTML(t.key, t.name, "art sm", round)}
    <span class="names"><span class="n">${isArtist ? arLink(t.name, t.key) : esc(t.name)}</span><span class="s">${sub}</span></span>
    <span class="r">${right}</span></div>`;
}

function renderDiscovery() {
  const p = period();
  const all = R.year === "all";
  const wrapRot = $("#rotation-wrap");
  if (all) {
    const ys = p.years;
    const best = [...ys].filter((y) => !y.partial).sort((a, b) => b.new_artists - a.new_artists)[0];
    $("#disc-lede").textContent = best ? `You found the most new artists in ${best.year}: ${fmt(best.new_artists)} of them.` : "";
    $("#disc-stats").innerHTML =
      statTile(fmt(p.unique_artists), "artists you've played") +
      statTile(fmt(p.unique_tracks), "different songs") +
      statTile(fmt(p.unique_albums), "albums");
    $("#disc-new").innerHTML = ys.filter((y) => y.year !== R.data.meta.years[0]).map((y) => {
      const d = R.data.per_year[y.year].discovery.best_new[0];
      return d ? trackRow({ ...d, sub: `Best new find of ${y.year}` }, `${fmt(d.minutes)} min`, true) : "";
    }).join("") || `<p class="empty">Pick a year to see new finds.</p>`;
    $("#disc-back").innerHTML = `<p class="empty">Pick a year to see songs that came back.</p>`;
    wrapRot.hidden = true;
    return;
  }
  const d = p.discovery;
  if (d.baseline) {
    $("#disc-lede").textContent = `${R.year} is where your export starts, so every artist in it looks new. Discovery numbers start the year after.`;
  } else {
    $("#disc-lede").textContent = `${fmt(d.new_artists)} artists were new to you in ${R.year}, and they took ${fmtPct(d.new_artist_minutes_pct, 1)} of your listening.`;
  }
  $("#disc-stats").innerHTML =
    statTile(d.baseline ? "–" : fmt(d.new_artists), "new artists", d.baseline ? "first year of your data" : "") +
    statTile(d.baseline ? "–" : fmt(d.new_tracks), "songs played for the first time") +
    statTile(fmt(p.dormant_returns.count), "comebacks", "songs back after 2+ years");
  $("#disc-new").innerHTML = d.baseline ? `<p class="empty">Not counted for the first year of data.</p>`
    : d.best_new.map((a) => trackRow({ ...a, sub: `First played ${fmtDate(a.first_played)}${a.top_track ? " · “" + a.top_track.name + "”" : ""}` },
      `${fmt(a.minutes)} min`, true)).join("") || `<p class="empty">No new artists this year.</p>`;
  $("#disc-back").innerHTML = p.dormant_returns.tracks.slice(0, 6).map((t) =>
    trackRow(t, `${fmt(t.gap_years, 1)} yrs away<small>${plural(t.plays, "play")}</small>`)).join("")
    || `<p class="empty">No song came back after a long silence.</p>`;
  const rot = p.rotation;
  wrapRot.hidden = !rot;
  if (rot) {
    const chip = (a) => `<span class="chip">${artHTML(a.key, a.name, "art xs", true)}${arLink(a.name, a.key)} <small>${fmt(a.minutes)}m</small></span>`;
    $("#rot-in").innerHTML = rot.entered.map(chip).join("") || `<p class="empty">Same top 50 as last year.</p>`;
    $("#rot-out").innerHTML = rot.left.map(chip).join("") || `<p class="empty">Nobody dropped out.</p>`;
  }
}

/* ---------- rarity ---------- */

function renderRarity() {
  const rr = rarity(period());
  $("#rarity-wrap").hidden = !rr;
  if (!rr) return;
  // ranked by the artist's fan count, so that's the number shown
  const row = (x) => trackRow(x, `${roundFans(x.fans)} fans<small>${plural(x.plays, "play")}</small>`);
  $("#rare").innerHTML = rr.rarest.map(row).join("");
  $("#mainstream").innerHTML = rr.mainstream.map(row).join("");
  $("#rare-note").textContent = rr.medianFans != null ? `Half your listening went to artists with fewer than ${roundFans(rr.medianFans)} fans.` : "";
}

function renderTypes() {
  const p = period();
  const who = character(p);
  $("#who").innerHTML = `
    <div class="who-name"><span>You are</span><b>${esc(who.name)}</b></div>
    <p class="who-what">${esc(who.what)}</p>
    ${who.traits.length ? `<div class="who-traits">${who.traits.map((t) => `<span class="chip">${esc(t.name.replace(/^The /, ""))}</span>`).join("")}</div>` : ""}`;
  const all = who.all;
  const fits = all.filter((t) => t.strength >= LEANING);
  const shown = UI.allTypes ? all : fits;
  const level = (t) => t.v == null ? ["No data", "none"] : t.strength >= STANDOUT ? ["Stand-out", "hi"]
    : t.strength >= LEANING ? ["Leaning", "mid"] : t.strength >= 0 ? ["Typical", "lo"] : ["Less than typical", "lo"];
  $("#types").innerHTML = shown.map((t) => {
    const [lab, cls] = level(t), sh = TY.show[t.unit];
    // scale: typical at 20%, stand-out at 60%
    const pos = t.v == null ? null : Math.max(0, Math.min(100, 20 + t.strength * 40));
    return `<div class="ty ${cls}">
      <div class="ty-head"><b>${esc(t.name)}</b><span class="fit">${lab}</span></div>
      <p class="what">${esc(t.what)}</p>
      <div class="scale">${pos == null ? "" : `<i style="left:${pos.toFixed(1)}%"></i>`}<s class="typ"></s><s class="bar"></s></div>
      <p class="scale-l">${t.v == null ? "" : `${t.avgYear ? "Your average year" : "You"}: <b>${esc(sh(t.v))}</b> · `}typical ≈ ${esc(sh(t.typ))} · stand-out ≈ ${esc(sh(t.bar))}</p>
      <p class="why">${t.v == null ? "Not enough data for this period." : esc(t.text)}</p>
    </div>`;
  }).join("") || `<p class="empty">Nothing stands out this period: you're a true all-rounder.</p>`;
  const btn = $("#types-more");
  btn.textContent = UI.allTypes ? "Show only the traits that fit" : `Show all ${all.length} traits`;
  $("#types-note").textContent = UI.allTypes ? "" : `${fits.filter((t) => t.strength >= STANDOUT).length} stand-out, ${fits.filter((t) => t.strength < STANDOUT).length} leaning, out of ${all.length}.`;
}

function renderMonths() {
  const p = period();
  const all = R.year === "all";
  $("#cal-card").hidden = all;
  if (all) {
    $("#time-title").textContent = "Your years in time";
    $("#months-title").textContent = "Year by year";
    $("#months-lede").textContent = "Each year's top artist and song.";
    $("#phases").innerHTML = "";
    $("#months").innerHTML = p.years.map((y) => `
      <div class="month">
        ${y.top_artist ? artHTML(y.top_artist.key, y.top_artist.name, "art", true) : ""}
        <b>${y.year}${y.partial ? "*" : ""}</b>
        <span class="n">${y.top_artist ? arLink(y.top_artist.name, y.top_artist.key) : "–"}</span>
        <span class="s">${y.top_track ? "“" + esc(y.top_track.name) + "”" : ""}</span>
        <small>${fmt(y.minutes)} min</small>
      </div>`).join("");
    return;
  }
  $("#time-title").textContent = "Your year in time";
  $("#months-title").textContent = "Month by month";
  const ph = p.phases || [];
  $("#months-lede").textContent = ph.length
    ? "Phases are stretches where one artist led every month."
    : "";
  $("#phases").innerHTML = ph.map((f) => `
    <div class="phase">
      ${artHTML(f.artist.key, f.artist.name, "art", true)}
      <div><span class="when">${MONU[f.start - 1]}${f.end > f.start ? "–" + MONU[f.end - 1] : ""}</span>
      <b>${arLink(f.artist.name, f.artist.key)}</b><span class="s">${fmtPct(f.share)} of those months · “${esc(f.track.name)}”</span></div>
    </div>`).join("");
  $("#months").innerHTML = p.months.map((m, i) => m ? `
      <div class="month">
        ${artHTML(m.top_track.key, m.top_track.name, "art")}
        <b>${MONU[i]}</b>
        <span class="n">${esc(m.top_track.name)}</span>
        <span class="s">${arLink(m.top_track.artist, arKey(m.top_track.artist, m.top_track.key))}</span>
        <small>${fmt(m.minutes)} min that month</small>
      </div>` : `<div class="month none"><b>${MONU[i]}</b><span class="s">No listening</span></div>`).join("");
  calendar($("#c-cal"), +R.year, p.daily_minutes);
}

/* ---------- habits ---------- */

function renderHabits() {
  const p = period();
  const s = p.sessions || {};
  $("#habits-lede").textContent = s.count
    ? `${fmt(s.count)} listening sessions — a new one starts after 30 minutes of silence. A typical one lasts ${fmt(s.median_minutes)} minutes.`
    : "";
  $("#habit-stats").innerHTML =
    statTile(fmtPct(p.skip_rate, 1), "of songs skipped", "you pressed next") +
    statTile(fmtPct(p.shuffle_rate, 1), "played on shuffle") +
    statTile(`${fmt(p.streak.days)} days`, "longest daily streak",
      p.streak.start ? fmtRange(p.streak.start, p.streak.end) : "") +
    statTile(fmtPct(p.offline_rate, 1), "played offline", p.incognito_rate ? `${fmtPct(p.incognito_rate, 1)} in a private session` : "");

  const cs = Object.entries(p.countries).slice(0, 6);
  hBars($("#c-countries"), cs.map(([k, v]) => ({ label: countryName(k), value: v })), (v) => `${fmt(v)} min`);
  const stays = p.travel?.stays || [];
  const blips = R.data.lifetime.travel?.blips || 0;
  $(".places").classList.toggle("solo", !stays.length);
  $("#c-trips").innerHTML = stays.length ? `
    <h4 class="places-h">Trips</h4>
    <ul class="trips">${stays.map((s) => {
      const t = s.top_track;
      return `<li>
        <div class="trip-where"><b>${esc(countryName(s.country))}</b>
          <span>${fmtRange(s.start, s.end)} · ${plural(TY.stayDays(s), "day")}</span></div>
        ${t ? `<div class="trip-song">${artHTML(t.key, t.name, "art sm")}
          <span class="names"><span class="k">On repeat</span><span class="n">${esc(t.name)}</span><span class="s">${arLink(t.artist, arKey(t.artist, t.key))}${t.plays ? ` · ${plural(t.plays, "play")}` : ""}</span></span></div>` : ""}
      </li>`;
    }).join("")}</ul>` : "";
  $("#c-trips-note").textContent = blips
    ? `A trip needs listening on 2+ days across 3+ sessions in one country. ${plural(blips, "shorter blip")} (a VPN or a layover, most likely) ${blips === 1 ? "was" : "were"} left out.`
    : "";

  const c = p.concentration;
  hBars($("#c-concentration"), [
    { label: "Your #1 artist", value: c.top1_pct }, { label: "Top 5 artists", value: c.top5_pct },
    { label: "Top 10 artists", value: c.top10_pct }, { label: "Top 50 artists", value: c.top50_pct },
  ], (v) => fmtPct(v, 1));
  // the same artist count as the hero's (artists with a real, 30-second play)
  $("#c-concentration").insertAdjacentHTML("beforeend", `<p class="note">Share of your music minutes, out of ${fmt(p.unique_artists ?? c.artists)} artists.</p>`);
}

/* ---------- moments ---------- */

function renderMoments() {
  const p = period();
  const out = [];
  if (p.first_song) {
    const f = p.first_song;
    out.push(`<div class="card moment"><h3>First song of the year</h3><div class="row">${artHTML(f.key, f.name, "art sm")}
      <span class="names"><span class="n">${esc(f.name)}</span><span class="s">${arLink(f.artist, arKey(f.artist, f.key))}</span></span></div>
      <p>${fmtDate(f.date)}, ${fmtHour(f.hour)}.</p></div>`);
  } else if (R.year === "all" && p.years?.length) {
    const y = p.years.reduce((a, b) => (b.minutes > a.minutes ? b : a));
    out.push(`<div class="card moment"><h3>Biggest year</h3><b class="m-big">${y.year}</b><p>${fmt(y.minutes)} minutes${y.top_artist ? `, led by ${arLink(y.top_artist.name, y.top_artist.key)}` : ""}.</p></div>`);
  }
  const bd = p.biggest_day;
  if (bd) {
    out.push(`<div class="card moment"><h3>Biggest day</h3><b class="m-big">${fmtDate(bd.date, { month: "long", day: "numeric", year: R.year === "all" ? "numeric" : undefined })}</b>
      <p>${fmt(bd.minutes)} minutes — ${fmt(bd.minutes / Math.max(1, bd.avg_day_minutes), 1)}× a normal day.${bd.top_track ? ` On repeat: “${esc(bd.top_track.name)}” by ${arLink(bd.top_track.artist, arKey(bd.top_track.artist, bd.top_track.key))}.` : ""}</p></div>`);
  }
  const ls = p.sessions?.longest;
  if (ls) {
    out.push(`<div class="card moment"><h3>Longest session</h3><b class="m-big">${fmtDuration(ls.minutes)}</b>
      <p>Starting ${fmtDate(ls.date, { weekday: "long", month: "long", day: "numeric", year: R.year === "all" ? "numeric" : undefined })} around ${fmtHour(ls.start_hour)}, ${plural(ls.streams, "song")} with no break longer than 30 minutes.</p></div>`);
  }
  $("#moments").innerHTML = out.join("");
}

function fmtDuration(min) {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h} hr ${m} min` : `${m} min`;
}

/* ---------- method ---------- */

function renderMethod() {
  const r = R.data.meta.rules;
  $("#method").innerHTML = `
    <p><b>Plays</b> are songs you listened to for ${r.play_seconds} seconds or more (the rule Spotify's Wrapped uses). <b>Minutes</b> count everything, including partial plays and podcasts.</p>
    <p><b>Songs</b> are a title plus an artist, so two different songs called “Home” stay apart, and a single and its album version count as one. <b>Top</b> lists rank by plays × minutes, so a song wins only if you play it often <i>and</i> listen through it.</p>
    <p><b>Times</b> use when a song started, in local time for the country you were in. Home timezone: <b>${esc(R.data.meta.timezone || "–")}</b>${
      R.data.meta.timezone_source === "guessed" ? ", guessed from when you usually sleep."
        : R.data.meta.timezone_source === "config" ? ", from your config.json." : "."
    } <span class="note-in">To change it, set <code>"timezone"</code> in config.json (for example <code>"Europe/Berlin"</code>) and rebuild.</span></p>
    <p><b>Sessions</b> end after ${r.session_gap_minutes} minutes of silence. <b>Comebacks</b> are songs silent for ${Math.round(r.comeback_days / 365)}+ years. A <b>skip</b> is a song ended with the next button.</p>
    <p><b>Discovery</b> starts the year after your export begins, because everything in the first year looks new.</p>
    <p class="note">History from ${fmtDate(R.data.meta.first_play, { month: "long", day: "numeric", year: "numeric" })} to ${fmtDate(R.data.meta.last_play, { month: "long", day: "numeric", year: "numeric" })} · ${fmt(R.data.meta.streams)} streams.</p>`;
  const p = period();
  const a = p.wrapped_audit;
  $("#audit").innerHTML = !a ? `<p class="empty">Pick a single year to see this.</p>` : `
    <div class="audit-big"><b>${fmtPct(a.counted_pct)}</b><span>of your ${R.year} song streams would have counted</span></div>
    ${hBarsHTML([
      { label: "Under 30 seconds", value: a.under30 },
      { label: `After ${fmtDate(a.cutoff, { month: "short", day: "numeric" })} cutoff`, value: a.after_cutoff },
      { label: "Private session", value: a.incognito },
    ], (v) => `${fmt(v)} streams`)}
    <p class="note">That's ${fmt(missed(a))} minutes Wrapped never saw. ${cutoffNote(a)}</p>`;
  renderWrappedVs(p);
}

// the one "minutes Wrapped never saw" number, used everywhere
function missed(a) { return a.minutes_missed ?? Math.max(0, (a.minutes_total || 0) - (a.minutes_counted || 0)); }

// what the data says about the cutoff: exact when build.py knows that year's
// date, otherwise the usual mid-November estimate
function cutoffNote(a) {
  const d = fmtDate(a.cutoff, { month: "short", day: "numeric", year: "numeric" });
  return a.cutoff_exact || a.cutoff_source === "known"
    ? `Wrapped's cutoff that year was ${d}.`
    : `Spotify doesn't publish the exact cutoff, so ${d} is an estimate.`;
}

// Wrapped's rules vs the full count, side by side
function renderWrappedVs(p) {
  const a = p.wrapped_audit, box = $("#wrapped-vs");
  if (!a || !a.top_tracks) { box.innerHTML = ""; return; }
  const cut = fmtDate(a.cutoff, { month: "long", day: "numeric" });
  const compare = (title, ours, theirs, unit) => {
    const pos = new Map(theirs.map((x, i) => [x.key, i + 1]));
    const mine = new Map(ours.map((x, i) => [x.key, i + 1]));
    const tag = (r) => r ? `<em class="mv">#${r} in Wrapped</em>` : `<em class="mv new">not in Wrapped's top 10</em>`;
    const li = (x, i, other, ourSide) => `<li>${artHTML(x.key, x.name, "art xs", unit === "artists")}
        <span class="names"><span class="n">${unit === "artists" ? arLink(x.name, x.key) : esc(x.name)}</span>${
          x.artist ? `<span class="s">${arLink(x.artist, arKey(x.artist, x.key))}</span>` : ""}${
          ourSide ? tag(other.get(x.key)) : (mine.get(x.key) ? "" : `<em class="mv gone">not in your top 10</em>`)}</span></li>`;
    return `<div class="card vs"><h3>${title}</h3><div class="vs-cols">
        <div><h4>Wrapped would show</h4><ol>${theirs.slice(0, 5).map((x, i) => li(x, i, mine, false)).join("")}</ol></div>
        <div><h4>Rewrapped</h4><ol>${ours.slice(0, 5).map((x, i) => li(x, i, pos, true)).join("")}</ol></div>
      </div></div>`;
  };
  const af = a.after;
  const lost = missed(a);
  box.innerHTML = `
    <div class="vs-head"><div class="vs-title"><h3>Spotify Wrapped vs. Rewrapped, ${esc(R.year)}</h3>${shareBtn("wrapped", `Share a card of Wrapped vs. Rewrapped, ${R.year}`)}</div>
      <p class="lede">Same history, two rulebooks. Wrapped counts streams of 30 seconds or more, up to about ${cut}, and leaves out private sessions. Rewrapped counts the whole year.</p></div>
    <div class="grid g2">
      <div class="card"><h3>Song minutes each one saw <small>podcasts left out</small></h3>
        ${hBarsHTML([
          { label: "Rewrapped", value: a.minutes_total },
          { label: "Wrapped", value: a.minutes_counted },
        ], (v) => `${fmt(v)} min`)}
        <p class="note">Wrapped misses ${fmt(lost)} minutes (${fmtPct(100 * lost / Math.max(1, a.minutes_total))}) of your music${a.counted_pct ? `, and ${fmtPct(100 - a.counted_pct)} of your streams` : ""}.</p>
        ${af ? `<div class="after-stats">
          <div><b>${fmt(af.minutes)}</b><span>minutes you played after ${cut}</span></div>
          <div><b>${fmt(af.days)}</b><span>days you listened after ${cut}</span></div>
          <div><b>${fmt(af.new_artists)}</b><span>new artists you found after the cutoff</span></div>
        </div>` : ""}
      </div>
      <div class="card"><h3>After the cutoff</h3>
        ${af ? `
          ${af.top_track ? `<div class="late-song">${artHTML(af.top_track.key, af.top_track.name, "art late-art")}
            <div><span class="late-k">Your late-${esc(R.year)} song</span><b>${esc(af.top_track.name)}</b>
              <span class="late-a">${arLink(af.top_track.artist, arKey(af.top_track.artist, af.top_track.key))}</span><span class="late-p">${plural(af.top_track.plays, "play")} after ${cut}, all missed by Wrapped</span></div></div>` : ""}`
        : `<p class="empty">Your export ends before the cutoff.</p>`}
      </div>
    </div>
    <div class="grid g2">
      ${compare("Top songs", p.top_tracks || [], a.top_tracks || [], "songs")}
      ${compare("Top artists", p.top_artists || [], a.top_artists || [], "artists")}
    </div>`;
}

function hBarsHTML(rows, f) {
  const d = document.createElement("div");
  hBars(d, rows, f);
  return d.innerHTML;
}

/* ---------- wiring ---------- */

function renderPeriod() {
  renderHero(); renderTop(); renderRhythm(); renderDiscovery(); renderRarity(); renderTypes();
  renderMonths(); renderHabits(); renderMoments(); renderMethod();
  renderCompare();
  const label = `Play ${R.year === "all" ? "all time" : R.year}`;
  $("#play span").textContent = label;
  $("#play").setAttribute("aria-label", `${label}: the story`);
}

// the year-vs-year comparison (compare.js), when it's there
function renderCompare() {
  const el = $("#year-compare"), c = hook.compare();
  if (!el || !c?.render) return;
  try { c.render(el, R.year); } catch (e) { console.warn("compare:", e); }
}

// segmented buttons: one pressed at a time
function segControl(id, onChange) {
  const box = $(id);
  const sync = (on) => $$("button", box).forEach((x) => { x.classList.toggle("on", x === on); x.setAttribute("aria-pressed", String(x === on)); });
  sync($("button.on", box));
  box.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    sync(b);
    onChange(b.dataset.v);
  });
}

// highlight the section you're reading in the sticky section bar
function watchSections() {
  const links = new Map($$("#toc a").map((a) => [a.getAttribute("href").slice(1), a]));
  const bar = $("#topbar");
  document.documentElement.style.setProperty("--topbar-h", `${bar.offsetHeight}px`);
  const visible = new Set();
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => (e.isIntersecting ? visible.add(e.target.id) : visible.delete(e.target.id)));
    const first = [...links.keys()].find((id) => visible.has(id));
    links.forEach((a, id) => a.classList.toggle("on", id === first));
    const on = first && links.get(first);
    const toc = $("#toc");
    if (on && toc.scrollWidth > toc.clientWidth) toc.scrollTo({ left: on.offsetLeft - (toc.clientWidth - on.offsetWidth) / 2, behavior: "smooth" });
  }, { rootMargin: "-140px 0px -55% 0px" });
  links.forEach((_, id) => { const el = document.getElementById(id); if (el) io.observe(el); });
}

// a block that is just an artist (its picture is the artist's, no song in it): the whole block opens the page
const ARTIST_BLOCK = ".toplist li, .rows .row, .pick, .phase, .moment, .chip, .trips li, .vs li";
function artistOfBlock(target) {
  const blk = target.closest?.(ARTIST_BLOCK);
  if (!blk || blk.closest('#story, [aria-modal="true"]') || target.closest("a, button, input, select")) return null;
  const k = blk.querySelector("[data-k]")?.dataset.k;
  return k && k.startsWith("ar:") && !blk.querySelector('[data-k^="t:"], [data-k^="al:"]') ? k : null;
}

// artist names open their page; share buttons make a card (one handler each)
function wireHooks() {
  const openArtist = (el) => { const ap = hook.artist(); if (ap?.open && el.dataset.artist) ap.open(el.dataset.artist); };
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.(".ar-link[data-artist]");
    if (a) { e.preventDefault(); openArtist(a); return; }
    const k = hook.artist()?.open && artistOfBlock(e.target);
    if (k) { e.preventDefault(); hook.artist().open(k); return; }
    const s = e.target.closest?.("button[data-share]");
    if (s) hook.share()?.card?.(s.dataset.share, R.year);
  });
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".ar-link[data-artist]")) { e.preventDefault(); openArtist(e.target); }
  });
  $$("button[data-share]").forEach((b) => (b.hidden = !hook.share()?.card));
  const rb = $("#rebuild");
  if (rb) { rb.hidden = !hook.importer()?.rebuild; rb.addEventListener("click", () => hook.importer()?.rebuild()); }
  wireQuit();
}

// "Stop Rewrapped": only when the launcher can be stopped from the page (the Mac app has no window).
async function wireQuit() {
  const q = $("#quit");
  if (!q) return;
  try {
    const s = await (await fetch("/api/status", { cache: "no-store" })).json();
    if (!s.can_quit) return;
  } catch { return; }
  q.hidden = false;
  $("#quit-sep").hidden = false;
  q.addEventListener("click", async () => {
    if (!confirm("Stop Rewrapped? Open the app again whenever you want to come back.")) return;
    try { await fetch("/api/quit", { method: "POST", headers: { "X-Rewrapped": "1" } }); } catch {}
    document.body.innerHTML = `<main class="stopped"><h1>rewrapped.</h1><p>Rewrapped has stopped. You can close this tab.</p></main>`;
  });
}

async function boot() {
  wireHooks();
  try {
    await loadData();
  } catch (e) {
    const imp = hook.importer();
    document.body.classList.add("no-data");
    if (e.code === "no_stats") {
      $("#hero").innerHTML = `<div class="splash-in"><p class="kicker">Rewrapped</p><h1>Nothing to<br><span class="grad">rewrap yet.</span></h1>
        <p class="hero-sub">Add your Spotify “Extended streaming history” export to get started.</p>
        ${imp?.show ? `<button class="play big-play" id="import-open">Import your export</button>` : `<p class="hero-note">Put the export in the data folder and run the build, then reload this page.</p>`}</div>`;
      if (imp?.show) { $("#import-open").addEventListener("click", () => imp.show()); imp.show(); }
      return;
    }
    $("#hero").innerHTML = `<div class="splash-in"><h1 class="err">Couldn't load your stats</h1><p class="hero-sub">${esc(e.message)}</p></div>`;
    return;
  }
  renderYears();
  renderPeriod();
  $("#foot-meta").textContent = `Built ${new Date(R.data.meta.generated_at).toLocaleString()}`;
  $("#years").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) setYear(b.dataset.y);
  });
  addEventListener("load", () => showYear(false));  // once fonts have set the strip's width
  segControl("#top-kind", (v) => { UI.kind = v; renderTop(); });
  segControl("#top-metric", (v) => { UI.metric = v; renderTop(); });
  $("#top-more").addEventListener("click", () => { UI.more = !UI.more; renderTop(); });
  $("#types-more").addEventListener("click", () => { UI.allTypes = !UI.allTypes; renderTypes(); });
  $("#play").addEventListener("click", () => openStory());
  let rz = 0, lastW = innerWidth;
  addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(() => { showYear(false); if (Math.abs(innerWidth - lastW) > 40) { lastW = innerWidth; renderRhythm(); } }, 200);
  });
  if (location.hash === "#story") openStory(); // #story/<year>/<scene> is handled in story.js
  watchSections();
}

// after every script (artist pages, compare, share, importer) has loaded
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
