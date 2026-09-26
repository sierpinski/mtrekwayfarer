// Speech-to-text (captain's orders) and text-to-speech (ship computer VESTA and NPC voices).
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = !!SR;

export class Voice {
  constructor(onCommand, onInterim, onState) {
    this.onCommand = onCommand; this.onInterim = onInterim; this.onState = onState;
    this.mode = 'ptt'; // 'ptt' | 'open'
    this.listening = false; this.want = false;
    this.speaking = null; // {who} currently speaking
    this.queue = [];
    this.ttsOn = true;
    this.voices = [];
    const load = () => { this.voices = speechSynthesis.getVoices(); };
    load(); if ('onvoiceschanged' in speechSynthesis) speechSynthesis.onvoiceschanged = load;
    if (!SR) return;
    const r = this.rec = new SR();
    r.lang = 'en-US'; r.interimResults = true; r.continuous = true; r.maxAlternatives = 1;
    r.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) this.onCommand(res[0].transcript.trim(), 'voice');
        else interim += res[0].transcript;
      }
      this.onInterim(interim);
    };
    r.onstart = () => { this.listening = true; this.onState(true); };
    r.onend = () => { this.listening = false; this.onState(false); if (this.want) setTimeout(() => { try { r.start(); } catch { } }, 150); };
    r.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.want = false; this.onInterim('Microphone permission denied.'); } };
  }
  start() { if (!this.rec) return; this.want = true; if (!this.listening) try { this.rec.start(); } catch { } }
  stop() { if (!this.rec) return; this.want = false; try { this.rec.stop(); } catch { } }
  // push-to-talk: stop after a short grace so the final result arrives
  pttUp() { if (this.mode === 'ptt') setTimeout(() => this.stop(), 600); }

  pickVoice(prefs) {
    for (const p of prefs) { const v = this.voices.find(v => v.name.includes(p)); if (v) return v; }
    return this.voices.find(v => v.lang?.startsWith('en')) || null;
  }
  // who: 'computer' | {faction, seed}
  speak(text, who = 'computer', onStart, onEnd, priority = 1) {
    if (!this.ttsOn || !window.speechSynthesis) { onStart?.(); setTimeout(() => onEnd?.(), Math.min(6000, 60 * text.length)); return; }
    if (priority >= 2) { speechSynthesis.cancel(); this.queue = []; }
    // drop stale low-priority chatter
    if (this.queue.length > 2) this.queue = this.queue.filter(q => q.priority >= 1).slice(-2);
    this.queue.push({ text, who, onStart, onEnd, priority });
    if (!speechSynthesis.speaking && !this.speaking) this._next();
  }
  _next() {
    const q = this.queue.shift(); if (!q) { this.speaking = null; return; }
    const u = new SpeechSynthesisUtterance(q.text);
    if (q.who === 'computer') {
      u.voice = this.pickVoice(['Aria', 'Jenny', 'Zira', 'Google UK English Female', 'Samantha', 'Female']); u.pitch = 1.05; u.rate = 1.08;
    } else {
      const f = q.who.faction, s = (q.who.seed || 0) % 100 / 100;
      const male = ['Guy', 'David', 'Mark', 'Google UK English Male', 'Daniel', 'Male'], fem = ['Jenny', 'Hazel', 'Susan', 'Google US English', 'Karen'];
      u.voice = this.pickVoice(s < 0.5 ? male : fem);
      u.pitch = { khoss: 0.35, ilithi: 1.7, sarn: 1.2, vael: 0.8, corsair: 0.7, hollow: 0.1, accord: 1 }[f] ?? 1;
      u.rate = { khoss: 0.92, ilithi: 0.85, sarn: 1.2, vael: 0.8, corsair: 1.05 }[f] ?? 1;
      u.pitch = Math.max(0, Math.min(2, u.pitch + (s - 0.5) * 0.3));
    }
    this.speaking = q;
    u.onstart = () => q.onStart?.();
    const done = () => { if (this.speaking !== q) return; q.onEnd?.(); this.speaking = null; setTimeout(() => this._next(), 80); };
    u.onend = done; u.onerror = done;
    speechSynthesis.speak(u);
    setTimeout(done, 1500 + q.text.length * 110); // safety net for engines that never fire onend
  }
  hush() { this.queue = []; speechSynthesis?.cancel(); this.speaking = null; }
}

