/* Rewrapped — shared state and helpers (dashboard + story + review). */

const R = {
  data: null,
  art: {},
  year: null,          // "2026" | "all"
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];
const MON = MONTHS.map((m) => m.slice(0, 3));
const MONU = MON.map((m) => m.toUpperCase());  // JAN, FEB… for month labels
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function fmt(n, d = 0) {
  if (n == null || Number.isNaN(+n)) return "–";
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: 0 });
}

function fmtPct(n, d = 0) {
  return n == null ? "–" : fmt(n, d) + "%";
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function parseDate(iso) {
  const [y, m, d] = String(iso).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/* Shortened month and weekday names are written in capitals everywhere
 * (JUL 13, MON); full names stay as they are (July 13, Monday). */
function fmtDate(iso, opts = { month: "long", day: "numeric" }) {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-US", opts).formatToParts(parseDate(iso));
  return parts.map((p) => (p.type === "month" && opts.month === "short") || (p.type === "weekday" && opts.weekday === "short")
    ? p.value.toUpperCase() : p.value).join("");
}

/* A date range that always says its year: "JUL 4 – JUL 13, 2023", or
 * "DEC 28, 2023 – JAN 4, 2024" when it crosses into a new year. */
function fmtRange(a, b) {
  const short = { month: "short", day: "numeric" }, full = { ...short, year: "numeric" };
  if (!b || a === b) return fmtDate(a, full);
  const same = String(a).slice(0, 4) === String(b).slice(0, 4);
  return `${fmtDate(a, same ? short : full)} – ${fmtDate(b, full)}`;
}

/* An artist's catalog key, as build.py makes it: "ar:" + the name
 * Unicode-normalized, case-folded, whitespace collapsed. A track key
 * ("t:title|artist") or album key ("al:album|artist") already carries the
 * normalized artist. */
function arKey(name, trackKey) {
  const k = String(trackKey || "");
  if (/^(t|al):/.test(k) && k.includes("|")) return "ar:" + k.slice(k.lastIndexOf("|") + 1);
  return "ar:" + String(name ?? "").normalize("NFKC").toLowerCase().replace(/ß/g, "ss").split(/\s+/).filter(Boolean).join(" ");
}

function countryName(code) {
  if (!/^[A-Z]{2}$/.test(code)) return "Unknown";
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code); } catch (e) { return code; }
}

