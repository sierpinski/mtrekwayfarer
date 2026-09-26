// Speech-to-text (captain's orders) and text-to-speech (VESTA and NPC voices), plus synthesized sound design.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = !!SR;
const words = s => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);

export class Voice {
  constructor(onCommand, onInterim, onState) {
    this.onCommand = onCommand; this.onInterim = onInterim; this.onState = onState;
    this.mode = 'ptt'; // 'ptt' | 'open'
    this.listening = false; this.want = false; this.pttHeld = false;
    this.speaking = null; this.queue = []; this.ttsOn = true; this.voices = [];
    this.onBargeIn = null;
    const load = () => { this.voices = speechSynthesis.getVoices(); };
    load(); if ('onvoiceschanged' in speechSynthesis) speechSynthesis.onvoiceschanged = load;
    if (!SR) return;
    const r = this.rec = new SR();
    r.lang = 'en-US'; r.interimResults = true; r.continuous = true; r.maxAlternatives = 1;
    r.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i], text = res[0].transcript.trim();
        // half-duplex guard: while a voice plays on open mic, ignore what sounds like our own speaker echo,
        // but anything that is clearly the captain talking over it interrupts playback
        if (this.speaking && this.mode === 'open' && !this.pttHeld) {
          if (this.isEcho(text)) continue;
          this.hush(); this.onBargeIn?.();
        }
        if (res.isFinal) this.onCommand(text, 'voice'); else interim += res[0].transcript;
      }
      this.onInterim(interim);
    };
    r.onstart = () => { this.listening = true; this.onState(true); };
    r.onend = () => { this.listening = false; this.onState(false); if (this.want) setTimeout(() => { try { r.start(); } catch { } }, 120); };
    r.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.want = false; this.onInterim('Microphone permission denied.'); } };
  }
  isEcho(text) {
    const heard = words(text); if (heard.length < 2) return true;
    const spoken = new Set(words(this.speaking?.text || ''));
    return heard.filter(w => spoken.has(w)).length / heard.length > 0.5;
  }
  start() { if (!this.rec) return; this.want = true; if (!this.listening) try { this.rec.start(); } catch { } }
  stop() { if (!this.rec) return; this.want = false; try { this.rec.stop(); } catch { } }
  // push-to-talk: the captain keying the mic silences whatever is playing
  pttDown() { this.pttHeld = true; this.hush(); this.start(); }
  pttUp() { this.pttHeld = false; if (this.mode === 'ptt') setTimeout(() => { if (!this.pttHeld) this.stop(); }, 700); }

  pickVoice(prefs) {
    for (const p of prefs) { const v = this.voices.find(v => v.name.includes(p)); if (v) return v; }
    return this.voices.find(v => v.lang?.startsWith('en')) || null;
  }
  // who: 'computer' | {faction, seed}
  speak(text, who = 'computer', onStart, onEnd, priority = 1) {
    if (!this.ttsOn || !window.speechSynthesis) { onStart?.(); setTimeout(() => onEnd?.(), Math.min(5000, 55 * text.length)); return; }
    if (this.pttHeld) return; // never talk over the captain
    if (priority >= 2) { speechSynthesis.cancel(); this.queue = []; this.speaking = null; }
    if (this.queue.length > 1) this.queue = this.queue.filter(q => q.priority >= 1).slice(-1); // keep chatter fresh
    this.queue.push({ text, who, onStart, onEnd, priority });
    if (!this.speaking) this._next();
  }
  _next() {
    const q = this.queue.shift(); if (!q) { this.speaking = null; return; }
    const u = new SpeechSynthesisUtterance(q.text);
    if (q.who === 'computer') {
      u.voice = this.pickVoice(['Aria', 'Jenny', 'Zira', 'Google UK English Female', 'Samantha', 'Female']); u.pitch = 1.05; u.rate = 1.12;
    } else {
      const f = q.who.faction, s = (q.who.seed || 0) % 100 / 100;
      const male = ['Guy', 'David', 'Mark', 'Google UK English Male', 'Daniel', 'Male'], fem = ['Jenny', 'Hazel', 'Susan', 'Google US English', 'Karen'];
      u.voice = this.pickVoice(s < 0.5 ? male : fem);
      u.pitch = { khoss: 0.35, ilithi: 1.7, sarn: 1.2, vael: 0.8, corsair: 0.7, hollow: 0.1, accord: 1 }[f] ?? 1;
      u.rate = ({ khoss: 0.95, ilithi: 0.9, sarn: 1.2, vael: 0.85, corsair: 1.08 }[f] ?? 1.05);
      u.pitch = Math.max(0, Math.min(2, u.pitch + (s - 0.5) * 0.3));
    }
    this.speaking = q;
    let ended = false;
    const done = () => { if (ended) return; ended = true; q.onEnd?.(); if (this.speaking === q) { this.speaking = null; setTimeout(() => { if (!this.speaking) this._next(); }, 60); } };
    q.done = done;
    u.onstart = () => q.onStart?.();
    u.onend = done; u.onerror = done;
    speechSynthesis.speak(u);
    setTimeout(done, 1500 + q.text.length * 100); // safety net for engines that never fire onend
  }
  // stop talking right now (new order, button press, mic keyed)
  hush() {
    this.queue = [];
    const q = this.speaking; this.speaking = null;
    try { if (q || speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel(); } catch { }
    q?.done?.();
  }
}