// ------------------------------------------------------------------ synthesized SFX
export class Sfx {
  constructor() { this.ctx = null; this.vol = 0.5; }
  init() { if (this.ctx) return; this.ctx = new (window.AudioContext || window.webkitAudioContext)(); this.master = this.ctx.createGain(); this.master.gain.value = this.vol; this.master.connect(this.ctx.destination); this._hum(); }
  _env(node, t0, a, d, peak = 1) { const g = this.ctx.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(peak, t0 + a); g.gain.exponentialRampToValueAtTime(0.001, t0 + a + d); node.connect(g); g.connect(this.master); return g; }
  _noise(len) { const b = this.ctx.createBuffer(1, this.ctx.sampleRate * len, this.ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; const s = this.ctx.createBufferSource(); s.buffer = b; return s; }
  _hum() { // bridge ambience
    const c = this.ctx, o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.value = 48; o2.type = 'sine'; o2.frequency.value = 96.5; f.type = 'lowpass'; f.frequency.value = 180; g.gain.value = 0.05;
    o.connect(f); o2.connect(f); f.connect(g); g.connect(this.master); o.start(); o2.start(); this.humGain = g;
  }
  play(kind, vol = 1) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
    if (kind === 'phaser') { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(900, t); o.frequency.exponentialRampToValueAtTime(420, t + 0.5); const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1200; f.Q.value = 3; o.connect(f); this._env(f, t, 0.02, 0.55, 0.35 * vol); o.start(t); o.stop(t + 0.6); }
    if (kind === 'torp') { const o = c.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(1400, t + 0.35); const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2000; o.connect(f); this._env(f, t, 0.01, 0.5, 0.25 * vol); o.start(t); o.stop(t + 0.6); }
    if (kind === 'boom' || kind === 'hit') { const n = this._noise(kind === 'boom' ? 2 : 0.5), f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(kind === 'boom' ? 1200 : 2400, t); f.frequency.exponentialRampToValueAtTime(60, t + (kind === 'boom' ? 1.8 : 0.4)); n.connect(f); this._env(f, t, 0.01, kind === 'boom' ? 1.8 : 0.4, (kind === 'boom' ? 0.9 : 0.4) * vol); n.start(t); }
    if (kind === 'shieldhit') { const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(300, t); o.frequency.exponentialRampToValueAtTime(90, t + 0.4); this._env(o, t, 0.01, 0.45, 0.35 * vol); o.start(t); o.stop(t + 0.5); }
    if (kind === 'beep' || kind === 'chirp') { const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(kind === 'beep' ? 1320 : 880, t); if (kind === 'chirp') o.frequency.setValueAtTime(1320, t + 0.07); this._env(o, t, 0.005, 0.14, 0.18 * vol); o.start(t); o.stop(t + 0.2); }
    if (kind === 'warp') { const n = this._noise(2.5), f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2; f.frequency.setValueAtTime(200, t); f.frequency.exponentialRampToValueAtTime(3000, t + 1.2); n.connect(f); this._env(f, t, 0.3, 1.8, 0.4 * vol); n.start(t); const o = c.createOscillator(); o.frequency.setValueAtTime(80, t); o.frequency.exponentialRampToValueAtTime(600, t + 1); this._env(o, t, 0.1, 1.2, 0.2 * vol); o.start(t); o.stop(t + 1.5); }
    if (kind === 'alert') { for (let i = 0; i < 2; i++) { const o = c.createOscillator(); o.type = 'triangle'; const t0 = t + i * 0.9; o.frequency.setValueAtTime(500, t0); o.frequency.linearRampToValueAtTime(900, t0 + 0.6); this._env(o, t0, 0.05, 0.7, 0.3 * vol); o.start(t0); o.stop(t0 + 0.8); } }
    if (kind === 'hail') { [660, 990, 1320].forEach((fq, i) => { const o = c.createOscillator(); o.frequency.value = fq; this._env(o, t + i * 0.12, 0.01, 0.2, 0.15 * vol); o.start(t + i * 0.12); o.stop(t + i * 0.12 + 0.3); }); }
  }
}