function fmtHour(h) {
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh} ${h < 12 ? "AM" : "PM"}`;
}

function plural(n, one, many = one + "s") {
  return `${fmt(n)} ${Math.round(n) === 1 ? one : many}`;
}

function period() {
  return R.year === "all" ? R.data.lifetime : R.data.per_year[R.year];
}

function periodLabel() {
  return R.year === "all" ? "all time" : R.year;
}

/* ---------- artwork ---------- */

function artFor(key) {
  const a = R.art[key];
  return a && a.img && !a.hidden ? a : null;
}

function initials(name) {
  const s = String(name || "?").trim();
  const ch = [...s][0] || "?";
  return ch.toUpperCase();
}

/* deterministic hue per name, for lettered placeholders */
function nameHue(name) {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.codePointAt(0)) % 360;
  return h;
}

function artHTML(key, name, cls = "art", round = false) {
  const a = artFor(key);
  const shape = round ? " round" : "";
  const k = key ? ` data-k="${esc(key)}"` : "";  // lets a hover find the song behind a cover
  if (a) return `<img class="${cls}${shape}"${k} src="${a.img}" alt="" loading="lazy" decoding="async">`;
  const h = nameHue(name);
  return `<div class="${cls}${shape} art-ph"${k} style="--h:${h}" aria-hidden="true"><span>${esc(initials(name))}</span></div>`;
}

/* How many times you went through an album, by the shared rule: with its
 * real runtime (artwork.json) it's minutes / runtime, and completion is the
 * share of its songs you played; without it, stats' estimate counts only
 * when you played 3+ of its songs. null = unknown (one song on repeat never
 * makes an album "played through"). */
function albumListens(al) {
  if (!al) return null;
  const a = R.art[al.key] || {};
  const played = al.tracks_played || 0;
  if (a.runtime_min > 0) {
    const completion = a.tracks_total > 0 ? Math.min(1, played / a.tracks_total) : null;
    if (completion != null ? completion < 0.5 : played < 3) return null;
    return { full: al.minutes / a.runtime_min, completion, total: a.tracks_total || null };
  }
  if (played >= 3 && al.full_listens != null) return { full: al.full_listens, completion: null, total: null };
  return null;
}

/* ---------- rarity ----------
 * How popular your favourites are, by their artist's Deezer fan count
 * (fetched by fetch_artwork.py); the song's own Deezer rank only breaks
 * ties. Ranked and shown by the same number. One song per artist (the one
 * you played most), and only songs you really listened to. */
function rarity(p) {
  const best = new Map();  // artist key -> their most played song in the pool
  for (const t of p.rarity_pool || []) {
    const k = t.artist_key || arKey(t.artist, t.key), fans = R.art[k]?.dz_fans;
    if (fans == null || fans < 0) continue;
    const row = { ...t, artist_key: k, rank: R.art[t.key]?.dz_rank ?? null, fans };
    if (!best.has(k) || (row.plays || 0) > (best.get(k).plays || 0)) best.set(k, row);
  }
  const byFans = [...best.values()].sort((a, b) => a.fans - b.fans || (a.rank ?? Infinity) - (b.rank ?? Infinity));
  if (byFans.length < 8) return null;
  const pick = byFans.find((t) => t.plays >= 5) || byFans[0];
  // half your minutes went to artists with fewer fans than this
  const arts = (p.top_artists || []).slice(0, 40)
    .map((a) => ({ m: a.minutes, f: R.art[a.key]?.dz_fans })).filter((a) => a.f != null).sort((a, b) => a.f - b.f);
  let medianFans = null;
  const tot = arts.reduce((n, a) => n + a.m, 0);
  if (arts.length >= 5) {
    let run = 0;
    for (const a of arts) { run += a.m; if (run >= tot / 2) { medianFans = a.f; break; } }
  }
  return { pick, rarest: byFans.slice(0, 5), mainstream: byFans.slice(-3).reverse(), medianFans };
}

function roundFans(n) {
  if (n >= 1e6) return `${fmt(n / 1e6, n >= 1e7 ? 0 : 1)} million`;
  if (n >= 1e4) return fmt(Math.round(n / 1000) * 1000);
  return fmt(n);
}

/* ---------- colour ---------- */

function hexToRgb(hex) {
  let h = String(hex || "").replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [h, s * 100, l * 100];
}

/* A scene palette from one cover colour: deep background, bright accent. */
function paletteFrom(hex, fallbackHue = 270) {
  const rgb = hexToRgb(hex);
  let [h, s] = rgb ? rgbToHsl(rgb) : [fallbackHue, 60];
  s = Math.max(45, Math.min(85, s || 60));
  return {
    bg0: `hsl(${h} ${s}% 9%)`,
    bg1: `hsl(${h} ${s}% 22%)`,
    bg2: `hsl(${(h + 25) % 360} ${s}% 14%)`,
    accent: `hsl(${h} ${Math.min(95, s + 10)}% 68%)`,
    soft: `hsl(${h} ${s}% 80%)`,
    hue: h,
  };
}

/* ---------- listening type (archetype) ---------- */

/* ---------- listening types ----------
 * Each trait measures one number about your listening and compares it with
 * a typical listener (`typ`) and a stand-out level (`bar`). Its score is how
 * far past typical you are: 0 = typical, 1 = stand-out, 2 = twice as far.
 * Only stand-outs count as yours, so most people get a handful, not a pile.
 * Traits are grouped in families so a pick is a varied mix. */
const TY = {
  wh(p, days, hours) { const w = p.week_hour || []; let s = 0; for (const d of days) for (const h of hours) s += w[d]?.[h] || 0; return s; },
  total(p) { return (p.week_hour || []).flat().reduce((a, b) => a + b, 0) || 1; },
  span(a, b) { return Array.from({ length: b - a }, (_, i) => a + i); },
  whPct(p, days, hours) { return (100 * TY.wh(p, days, hours)) / TY.total(p); },
  share(obj, test) {
    const e = Object.entries(obj || {}), t = e.reduce((n, [, v]) => n + v, 0) || 1;
    return (100 * e.filter(([k]) => test(k)).reduce((n, [, v]) => n + v, 0)) / t;
  },
  daily(p) { return (p.daily_minutes || []).map((d) => d[1]).filter((v) => v > 0); },
  cv(xs) {
    if (xs.length < 30) return null;
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length) / m;
  },
  pct(xs, q) { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; },
  script(name) {
    const n = String(name || "");
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(n)) return "Japanese";
    if (/\p{Script=Hangul}/u.test(n)) return "Korean";
    if (/\p{Script=Han}/u.test(n)) return "Chinese";
    if (/\p{Script=Cyrillic}/u.test(n)) return "Cyrillic";
    if (/\p{Script=Arabic}/u.test(n)) return "Arabic";
    if (/\p{Script=Devanagari}/u.test(n)) return "Devanagari";
    if (/\p{Script=Thai}/u.test(n)) return "Thai";
    if (/\p{Script=Greek}/u.test(n)) return "Greek";
    if (/\p{Script=Hebrew}/u.test(n)) return "Hebrew";
    return "Latin";
  },
  scripts(p) {  // writing systems across your top artists, by minutes
    const by = {}, top = (p.top_artists || []).slice(0, 30);
    const tot = top.reduce((n, a) => n + a.minutes, 0) || 1;
    top.forEach((a) => { const k = TY.script(a.name); by[k] = (by[k] || 0) + (100 * a.minutes) / tot; });
    return Object.entries(by).filter(([, v]) => v >= 5).sort((x, y) => y[1] - x[1]);
  },
  months(p) { return (p.months || []).filter((m) => m && m.minutes > 0); },
  mnum(m) { return +String(m.month).slice(-2); },  // 1–12 ("month" is 7 or "2025-07")
  monthName(m) { return MONTHS[TY.mnum(m) - 1] || ""; },
  devices(p) { return Object.entries(p.devices || {}).filter(([k]) => k !== "Other"); },
  bigDevices(p) { return TY.devices(p).filter(([k]) => TY.share(p.devices, (x) => x === k) >= 10).map(([k]) => k); },
  topTrackLen(p) {
    const ts = (p.top_tracks || []).slice(0, 25).filter((t) => t.plays >= 5);
    return ts.length >= 8 ? ts.reduce((n, t) => n + t.minutes / t.plays, 0) / ts.length : null;
  },
  single() { return R.year !== "all"; },
  oldCount(p) {
    const cut = `${+R.year - 3}-12-31`, top = (p.top_artists || []).slice(0, 10);
    return top.length < 10 ? null : top.filter((a) => a.first_played && a.first_played <= cut).length;
  },
  monthPct(p, mm) {  // share of a full year's listening in the given months ("12", "06"...)
    const ms = TY.months(p); if (p.coverage?.partial || ms.length < 11) return null;
    const tot = ms.reduce((n, m) => n + m.minutes, 0) || 1;
    return (100 * ms.filter((m) => mm.map(Number).includes(TY.mnum(m))).reduce((n, m) => n + m.minutes, 0)) / tot;
  },
  songArtists(p) {  // different artists among your top 50 songs
    const ts = (p.top_tracks || []).slice(0, 50);
    return ts.length >= 40 ? new Set(ts.map((t) => t.artist)).size : null;
  },
  // days away, counted like the trip cards: each stay's calendar days, first to last
  stayDays(x) { return x.days ?? x.nights ?? x.days_listened ?? 0; },
  daysAway(p) { return (p.travel?.stays || []).reduce((n, x) => n + TY.stayDays(x), 0); },
  // your best-listened album among the top few, by the shared album rule
  album(p) {
    const al = (p.top_albums || []).slice(0, 5).map((a) => ({ a, l: albumListens(a) })).filter((x) => x.l);
    return al.length ? al.reduce((b, x) => (x.l.full > b.l.full ? x : b)) : null;
  },
  vsLabel(vs) { const y = vs.prev_year ?? +R.year - 1; return vs.same_window ? `the same days of ${y}` : String(y); },
  // how a trait's number is written
  show: {
    of50: (v) => `${fmt(v)} of 50`, signed: (v) => `${v > 0 ? "+" : ""}${fmtPct(v)}`,
    pct: (v) => fmtPct(v), n: (v) => fmt(v), x: (v) => `${fmt(v, 1)}×`, min: (v) => `${fmt(v, v < 10 ? 1 : 0)} min`,
    fans: (v) => roundFans(Math.pow(10, v)), month: (v) => fmtDate(`2000-${String(Math.round(v)).padStart(2, "0")}-01`, { month: "long" }),
    perday: (v) => `${fmt(v * 365)} plays a year`, cv: (v) => (v < 0.6 ? "very even" : v > 1 ? "very uneven" : "mixed"),
    of10: (v) => `${fmt(v)} of 10`, days: (v) => `${fmt(v)} days`,
  },
};

const ARCHETYPES = [
  /* --- loyalty --- */
  { id: "loyalist", family: "loyalty", name: "Ride or Die", what: "A few artists get most of your time.",
    unit: "pct", typ: 25, bar: 50, measure: "your top 5 artists' share",
    value: (p) => p.concentration?.top5_pct,
    line: (p) => `Your top five artists took ${fmtPct(p.concentration.top5_pct)} of everything you played.` },
  { id: "superfan", family: "loyalty", name: "Certified Stan", what: "One artist runs your year.",
    unit: "pct", typ: 7, bar: 20, measure: "your #1 artist's share",
    value: (p) => p.concentration?.top1_pct,
    line: (p) => `${p.top_artists[0].name} alone took ${fmtPct(p.concentration.top1_pct)} of your listening time.` },
  { id: "replayer", family: "loyalty", name: "Broken Record", what: "One song, on repeat.",
    unit: "perday", typ: 0.12, bar: 0.4, measure: "how often you played your #1 song",
    value: (p) => { const t = p.top_tracks?.[0]; return t ? t.plays / Math.max(30, p.coverage?.days || 365) : null; },
    line: (p) => `You played “${p.top_tracks[0].name}” ${plural(p.top_tracks[0].plays, "time")}.` },
  { id: "habit", family: "loyalty", name: "Comfort Zone Champion", what: "Your favourites barely change from year to year.",
    unit: "n", typ: 20, bar: 36, measure: "top 50 songs that were also in last year's",
    value: (p) => p.rotation?.stayed,
    line: (p) => `${p.rotation.stayed} of your top 50 songs were in last year's top 50 too.` },
  { id: "oldflame", family: "loyalty", name: "Day-One Fan", what: "Your favourite artists have been with you for years.",
    unit: "of10", typ: 4, bar: 8, measure: "top 10 artists you've loved for 3+ years",
    value: (p) => (TY.single() ? TY.oldCount(p) : null),
    line: (p) => `${TY.oldCount(p)} of your top 10 artists have been with you since ${+R.year - 3} or earlier.` },

  { id: "magpie", family: "discovery", name: "Playlist Magpie", what: "Your favourite songs come from all over: one great song per artist.",
    unit: "of50", typ: 28, bar: 44, measure: "different artists in your top 50 songs",
    value: (p) => TY.songArtists(p),
    line: (p) => `Your top 50 songs came from ${TY.songArtists(p)} different artists.` },

  /* --- discovery --- */
  { id: "explorer", family: "discovery", name: "New Music Bloodhound", what: "You keep finding artists you've never heard before.",
    unit: "pct", typ: 8, bar: 22, measure: "time on artists new to you",
    value: (p) => (p.discovery && !p.discovery.baseline ? p.discovery.new_artist_minutes_pct : null),
    line: (p) => `${fmtPct(p.discovery.new_artist_minutes_pct)} of your listening went to artists you'd never played before.` },
  { id: "widenet", family: "discovery", name: "Artist Buffet", what: "Your music is spread across a lot of artists.",
    unit: "n", typ: 300, bar: 900, measure: "different artists",
    value: (p) => p.unique_artists,
    line: (p) => `You played ${fmt(p.unique_artists)} different artists, and your top 10 took only ${fmtPct(p.concentration.top10_pct)} of your time.` },
  { id: "latebloom", family: "discovery", name: "Fashionably Late", what: "Your song of the year arrived late.",
    unit: "month", typ: 3, bar: 9, measure: "when your #1 song first showed up",
    value: (p) => { const t = p.top_tracks?.[0]; return TY.single() && !p.coverage?.partial && t?.first_played_in_period ? +t.first_played_in_period.slice(5, 7) : null; },
    line: (p) => `Your #1 song didn't show up until ${fmtDate(p.top_tracks[0].first_played_in_period, { month: "long", day: "numeric" })}.` },
  { id: "nostalgic", family: "discovery", name: "Throwback Archaeologist", what: "You keep digging up songs you'd forgotten.",
    unit: "pct", typ: 2, bar: 8, measure: "songs back after 2+ silent years",
    value: (p) => (p.dormant_returns?.count != null && p.unique_tracks ? (100 * p.dormant_returns.count) / p.unique_tracks : null),
    line: (p) => `${fmt(p.dormant_returns.count)} songs came back after two or more years away.` },

  /* --- time of day --- */
  { id: "night", family: "time", name: "3 AM Philosopher", what: "Your music keeps going after midnight.",
    unit: "pct", typ: 5, bar: 15, measure: "listening between midnight and 5 AM",
    value: (p) => p.night_pct,
    line: (p) => `${fmtPct(p.night_pct)} of your listening happened between midnight and 5 AM.` },
  { id: "early", family: "time", name: "Worm Catcher", what: "You start the day with music.",
    unit: "pct", typ: 7, bar: 18, measure: "listening between 5 and 9 AM",
    value: (p) => TY.whPct(p, TY.span(0, 7), TY.span(5, 9)),
    line: (p) => `${fmtPct(TY.whPct(p, TY.span(0, 7), TY.span(5, 9)))} of your listening happened between 5 and 9 AM.` },
  { id: "nine5", family: "time", name: "Spreadsheet Serenader", what: "Music is the soundtrack to your workday.",
    unit: "pct", typ: 35, bar: 55, measure: "listening on weekdays, 9 to 5",
    value: (p) => TY.whPct(p, TY.span(0, 5), TY.span(9, 17)),
    line: (p) => `${fmtPct(TY.whPct(p, TY.span(0, 5), TY.span(9, 17)))} of your listening was on weekdays between 9 and 5.` },
  { id: "commuter", family: "time", name: "Traffic Jammer", what: "Your listening peaks on the way there and back.",
    unit: "pct", typ: 15, bar: 28, measure: "listening in weekday rush hours",
    value: (p) => TY.whPct(p, TY.span(0, 5), [7, 8, 17, 18]),
    line: (p) => `${fmtPct(TY.whPct(p, TY.span(0, 5), [7, 8, 17, 18]))} of your listening was in weekday rush hours (7–9 AM, 5–7 PM).` },

  { id: "lunch", family: "time", name: "Lunch Break DJ", what: "Midday is music time.",
    unit: "pct", typ: 9, bar: 17, measure: "listening on weekdays, noon to 2 PM",
    value: (p) => TY.whPct(p, TY.span(0, 5), [12, 13]),
    line: (p) => `${fmtPct(TY.whPct(p, TY.span(0, 5), [12, 13]))} of your listening happened over weekday lunch, noon to 2 PM.` },

  /* --- rhythm of the year --- */
  { id: "sunday", family: "rhythm", name: "Sunday Scaries Survivor", what: "Sunday is your big music day.",
    unit: "pct", typ: 14, bar: 22, measure: "listening on Sundays",
    value: (p) => TY.whPct(p, [6], TY.span(0, 24)),
    line: (p) => `${fmtPct(TY.whPct(p, [6], TY.span(0, 24)))} of your listening fell on Sundays; an even week would be 14%.` },
  { id: "festive", family: "season", name: "Festive Overachiever", what: "December turns everything up.",
    unit: "pct", typ: 8.5, bar: 14, measure: "of your year's listening in December",
    value: (p) => TY.monthPct(p, ["12"]),
    line: (p) => `${fmtPct(TY.monthPct(p, ["12"]))} of your year's listening happened in December; an even year would be 8%.` },
  { id: "ritual", family: "rhythm", name: "Daily Dose", what: "Music is part of almost every day.",
    unit: "pct", typ: 75, bar: 97, measure: "days with music",
    value: (p) => (100 * (p.days_listened || 0)) / Math.max(1, p.coverage?.days || 365),
    line: (p) => `You pressed play on ${fmt(p.days_listened)} of ${fmt(p.coverage?.days || 365)} days${p.streak?.days >= 14 ? `, ${fmt(p.streak.days)} in a row at best` : ""}.` },
  { id: "weekend", family: "rhythm", name: "Weekend Headliner", what: "Saturdays and Sundays are when the music really happens.",
    unit: "pct", typ: 29, bar: 40, measure: "listening on weekends",
    value: (p) => TY.whPct(p, [5, 6], TY.span(0, 24)),
    line: (p) => `${fmtPct(TY.whPct(p, [5, 6], TY.span(0, 24)))} of your listening fell on weekends; an even week would be 29%.` },
  { id: "seasonal", family: "season", name: "Hibernator", what: "Your listening rises and falls with the months.",
    unit: "x", typ: 1.8, bar: 3.5, measure: "busiest month vs quietest",
    value: (p) => { const ms = TY.months(p); if (ms.length < 10) return null; const v = ms.map((m) => m.minutes); return Math.max(...v) / Math.max(1, Math.min(...v)); },
    line: (p) => {
      const ms = TY.months(p), hi = ms.reduce((a, b) => (b.minutes > a.minutes ? b : a)), lo = ms.reduce((a, b) => (b.minutes < a.minutes ? b : a));
      return `You listened ${fmt(hi.minutes / lo.minutes, 1)}× more in ${TY.monthName(hi)} than in ${TY.monthName(lo)}.`;
    } },
  { id: "metronome", family: "rhythm", name: "Human Metronome", what: "About the same amount of music, day after day.",
    unit: "cv", typ: 0.75, bar: 0.4, measure: "how even your days are",
    value: (p) => TY.cv(TY.daily(p)),
    line: (p) => { const d = TY.daily(p); return `On most days you listened between ${fmt(TY.pct(d, 0.25))} and ${fmt(TY.pct(d, 0.75))} minutes.`; } },

  /* --- intensity --- */
  { id: "streak", family: "intensity", name: "Streak Freak", what: "Day after day after day, without a break.",
    unit: "days", typ: 30, bar: 120, measure: "longest run of days with music",
    value: (p) => p.streak?.days,
    line: (p) => `You listened ${fmt(p.streak.days)} days in a row, from ${fmtDate(p.streak.start, { month: "short", day: "numeric" })} to ${fmtDate(p.streak.end, { month: "short", day: "numeric" })}.` },
  { id: "volume", family: "intensity", name: "Volume Knob Breaker", what: "You listened way more than the year before.",
    unit: "signed", typ: 0, bar: 50, measure: "change from last year",
    value: (p) => { const v = p.vs_last_year; return v && v.change_pct != null && (!p.coverage?.partial || v.same_window) ? v.change_pct : null; },
    line: (p) => { const c = p.vs_last_year.change_pct; return `You listened ${fmtPct(Math.abs(c))} ${c >= 0 ? "more" : "less"} than in ${TY.vsLabel(p.vs_last_year)}.`; } },
  { id: "marathon", family: "intensity", name: "Session Legend", what: "You listen in long, unbroken stretches.",
    unit: "min", typ: 25, bar: 60, measure: "average session",
    value: (p) => p.sessions?.avg_minutes,
    line: (p) => `Your average listening session ran ${fmt(p.sessions.avg_minutes)} minutes, and your longest ${fmt(p.sessions.longest?.minutes || 0)}.` },
  { id: "binger", family: "intensity", name: "Feast or Famine", what: "Quiet days, then huge ones.",
    unit: "cv", typ: 0.75, bar: 1.2, measure: "how uneven your days are",
    value: (p) => TY.cv(TY.daily(p)),
    line: (p) => `Your biggest day had ${fmt(p.biggest_day.minutes)} minutes, ${fmt(p.biggest_day.minutes / Math.max(1, p.biggest_day.avg_day_minutes), 1)}× a normal day.` },

  /* --- how you steer --- */
  { id: "restless", family: "control", name: "Skip Happy", what: "You skip a lot, hunting for the right song.",
    unit: "pct", typ: 25, bar: 45, measure: "songs skipped",
    value: (p) => p.skip_rate,
    line: (p) => `You skipped ${fmtPct(p.skip_rate)} of the songs you started.` },
  { id: "shuffle", family: "control", name: "Chaos Agent", what: "You let shuffle decide.",
    unit: "pct", typ: 40, bar: 75, measure: "plays on shuffle",
    value: (p) => p.shuffle_rate,
    line: (p) => `${fmtPct(p.shuffle_rate)} of your plays were on shuffle.` },
  { id: "curator", family: "control", name: "Personal DJ", what: "You pick songs by hand instead of letting them play on.",
    unit: "pct", typ: 10, bar: 30, measure: "songs you started by tapping them",
    value: (p) => (p.reason_start ? TY.share(p.reason_start, (k) => k === "clickrow") : null),
    line: (p) => `You picked ${fmtPct(TY.share(p.reason_start, (k) => k === "clickrow"))} of your songs yourself, by tapping them.` },
  { id: "secret", family: "control", name: "Guilty Pleasure Smuggler", what: "Some listening stays off the record.",
    unit: "pct", typ: 1, bar: 8, measure: "streams in private sessions",
    value: (p) => p.incognito_rate,
    line: (p) => `${fmtPct(p.incognito_rate)} of your streams were in private sessions.` },

  /* --- format --- */
  { id: "diver", family: "format", name: "Album Purist", what: "You play whole albums, not just the hits.",
    unit: "n", typ: 3, bar: 15, measure: "times through a whole album",
    // 0 when none of your top albums was played wide enough to count
    value: (p) => (p.top_albums?.length ? TY.album(p)?.l.full ?? 0 : null),
    line: (p) => {
      const x = TY.album(p);
      if (!x) return "None of your top albums was played widely enough to count as heard the whole way through.";
      const { a, l } = x;
      return l.total
        ? `You played ${a.tracks_played >= l.total ? `all ${fmt(l.total)}` : `${fmt(a.tracks_played)} of the ${fmt(l.total)}`} songs on ${a.name}, enough to get through it about ${fmt(l.full)} times.`
        : `You played ${fmt(a.tracks_played)} songs from ${a.name}, enough to get through it about ${fmt(l.full)} times.`;
    } },
  { id: "podcast", family: "format", name: "Talk Radio Head", what: "Plenty of talking between the songs.",
    unit: "pct", typ: 5, bar: 30, measure: "time on podcasts",
    value: (p) => (100 * (p.minutes_by_content?.podcast || 0)) / Math.max(1, p.minutes),
    line: (p) => `${fmtPct(100 * p.minutes_by_content.podcast / p.minutes)} of your time went to podcasts: ${fmt(p.minutes_by_content.podcast)} minutes.` },
  { id: "longform", family: "format", name: "Seven-Minute Survivor", what: "Your favourite songs take their time.",
    unit: "min", typ: 3.7, bar: 5.5, measure: "average length of your top songs",
    value: (p) => TY.topTrackLen(p),
    line: (p) => `Your most-played songs average ${fmt(TY.topTrackLen(p), 1)} minutes each.` },

  /* --- taste --- */
  { id: "underground", family: "taste", name: "Gatekeeper", what: "You love artists most people haven't found.",
    unit: "fans", typ: Math.log10(2e6), bar: Math.log10(1e5), measure: "fans of the artists behind half your listening",
    value: (p) => { const r = rarity(p); return r?.medianFans ? Math.log10(r.medianFans) : null; },
    line: (p) => `Half your listening went to artists with fewer than ${roundFans(rarity(p).medianFans)} fans.` },
  { id: "charts", family: "taste", name: "Radio Friendly", what: "Your favourites are everyone's favourites.",
    unit: "fans", typ: Math.log10(2e6), bar: Math.log10(1.5e7), measure: "fans of the artists behind half your listening",
    value: (p) => { const r = rarity(p); return r?.medianFans ? Math.log10(r.medianFans) : null; },
    line: (p) => `Half your listening went to artists with more than ${roundFans(rarity(p).medianFans)} fans.` },
  { id: "polyglot", family: "taste", name: "Lost in Translation", what: "Your music crosses languages.",
    unit: "pct", typ: 5, bar: 25, measure: "top artists in your second writing system",
    value: (p) => TY.scripts(p)[1]?.[1] || 0,
    line: (p) => {
      const sc = TY.scripts(p).filter(([, v]) => v >= 10);
      return `Your top artists are written in ${sc.map(([k, v]) => `${k === "Latin" ? "the Latin alphabet" : k} (${fmtPct(v)})`).join(", ").replace(/, ([^,]*)$/, " and $1")}.`;
    } },

  /* --- where --- */
  { id: "globe", family: "place", name: "Frequent Flyer", what: "Your music travels with you.",
    unit: "days", typ: 3, bar: 30, measure: "days listening abroad",
    value: (p) => (p.travel ? TY.daysAway(p) : null),
    line: (p) => {
      const st = p.travel.stays || [], cs = [...new Set(st.map((x) => x.country))];
      if (!st.length) return "No trips abroad showed up in your listening.";
      return `You listened from ${cs.length === 1 ? countryName(cs[0]) : `${cs.length} countries`} on ${plural(st.length, "trip")}, ${plural(TY.daysAway(p), "day")} in all.`;
    } },
  { id: "offline", family: "place", name: "Airplane Mode", what: "You download and go.",
    unit: "pct", typ: 5, bar: 25, measure: "plays offline",
    value: (p) => p.offline_rate,
    line: (p) => `${fmtPct(p.offline_rate)} of your plays were offline.` },
  { id: "host", family: "place", name: "Neighbour Annoyer", what: "Your music fills the room.",
    unit: "pct", typ: 5, bar: 30, measure: "time on speakers and TVs",
    value: (p) => (p.devices ? TY.share(p.devices, (k) => k === "Speakers" || k === "TV & cast") : null),
    line: (p) => `${fmtPct(TY.share(p.devices, (k) => k === "Speakers" || k === "TV & cast"))} of your listening went through speakers and TVs.` },
  { id: "road", family: "place", name: "Dashboard Diva", what: "The car is your concert hall.",
    unit: "pct", typ: 2, bar: 15, measure: "time in the car",
    value: (p) => (p.devices ? TY.share(p.devices, (k) => k === "Car") : null),
    line: (p) => `${fmtPct(TY.share(p.devices, (k) => k === "Car"))} of your listening happened in the car.` },
  { id: "hopper", family: "place", name: "Device Juggler", what: "Phone, laptop, speaker: you use them all.",
    unit: "n", typ: 2, bar: 4, measure: "devices with 10%+ of your time",
    value: (p) => (p.devices ? TY.bigDevices(p).length : null),
    line: (p) => `You split your listening across ${TY.bigDevices(p).join(", ").replace(/, ([^,]*)$/, " and $1")}.` },
];