// ------------------------------------------------------------------ synthesized sound design
export class Sfx {
  constructor() { this.ctx = null; this.vol = 0.6; this.micLevel = 0; }
  init() {
    if (this.ctx) return;
    const c = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = c.createGain(); this.master.gain.value = this.vol;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp); comp.connect(c.destination);
    // reverb bus with a generated impulse response (a metal bridge, not a cathedral)
    this.verb = c.createConvolver(); const len = c.sampleRate * 1.6, ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
    this.verb.buffer = ir; this.verbGain = c.createGain(); this.verbGain.gain.value = 0.28; this.verb.connect(this.verbGain); this.verbGain.connect(this.master);
    this._ambience(); this._engine();
    this.chirpT = setInterval(() => { if (Math.random() < 0.5) this.play('ambient'); }, 9000);
  }
  _out(node, send = 0.3) { node.connect(this.master); if (send) { const g = this.ctx.createGain(); g.gain.value = send; node.connect(g); g.connect(this.verb); } }
  _env(src, t0, a, d, peak, send) { const g = this.ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + a); g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d); src.connect(g); this._out(g, send); return g; }
  _noiseBuf(len) { const b = this.ctx.createBuffer(1, this.ctx.sampleRate * len, this.ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; }
  _noise(len) { const s = this.ctx.createBufferSource(); if (!this.noiseBank) this.noiseBank = this._noiseBuf(4); s.buffer = this.noiseBank; s.loop = len > 4; return s; }
  tone(f, type, t0, dur, vol, { to, a = 0.005, send = 0.2, detune = 0 } = {}) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t0); o.detune.value = detune;
    if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    this._env(o, t0, a, dur, vol, send); o.start(t0); o.stop(t0 + a + dur + 0.05); return o;
  }
  noise(t0, dur, vol, { type = 'lowpass', f = 1000, to, q = 1, a = 0.005, send = 0.3 } = {}) {
    const n = this._noise(dur + a + 0.1), fl = this.ctx.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t0); fl.Q.value = q;
    if (to) fl.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    n.connect(fl); this._env(fl, t0, a, dur, vol, send); n.start(t0); return n;
  }
  _ambience() {
    const c = this.ctx, g = c.createGain(); g.gain.value = 0.05;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 160;
    for (const [fr, ty] of [[46, 'sawtooth'], [46.7, 'sawtooth'], [92, 'sine']]) { const o = c.createOscillator(); o.type = ty; o.frequency.value = fr; o.connect(f); o.start(); }
    const air = c.createBufferSource(); air.buffer = this._noiseBuf(4); air.loop = true; const af = c.createBiquadFilter(); af.type = 'bandpass'; af.frequency.value = 400; af.Q.value = 0.4;
    const ag = c.createGain(); ag.gain.value = 0.25; air.connect(af); af.connect(ag); ag.connect(f); air.start();
    f.connect(g); g.connect(this.master); this.amb = g;
  }
  _engine() {
    // soft futuristic drive: a sine pad (root, fifth, octave) with slow breathing, plus airy shimmer at warp
    const c = this.ctx;
    this.engF = c.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.frequency.value = 900; this.engF.Q.value = 0.3;
    this.engG = c.createGain(); this.engG.gain.value = 0;
    const breath = c.createGain(); breath.gain.value = 1;
    const lfo = c.createOscillator(), lfoG = c.createGain(); lfo.frequency.value = 0.18; lfoG.gain.value = 0.25; lfo.connect(lfoG); lfoG.connect(breath.gain); lfo.start();
    this.engO = [[1, 0.5, -4], [1, 0.5, 5], [1.5, 0.28, 2], [2, 0.14, -3]].map(([ratio, amp, detune]) => {
      const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = 110 * ratio; o.detune.value = detune; g.gain.value = amp;
      o.connect(g); g.connect(this.engF); o.start(); return { o, ratio };
    });
    this.engF.connect(breath); breath.connect(this.engG);
    const send = c.createGain(); send.gain.value = 0.5; this.engG.connect(this.master); this.engG.connect(send); send.connect(this.verb);
    // warp shimmer: high, quiet, slowly beating sines through the reverb
    this.warpG = c.createGain(); this.warpG.gain.value = 0;
    this.warpO = [880, 1318.5, 1760.6].map(f => { const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f; o.connect(this.warpG); o.start(); return o; });
    const air = c.createBufferSource(); air.buffer = this._noiseBuf(3); air.loop = true; this.warpF = c.createBiquadFilter(); this.warpF.type = 'bandpass'; this.warpF.frequency.value = 2500; this.warpF.Q.value = 0.7;
    const airG = c.createGain(); airG.gain.value = 0.25; air.connect(this.warpF); this.warpF.connect(airG); airG.connect(this.warpG); air.start();
    const ws = c.createGain(); ws.gain.value = 0.8; this.warpG.connect(ws); ws.connect(this.verb); this.warpG.connect(this.master);
  }
  // continuous engine voice: speed 0..1 of impulse, warp factor 0..9
  setEngine(speed, warp, alertRed) {
    if (!this.ctx) return; const t = this.ctx.currentTime, k = 0.6;
    const base = 98 + speed * 22 + warp * 4; // gentle pitch lift with speed
    for (const { o, ratio } of this.engO) o.frequency.setTargetAtTime(base * ratio, t, k);
    this.engF.frequency.setTargetAtTime(600 + speed * 700 + warp * 150, t, k);
    this.engG.gain.setTargetAtTime(0.012 + speed * 0.028 + (warp ? 0.01 : 0), t, k);
    this.warpG.gain.setTargetAtTime(warp ? 0.008 + warp * 0.0015 : 0, t, 0.8);
    this.warpF.frequency.setTargetAtTime(1800 + warp * 250, t, 0.8);
    this.amb.gain.setTargetAtTime(alertRed ? 0.06 : 0.04, t, 1);
  }
  play(kind, vol = 1) {
    if (!this.ctx) return; const t = this.ctx.currentTime, T = (f, ty, d, v, o) => this.tone(f, ty, t + (o?.at || 0), d, v * vol, o), N = (d, v, o) => this.noise(t + (o?.at || 0), d, v * vol, o);
    switch (kind) {
      case 'phaser': T(1100, 'sawtooth', 0.55, 0.12, { to: 700, send: 0.35 }); T(1108, 'sawtooth', 0.55, 0.1, { to: 690 }); T(2200, 'square', 0.4, 0.03, { to: 1400 }); N(0.5, 0.12, { type: 'bandpass', f: 3500, to: 2000, q: 2 }); break;
      case 'torp': T(70, 'sine', 0.25, 0.5, { to: 35, send: 0.4 }); T(300, 'square', 0.5, 0.07, { to: 1800, a: 0.02 }); N(0.6, 0.15, { type: 'bandpass', f: 400, to: 3000, q: 1.2, a: 0.02 }); break;
      case 'shieldhit': T(420, 'sine', 0.6, 0.25, { to: 180, send: 0.6 }); T(637, 'sine', 0.5, 0.12, { to: 250 }); N(0.35, 0.18, { type: 'highpass', f: 2500, to: 800 }); break;
      case 'hit': N(0.5, 0.5, { f: 1800, to: 120 }); T(60, 'sine', 0.4, 0.5, { to: 30 }); T(1900, 'triangle', 0.8, 0.04, { send: 0.7 }); break;
      case 'tboom': N(0.7, 0.4, { f: 900, to: 80 }); T(90, 'sine', 0.5, 0.3, { to: 35 }); break;
      case 'boom': N(2.2, 0.9, { f: 1600, to: 50, send: 0.5 }); T(80, 'sine', 1.6, 0.7, { to: 22 }); N(1.2, 0.2, { type: 'highpass', f: 3000, to: 900, at: 0.15 }); break;
      case 'alert': for (let i = 0; i < 3; i++) { T(440, 'sawtooth', 0.55, 0.12, { to: 880, at: i * 0.75, a: 0.05, send: 0.4 }); T(443, 'square', 0.55, 0.05, { to: 886, at: i * 0.75, a: 0.05 }); } break;
      case 'lock': T(1760, 'sine', 0.07, 0.12, { send: 0.1 }); T(2349, 'sine', 0.09, 0.12, { at: 0.08, send: 0.1 }); break;
      case 'click': T(2400, 'square', 0.025, 0.05, { send: 0 }); T(1200, 'sine', 0.05, 0.05, { send: 0 }); break;
      case 'beep': T(1320, 'sine', 0.12, 0.12); break;
      case 'chirp': T(880, 'sine', 0.06, 0.1); T(1320, 'sine', 0.08, 0.1, { at: 0.06 }); break;
      case 'confirm': T(1047, 'sine', 0.07, 0.12, { send: 0.15 }); T(1568, 'sine', 0.12, 0.1, { at: 0.07, send: 0.15 }); break;
      case 'error': T(220, 'square', 0.1, 0.07, { send: 0.1 }); T(196, 'square', 0.14, 0.07, { at: 0.12, send: 0.1 }); break;
      case 'micOn': T(660, 'sine', 0.06, 0.12, { send: 0.05 }); T(990, 'sine', 0.08, 0.12, { at: 0.06, send: 0.05 }); break;
      case 'micOff': T(990, 'sine', 0.06, 0.09, { send: 0.05 }); T(660, 'sine', 0.08, 0.09, { at: 0.06, send: 0.05 }); break;
      case 'hail': [660, 990, 1320].forEach((f, i) => T(f, 'sine', 0.18, 0.12, { at: i * 0.1, send: 0.3 })); N(0.35, 0.06, { type: 'bandpass', f: 2000, q: 0.8, at: 0.3 }); break;
      case 'commClose': T(1320, 'sine', 0.1, 0.1); T(660, 'sine', 0.14, 0.1, { at: 0.08 }); N(0.12, 0.05, { type: 'bandpass', f: 2500, at: 0.05 }); break;
      case 'warp': N(2.4, 0.16, { type: 'bandpass', f: 300, to: 3000, q: 1, a: 0.6, send: 0.6 }); T(220, 'sine', 1.6, 0.08, { to: 880, a: 0.4, send: 0.7 }); T(330, 'sine', 1.6, 0.05, { to: 1320, a: 0.5, send: 0.7 }); T(55, 'sine', 1.4, 0.25, { at: 1.0, to: 35 }); break;
      case 'warpOut': N(1.4, 0.12, { type: 'bandpass', f: 2500, to: 300, q: 1, send: 0.6 }); T(880, 'sine', 1.2, 0.06, { to: 220, send: 0.7 }); break;
      case 'dock': N(0.25, 0.5, { f: 600, to: 100 }); T(110, 'square', 0.3, 0.12, { to: 70, send: 0.6 }); T(1400, 'triangle', 0.6, 0.04, { at: 0.05, send: 0.8 }); break;
      case 'loot': [1047, 1319, 1568, 2093].forEach((f, i) => T(f, 'sine', 0.2, 0.09, { at: i * 0.06, send: 0.4 })); break;
      case 'warn': T(880, 'square', 0.12, 0.08); T(880, 'square', 0.12, 0.08, { at: 0.25 }); break;
      case 'ambient': { const f = [1760, 2093, 2637, 3136][Math.random() * 4 | 0]; T(f, 'sine', 0.05, 0.015, { send: 0.6 }); T(f * 1.26, 'sine', 0.05, 0.012, { at: 0.07, send: 0.6 }); break; }
    }
  }
  // live microphone level for the listening indicator (separate capture; the speech engine has its own)
  async startMicMeter() {
    if (this.analyser || !navigator.mediaDevices?.getUserMedia || !this.ctx) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } });
      const src = this.ctx.createMediaStreamSource(stream); this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 512; src.connect(this.analyser);
      this.micBuf = new Uint8Array(this.analyser.fftSize);
    } catch { }
  }
  level() {
    if (!this.analyser) return 0; this.analyser.getByteTimeDomainData(this.micBuf);
    let s = 0; for (const v of this.micBuf) s += (v - 128) ** 2; return Math.min(1, Math.sqrt(s / this.micBuf.length) / 40);
  }
}
