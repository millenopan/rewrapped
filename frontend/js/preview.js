/* Rewrapped — song previews on the dashboard.
 *
 * Rest the pointer on a song, artist or album (or press and hold on a phone):
 * it starts to glow, and after HOLD ms its song fades in, soft and lo-fi, and
 * loops. An artist plays your top song by them; an album, your top song on it.
 * Move away and it fades out; come back and it picks up where it stopped.
 * Only Spotify's own previews are used. With none, the glow turns lavender and
 * the soft ambient pad plays instead. The header button turns all of it off.
 *
 * Uses the story's sound engine (Sound) for the lo-fi chain and levelling, but
 * has one deck of its own, made once, so nothing here touches the story. */
const Preview = {
  HOLD: 1000,
  FADE_IN: 2.6,   // seconds
  FADE_OUT: 0.9,
  SEL: ".toplist li, .rows .row, .moment, .pick, .phase, .month, .late-song, .trips li, .vs li, .chip",
  pos: {},        // track key -> seconds where it was left
  target: null, key: null, miss: false, timer: 0,
  deck: null,     // { el, n, gain, key }
  playing: null,  // "song" | "pad" | null
  touch: false,

  /* the song behind an element: a track as is, an artist's or album's top
   * song (the first of those with a preview) */
  songFor(el) { return this.songForKey(el.querySelector("[data-k]")?.dataset.k); },

  songForKey(k) {
    if (!k) return null;
    if (k.startsWith("t:")) return k;
    const lists = [period(), R.data.lifetime, ...Object.values(R.data.per_year)].filter(Boolean);
    const pickFirst = (keys) => keys.find((x) => Sound.has(x)) || keys[0] || null;
    if (k.startsWith("al:")) {
      for (const p of lists) {
        const al = (p.top_albums || []).find((x) => x.key === k);
        if (al && al.songs && al.songs.length) return pickFirst(al.songs.map((s) => s.key));
      }
      return null;
    }
    // an artist: their top song, else another song of theirs you played
    for (const p of lists) {
      for (const l of [p.top_artists, p.top_artists_plays, p.top_artists_minutes]) {
        const a = (l || []).find((x) => x.key === k);
        if (!a) continue;
        const keys = [a.top_track?.key];
        for (const q of lists) for (const tl of [q.top_tracks, q.top_tracks_plays, q.top_tracks_minutes]) {
          for (const t of tl || []) if (t.artist === a.name) keys.push(t.key);
        }
        return pickFirst([...new Set(keys.filter(Boolean))]);
      }
    }
    return null;
  },

  enter(el) {
    if (!Sound.on || S.open || el === this.target) return;
    this.leave();
    const key = this.songFor(el);
    if (!key) return;
    this.target = el; this.key = key; this.miss = !Sound.has(key);
    el.classList.add("pv-hold");
    el.classList.toggle("pv-miss", this.miss);
    // while the glow builds: download and level the clip (once sound is allowed), else just find its link
    if (!this.miss) navigator.userActivation?.hasBeenActive ? Sound.measure(key) : Sound.url(key);
    this.timer = setTimeout(() => this.start(), this.HOLD);
  },

  leave() {
    clearTimeout(this.timer);
    const el = this.target;
    if (!el) return;
    el.classList.remove("pv-hold", "pv-on", "pv-miss", "pv-wait");
    this.target = null;
    if (this.pinned) this.play(this.pinned);  // back to the open artist's song
    else this.quiet();
  },

  /* An artist's page is open: their song keeps playing (or starts now) until
   * the page closes. Songs hovered inside it take over for a while, then it returns. */
  pinned: null,
  pin(artistKey) {
    const key = this.songForKey(artistKey);
    this.pinned = key;
    if (!key || !Sound.on) return;
    const el = this.target;
    clearTimeout(this.timer);
    if (el) { el.classList.remove("pv-hold", "pv-on", "pv-miss", "pv-wait"); this.target = null; }
    if (!(this.playing === "song" && this.deck?.key === key)) this.play(key);
  },
  unpin(secs = this.FADE_OUT) {
    this.pinned = null;
    if (!this.target) this.quiet(secs);
  },

  // fade whatever is playing out, keeping the song's place
  quiet(secs = this.FADE_OUT) {
    if (this.playing === "pad") Sound.ambient(false);
    if (this.playing === "song" && this.deck) {
      const d = this.deck, key = d.key;
      this.fade(0, secs);
      clearTimeout(d.stopT);
      d.stopT = setTimeout(() => { if (d.vol === 0) { this.pos[key] = d.el.currentTime; d.el.pause(); } }, secs * 1000 + 80);
    }
    this.playing = null;
  },

  stop(ms = 300) { this.pinned = null; clearTimeout(this.timer); if (this.target) { this.leave(); } this.quiet(ms / 1000); },

  async start() {
    const el = this.target;
    if (!el || !el.isConnected || !Sound.on) return this.leave();
    // browsers only allow sound after the page has been clicked once
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
      el.classList.add("pv-wait");
      this.hint("Click anywhere once, then hold on a song to hear it.");
      return;
    }
    if (!Sound.audio()) return;
    // the pulse takes over only once the build has fully finished, so there is no snap
    const build = el.getAnimations().find((a) => a.animationName === "pv-build" && a.playState === "running");
    (build ? build.finished.catch(() => {}) : Promise.resolve()).then(() => { if (this.target === el) el.classList.add("pv-on"); });
    if (this.miss) { this.playing = "pad"; Sound.ambient(true); return; }
    this.play(this.key, el);
  },

  // play one song on the deck (or the pad when it has no preview); `el` is the item it belongs to, if any
  async play(key, el = null) {
    const still = () => (el ? this.target === el : !this.target && this.pinned === key);
    if (!Sound.on || !Sound.audio()) return;
    if (this.playing === "pad") Sound.ambient(false);
    const u = Sound.has(key) ? await Sound.url(key) : null;
    if (!still()) return;  // moved on meanwhile
    if (!u) { this.quiet(); this.playing = "pad"; Sound.ambient(true); return; }
    const d = this.ensureDeck();
    if (!d) return;
    clearTimeout(d.stopT);
    if (d.key !== key) {
      if (d.key && !d.el.paused) this.pos[d.key] = d.el.currentTime;
      d.key = key;
      d.el.src = Sound.src(u);  // the copy already downloaded, when there is one
      const at = this.pos[key] || 0;
      if (at) d.el.addEventListener("loadedmetadata", () => { d.el.currentTime = at; }, { once: true });
      const lv = Sound.level[key], level = d.n.level.gain;
      level.value = typeof lv === "number" ? lv : 1;
      if (typeof lv !== "number") Promise.resolve(Sound.measure(key)).then((g) => { if (d.key === key) Sound.ramp(level, g, 1.2); });
    }
    this.playing = "song";
    try { await d.el.play(); } catch (e) { this.playing = "pad"; Sound.ambient(true); return; }
    if (!still()) return this.target || this.pinned ? undefined : this.quiet();
    this.fade(Sound.LOFI.vol, this.FADE_IN);
  },

  ensureDeck() {
    if (this.deck) return this.deck;
    if (!Sound.audio()) return null;
    const el = new Audio();
    el.crossOrigin = "anonymous";
    el.loop = true;  // at the end it just goes round again, still soft
    const d = { el, key: null, vol: 0 };
    try { Sound.chain(d, el); Sound.shape(d, true, 0); } catch (e) { return null; }
    return (this.deck = d);
  },

  fade(vol, secs) {
    const d = this.deck;
    if (!d || !d.gain) return;
    d.vol = vol;
    Sound.ramp(d.gain.gain, vol, secs);
  },

  hint(text) {
    let t = $(".pv-toast");
    if (!t) { t = document.createElement("div"); t.className = "pv-toast"; t.setAttribute("role", "status"); document.body.append(t); }
    t.textContent = text;
    t.classList.add("show");
    clearTimeout(this.hintT);
    this.hintT = setTimeout(() => t.classList.remove("show"), 3200);
  },

  init() {
    renderSoundBtn();
    $("#dash-sound").addEventListener("click", () => Sound.toggle());
    const main = document.body;
    // mouse and pen: resting on an item
    main.addEventListener("pointerover", (e) => {
      if (e.pointerType === "touch") return;
      const el = e.target.closest?.(this.SEL);
      if (el) this.enter(el);
    });
    main.addEventListener("pointerout", (e) => {
      if (e.pointerType === "touch" || !this.target || !this.target.contains(e.target)) return;
      const to = e.relatedTarget;
      if (to && this.target.contains(to)) return;
      if (to && to.closest?.(this.SEL) === this.target) return;
      this.leave();
    });
    // touch: press and hold; a song that started keeps going until the next tap
    main.addEventListener("pointerdown", (e) => {
      if (this.target && this.target.classList.contains("pv-wait")) {  // this click unlocks sound
        this.target.classList.remove("pv-wait");
        this.start();
      }
      if (e.pointerType !== "touch") return;
      const el = e.target.closest?.(this.SEL);
      if (el !== this.target) this.leave();
      if (el) { this.touch = true; this.enter(el); }
    });
    const lift = (e) => {
      if (e.pointerType !== "touch" || !this.touch) return;
      this.touch = false;
      if (this.target && !this.target.classList.contains("pv-on")) this.leave();
    };
    main.addEventListener("pointerup", lift);
    main.addEventListener("pointercancel", (e) => { if (e.pointerType === "touch") { this.touch = false; this.leave(); } });
    main.addEventListener("contextmenu", (e) => { if (this.target && this.target.contains(e.target)) e.preventDefault(); });
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.stop(200); });
    document.addEventListener("keydown", (e) => {
      if (S.open || e.ctrlKey || e.metaKey || e.altKey || /input|textarea|select/i.test(e.target.tagName)) return;
      if (e.key === "m" || e.key === "M") Sound.toggle();
    });
  },
};

Preview.init();