/* Characters: who you are, from the traits you stand out on. Each has a few
 * signature traits; the best match is the one whose two strongest signature
 * traits score highest together. */
const CHARACTERS = [
  { id: "romantic", name: "The Midnight Romantic", traits: ["night", "replayer", "superfan", "secret"],
    what: "Late nights, one voice, the same song again. You don't just listen, you fall for things." },
  { id: "digger", name: "The Crate Digger", traits: ["explorer", "underground", "widenet", "curator", "magpie"],
    what: "Always hunting, rarely settling. You find artists before anyone else does." },
  { id: "time", name: "The Time Traveller", traits: ["nostalgic", "oldflame", "habit"],
    what: "Your music has history. Old favourites keep coming back, and they never really left." },
  { id: "jetset", name: "The Jet-Setter", traits: ["globe", "offline", "polyglot"],
    what: "Your music has a passport. It goes where you go, in more than one language." },
  { id: "worker", name: "The Office Soundtracker", traits: ["nine5", "commuter", "metronome", "podcast", "lunch"],
    what: "Music runs on your schedule: the commute, the desk, the steady hum of the workday." },
  { id: "devotee", name: "The Devotee", traits: ["superfan", "loyalist", "diver"],
    what: "When you love an artist, you go all in: whole albums, not just the hits." },
  { id: "keeper", name: "The Ritual Keeper", traits: ["ritual", "metronome", "early", "habit", "streak"],
    what: "Same time, same place, every day. Music is a ritual for you, not a mood." },
  { id: "host", name: "The Life of the Party", traits: ["host", "weekend", "binger", "shuffle", "sunday"],
    what: "Your music is for sharing: big speakers, big weekends, big days." },
  { id: "deep", name: "The Deep Listener", traits: ["diver", "longform", "marathon"],
    what: "You give music your full attention: whole albums, long songs, long sessions." },
  { id: "surfer", name: "The Channel Surfer", traits: ["restless", "shuffle", "widenet", "hopper", "magpie"],
    what: "Next, next, next. There's always something better one skip away." },
  { id: "nightshift", name: "The Night Shift", traits: ["night", "marathon", "binger"],
    what: "When everyone else stops, you keep going: long, late, all-in sessions." },
  { id: "road", name: "The Road Warrior", traits: ["road", "commuter", "offline"],
    what: "Windows down, downloads ready. Your music lives on the move." },
  { id: "storyteller", name: "The Storyteller", traits: ["podcast", "longform", "marathon"],
    what: "You like things that take their time: long songs, long shows, long listens." },
  { id: "wanderer", name: "The World Wanderer", traits: ["polyglot", "explorer", "underground"],
    what: "Your ears cross borders. Your favourites come from all over, and few people know them yet." },
  { id: "pulse", name: "The Pop Pulse", traits: ["charts", "latebloom", "shuffle"],
    what: "You're tuned in to what's big right now, and you catch the new hits as they land." },
  { id: "early", name: "The Early Riser", traits: ["early", "ritual", "nine5"],
    what: "Music gets you up and gets you going, morning after morning." },
  { id: "seasons", name: "The Seasonal Soul", traits: ["seasonal", "binger", "latebloom", "festive", "volume"],
    what: "Your listening comes in waves: huge stretches, then quiet ones." },
];
const ALL_ROUNDER = { id: "allround", name: "The All-Rounder", traits: [],
  what: "No single habit defines you. You listen a bit of every way, which is rarer than it sounds." };

