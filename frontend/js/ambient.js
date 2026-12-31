/* Rewrapped — generated ambient beds, for scenes without a song and for songs
 * without a preview. Everything is synthesised with Web Audio: no files.
 *
 * Each bed: Ambients[id] = { name, about, vol, start(ctx, dest) -> { bus, stop(secs) } }
 * `bus` is the bed's output gain (ramped to `vol` on start), so callers can
 * pause it by ramping that gain. The story takes turns between them. */
const Ambients = (() => {
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const rnd = (a, b) => a + Math.random() * (b - a);

  function ramp(param, v, secs, ctx) {
    const t = ctx.currentTime;
    param.cancelScheduledValues(t); param.setValueAtTime(param.value, t); param.linearRampToValueAtTime(v, t + secs);
  }

  const rooms = new Map();
  function room(ctx, secs, curve = 3.2) {  // a soft diffuse room, made once per length
    const id = secs + ":" + curve;
    if (rooms.has(id)) return rooms.get(id);
    const len = Math.floor(ctx.sampleRate * secs), b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, curve);
    }
    rooms.set(id, b);
    return b;
  }

  let noise = null;
  function noiseBuf(ctx) {  // 4 s of pinkish noise, looped where needed
    if (noise) return noise;
    const len = ctx.sampleRate * 4, b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
    return (noise = b);
  }

  // voices -> lowpass -> dry + room -> bus -> dest
  function bed(ctx, dest, { lp = 2000, wet = 0.5, roomSecs = 2.6 } = {}) {
    const bus = ctx.createGain(); bus.gain.value = 0;
    const voices = ctx.createGain();
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = lp; f.Q.value = 0.3;
    const rv = ctx.createConvolver(); rv.buffer = room(ctx, roomSecs);
    const w = ctx.createGain(); w.gain.value = wet;
    voices.connect(f); f.connect(bus); f.connect(rv); rv.connect(w); w.connect(bus);
    bus.connect(dest);
    return { voices, bus, f, extra: [] };
  }

  // schedules `step(t)` ahead of time; step returns seconds until the next call
  function run(ctx, b, vol, step, ahead = 4) {
    let next = ctx.currentTime + 0.08;
    const pump = () => { while (next < ctx.currentTime + ahead) next += step(next); };
    pump();
    const timer = setInterval(pump, 400);
    ramp(b.bus.gain, vol, 2.5, ctx);
    return {
      bus: b.bus,
      stop(secs = 1.2) {
        clearInterval(timer);
        ramp(b.bus.gain, 0, secs, ctx);
        setTimeout(() => { b.extra.forEach((n) => { try { n.stop(); } catch (e) { /* done */ } }); b.bus.disconnect(); }, secs * 1000 + 600);
      },
    };
  }

  function tone(ctx, out, t, freq, { type = "sine", amp = 0.05, a = 0.02, hold = 1, r = 1.5, detune = 0 } = {}) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + a);
    g.gain.setValueAtTime(amp, t + a + hold); g.gain.linearRampToValueAtTime(0, t + a + hold + r);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + a + hold + r + 0.05);
  }

  function pluck(ctx, out, t, freq, amp, decay) {  // struck tone: fast attack, exponential fade
    for (const [mult, a, d] of [[1, amp, decay], [2, amp * 0.18, decay * 0.4], [4.01, amp * 0.08, decay * 0.25]]) {
      const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = freq * mult;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + d + 0.05);
    }
  }

  function burst(ctx, out, t, len, freq, q, amp) {  // a short filtered noise tick
    const s = ctx.createBufferSource(); s.buffer = noiseBuf(ctx);
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = freq; bp.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(bp); bp.connect(g); g.connect(out);
    s.start(t, Math.random() * 3); s.stop(t + len + 0.02);
  }

  function loopNoise(ctx, b, { lp, hp, amp }) {  // a constant bed of noise
    const s = ctx.createBufferSource(); s.buffer = noiseBuf(ctx); s.loop = true;
    const l = ctx.createBiquadFilter(); l.type = "lowpass"; l.frequency.value = lp;
    const h = ctx.createBiquadFilter(); h.type = "highpass"; h.frequency.value = hp;
    const g = ctx.createGain(); g.gain.value = amp;
    s.connect(h); h.connect(l); l.connect(g); g.connect(b.bus);
    s.start(); b.extra.push(s);
  }

  return {
    /* late-night lo-fi keys, with vinyl crackle */
    keys: {
      name: "Late-night keys",
      about: "Lazy lo-fi electric piano (Dm9, G9, Cmaj9, Am9) with a soft bass and vinyl crackle. No drums.",
      vol: 0.6,
      start(ctx, dest) {
        const b = bed(ctx, dest, { lp: 2300, wet: 0.35, roomSecs: 2 });
        loopNoise(ctx, b, { lp: 5000, hp: 1500, amp: 0.008 });  // tape hiss
        const trem = ctx.createGain(); trem.gain.value = 1;
        const lfo = ctx.createOscillator(); lfo.frequency.value = 4.2;
        const depth = ctx.createGain(); depth.gain.value = 0.12;
        lfo.connect(depth); depth.connect(trem.gain); lfo.start(); b.extra.push(lfo);
        const keysIn = ctx.createGain(); keysIn.connect(trem); trem.connect(b.voices);
        const CH = [[50, [53, 57, 60, 64]], [43, [53, 57, 59, 64]], [48, [52, 55, 59, 62]], [45, [55, 59, 60, 64]]];
        const beat = 60 / 72;
        let i = 0;
        const ep = (t, m, amp, len) => {
          pluck(ctx, keysIn, t, hz(m), amp, len);
          tone(ctx, keysIn, t, hz(m), { amp: amp * 0.35, a: 0.01, hold: len * 0.4, r: len * 0.6 });
        };
        return run(ctx, b, this.vol, (t) => {
          const [root, notes] = CH[i++ % CH.length];
          // two bars per chord: a hit on 1, a softer swung push on the "and" of 2, again in bar 2
          for (const bar of [0, 4 * beat]) {
            notes.forEach((m, k) => ep(t + bar + k * 0.018, m, 0.026, 2.6));
            notes.slice(1).forEach((m) => ep(t + bar + beat * 1.66, m, 0.014, 1.2));
            tone(ctx, b.voices, t + bar, hz(root - 12), { amp: 0.07, a: 0.01, hold: beat * 1.4, r: 0.4 });
            tone(ctx, b.voices, t + bar + beat * 2, hz(root - 12 + (Math.random() < 0.5 ? 7 : 0)), { amp: 0.05, a: 0.01, hold: beat * 1.2, r: 0.4 });
          }
          for (let k = 0; k < 8; k++) burst(ctx, b.bus, t + Math.random() * 8 * beat, 0.006, rnd(1500, 4000), 1, rnd(0.03, 0.11));  // crackle
          return 8 * beat;
        }, 6);
      },
    },

    /* slow cinematic drift */
    drift: {
      name: "Night drift",
      about: "Wide, slowly breathing synth pads that swell and dim, with a low hum underneath. Cinematic, a bit dreamy.",
      vol: 0.58,
      start(ctx, dest) {
        const b = bed(ctx, dest, { lp: 900, wet: 0.55, roomSecs: 3.5 });
        const lfo = ctx.createOscillator(); lfo.frequency.value = 0.045;
        const sweep = ctx.createGain(); sweep.gain.value = 550;
        lfo.connect(sweep); sweep.connect(b.f.frequency); lfo.start(); b.extra.push(lfo);
        const CH = [[45, 52, 57, 59, 64], [41, 48, 52, 57, 59], [48, 55, 59, 64, 67], [43, 50, 55, 59, 64]];
        let i = 0;
        return run(ctx, b, this.vol, (t) => {
          const notes = CH[i++ % CH.length];
          notes.forEach((m) => {
            for (const det of [-8, 7]) tone(ctx, b.voices, t, hz(m), { type: "sawtooth", amp: 0.009, a: 3.5, hold: 4, r: 4, detune: det });
          });
          tone(ctx, b.voices, t, hz(notes[0] - 12), { amp: 0.05, a: 3, hold: 5, r: 3.5 });
          return 9;
        }, 10);
      },
    },

    /* waves */
    tide: {
      name: "Tide",
      about: "Slow ocean swells rolling in and out, with soft open chords that barely move. The calmest of the set.",
      vol: 0.62,
      start(ctx, dest) {
        const b = bed(ctx, dest, { lp: 1800, wet: 0.5, roomSecs: 3 });
        const PADS = [[50, 57, 64], [48, 55, 62], [46, 53, 60], [50, 57, 64, 69]];
        let i = 0, padAt = 0;
        return run(ctx, b, this.vol, (t) => {
          if (t >= padAt) {
            PADS[i++ % PADS.length].forEach((m) => {
              tone(ctx, b.voices, t, hz(m), { amp: 0.03, a: 4, hold: 8, r: 5 });
              tone(ctx, b.voices, t, hz(m), { type: "triangle", amp: 0.008, a: 4, hold: 8, r: 5, detune: 5 });
            });
            padAt = t + 14;
          }
          // one wave: noise that swells and brightens, then drains away
          const len = rnd(7, 11), peak = t + len * 0.42;
          const s = ctx.createBufferSource(); s.buffer = noiseBuf(ctx); s.loop = true;
          const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.Q.value = 0.4;
          f.frequency.setValueAtTime(250, t); f.frequency.exponentialRampToValueAtTime(rnd(1100, 1700), peak); f.frequency.exponentialRampToValueAtTime(220, t + len);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(rnd(0.09, 0.14), peak); g.gain.linearRampToValueAtTime(0, t + len);
          s.connect(f); f.connect(g); g.connect(b.bus);
          s.start(t, Math.random() * 3); s.stop(t + len + 0.1);
          return len * rnd(0.55, 0.7);  // waves overlap a little
        }, 12);
      },
    },
  };
})();
