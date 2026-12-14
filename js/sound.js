// Synth sound effects and a procedural beat, no audio files needed.
const PROG = [0, 8, 3, 10]; // bass roots in semitones above A1: Am, F, C, G
const ARP = [0, 12, 7, 12];

export class Sound {
  constructor() {
    this.ctx = null;
    this.musicOn = true;
    this.timer = null;
    this.bpm = 118;
    this.intensity = 0.5;
    this.step = 0;
    this.nextTime = 0;
  }

  // Must be called from a user gesture (button click).
  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = 0.32;
      this.musicBus.connect(this.master);
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
  }

  beep(freq, dur, type = "sine", vol = 0.15, when = 0, slideTo = null, bus = null) {
    if (!this.ctx) return;
    const t = (when || this.ctx.currentTime);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain).connect(bus || this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  noise(dur, vol, when, hp = 6000, bus = null) {
    if (!this.ctx) return;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = hp;
    const g = this.ctx.createGain();
    const t = when || this.ctx.currentTime;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(bus || this.master);
    src.start(t);
  }

  // Dodge chime climbs in pitch as the combo grows
  good(combo = 0) {
    const f = 660 * Math.pow(2, Math.min(combo, 12) / 12);
    this.beep(f, 0.1, "triangle", 0.13);
    if (this.ctx) this.beep(f * 1.5, 0.14, "triangle", 0.1, this.ctx.currentTime + 0.06);
  }

  bad() {
    this.beep(180, 0.3, "sawtooth", 0.13, 0, 60);
    this.noise(0.2, 0.12, 0, 800);
  }

  miss() {
    this.beep(420, 0.22, "square", 0.06, 0, 220);
  }

  knee() {
    this.beep(1300, 0.05, "square", 0.04);
  }

  tick() { this.beep(600, 0.08); }
  go() { this.beep(900, 0.3, "triangle", 0.18, 0, 1800); }

  levelUp() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [523, 659, 784, 1047].forEach((f, i) => this.beep(f, 0.16, "triangle", 0.12, t + i * 0.07));
  }

  // ---- music ----

  startMusic() {
    if (!this.ctx || !this.musicOn || this.timer) return;
    this.step = 0;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 25);
  }

  stopMusic() {
    clearInterval(this.timer);
    this.timer = null;
  }

  setMusic(on) {
    this.musicOn = on;
    if (!on) this.stopMusic();
  }

  // Tempo and layers follow the workout phase
  setPace(bpm, intensity) {
    this.bpm = bpm;
    this.intensity = intensity;
  }

  schedule() {
    const spb = 60 / this.bpm / 4; // 16th notes
    while (this.nextTime < this.ctx.currentTime + 0.12) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += spb;
      this.step = (this.step + 1) % 64;
    }
  }

  playStep(s, t) {
    const b = s % 16;
    const bus = this.musicBus;
    if (b % 4 === 0) this.beep(140, 0.18, "sine", 0.55, t, 42, bus); // kick
    if (b % 4 === 2 && this.intensity > 0.3) this.noise(0.04, 0.12, t, 7000, bus);
    if (b % 2 === 1 && this.intensity > 0.75) this.noise(0.025, 0.06, t, 9000, bus);
    if (b % 8 === 4 && this.intensity > 0.5) this.noise(0.12, 0.1, t, 1500, bus); // snare-ish
    if (b % 2 === 0) {
      const root = PROG[Math.floor(s / 16) % 4];
      const n = root + ARP[(b / 2) % 4];
      this.beep(55 * Math.pow(2, n / 12), 0.16, "sawtooth", 0.07, t, null, bus);
    }
  }
}