// one period's trait scores, in ARCHETYPES order (cached per period)
const TY_CACHE = new WeakMap();
function scoreYear(p) {
  if (TY_CACHE.has(p)) return TY_CACHE.get(p);
  const res = ARCHETYPES.map((a) => {
    let v = null;
    try { v = a.value(p); } catch (e) { v = null; }
    if (v == null || !Number.isFinite(v)) return { ...a, v: null, strength: -1, text: "" };
    let text = "";
    try { text = a.line(p); } catch (e) { return { ...a, v: null, strength: -1, text: "" }; }
    return { ...a, v, strength: Math.min((v - a.typ) / (a.bar - a.typ), 3), text };
  });
  TY_CACHE.set(p, res);
  return res;
}

function withYear(y, fn) { const old = R.year; R.year = String(y); try { return fn(); } finally { R.year = old; } }

// every trait with its score, most stand-out first. All time is the average
// of your full years (weighted by minutes), because lifetime totals would
// make anything that adds up over time look extreme; its line quotes the
// year you were most like that.
function archetypes(p) {
  let res;
  if (R.year === "all" && R.data.per_year) {
    const per = Object.entries(R.data.per_year)
      .filter(([, q]) => q && !q.coverage?.partial && q.minutes > 0)
      .map(([y, q]) => ({ y, q, r: withYear(y, () => scoreYear(q)) }));
    res = per.length ? ARCHETYPES.map((a, i) => {
      const ok = per.filter((x) => x.r[i].v != null);
      if (ok.length < Math.ceil(per.length / 2)) return { ...a, v: null, strength: -1, text: "" };
      const w = ok.reduce((n, x) => n + x.q.minutes, 0) || 1;
      const avg = (f) => ok.reduce((n, x) => n + f(x.r[i]) * x.q.minutes, 0) / w;
      const top = ok.reduce((b, x) => (x.r[i].strength > b.r[i].strength ? x : b));
      return { ...a, v: avg((r) => r.v), strength: avg((r) => r.strength), text: `Most of all in ${top.y}: ${top.r[i].text}`, avgYear: true };
    }) : scoreYear(p);
  } else res = scoreYear(p);
  return [...res].sort((a, b) => b.strength - a.strength);
}

const STANDOUT = 1, LEANING = 0.5;

// a varied pick of your stand-out traits: at most `perFamily` of a kind
function pickTypes(p, n, perFamily = 1, min = STANDOUT) {
  const out = [], used = {};
  for (const t of archetypes(p)) {
    if (t.strength < min) break;
    if ((used[t.family] || 0) >= perFamily) continue;
    used[t.family] = (used[t.family] || 0) + 1;
    out.push(t);
    if (out.length >= n) break;
  }
  return out;
}

// who you are: the character, and the traits that make it (signature first).
// A character needs two of its signature traits (one stand-out, one at
// least leaning); only if none qualifies does a single stand-out decide.
function character(p) {
  const ts = archetypes(p), by = Object.fromEntries(ts.map((t) => [t.id, t]));
  let best = null, single = null;
  for (const c of CHARACTERS) {
    const sig = c.traits.map((id) => by[id]).filter((t) => t && t.strength >= LEANING).sort((a, b) => b.strength - a.strength);
    if (!sig.length || sig[0].strength < STANDOUT) continue;
    if (sig.length >= 2) {
      const score = sig[0].strength + sig[1].strength;
      if (!best || score > best.score) best = { c, score, sig };
    } else if (!single || sig[0].strength > single.score) single = { c, score: sig[0].strength, sig };
  }
  best = best || single;
  const traits = [], seen = new Set();
  const add = (t) => { if (t && !seen.has(t.id) && traits.length < 3) { seen.add(t.id); traits.push(t); } };
  if (best) { best.sig.slice(0, 2).forEach(add); best.sig.filter((t) => t.strength >= STANDOUT).forEach(add); }
  pickTypes(p, 6).forEach((t) => add(by[t.id]));
  return { ...(best ? best.c : ALL_ROUNDER), traits, all: ts };
}

/* ---------- boot ---------- */

async function loadData() {
  const [s, a] = await Promise.all([fetch("/api/stats"), fetch("/api/artwork")]);
  if (!s.ok) {
    const j = await s.json().catch(() => ({}));
    const e = new Error(s.status === 404 ? "No listening history has been imported yet." : j.error || j.detail || "Couldn't load stats");
    if (s.status === 404) e.code = "no_stats";
    throw e;
  }
  R.data = await s.json();
  try { R.art = await a.json(); } catch (e) { R.art = {}; }
  const years = R.data.meta.years.map(String);
  localStorage.removeItem("rewrap-year");  // older versions reopened the last year viewed
  R.year = years[years.length - 1];         // always open on the most recent year
}
