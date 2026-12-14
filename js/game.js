// Neon Trail game: world state, obstacles, scoring, effects and pseudo-3D rendering.
// World units: x across (lane width LANE_W), y up, z forward (distance ahead of player).
import { THEMES, THEME_BY_ID, hexA } from "./themes.js";

const LANE_W = 2.2;
const EDGE = 1.5 * LANE_W;
const CAM_H = 3.2;       // camera height
const CAM_BACK = 5;      // camera distance behind the player
const Z_FAR = 80;        // spawn distance
const JUMP_TIME = 0.75;  // seconds of one jump arc
const JUMP_H = 1.3;
const DUCK_GRACE = 0.2;  // squat still counts this long after standing up
const JACK_WINDOW = 1.0; // a star jump this recent clears a gate
const REACH_WINDOW = 0.8;
const SPRINT_TIME = 4;   // seconds of a high-knees zone
const STAND_H = 1.8;
const DUCK_H = 1.0;

export const OBST = {
  hurdle: { color: "#ff9a3d", cue: "JUMP", need: "JUMP!", solid: true },
  beam: { color: "#22d3ee", cue: "SQUAT", need: "SQUAT!", solid: true },
  wall: { color: "#ff3d8b", cue: "STEP", need: "STEP ASIDE!", solid: true },
  gate: { color: "#b6ff3d", cue: "STAR JUMP", need: "STAR JUMP!", solid: false },
  orbs: { color: "#d9a6ff", cue: "REACH UP", need: "REACH UP!", solid: false },
  sprint: { color: "#ffe14d", cue: "HIGH KNEES", need: "MORE KNEES!", solid: false },
};

export const DIFFICULTY = {
  easy: { speed: 0.8, gap: 1.3, combo: 0, kneeRate: 1.4, met: 5 },
  medium: { speed: 1, gap: 1, combo: 0.15, kneeRate: 1.8, met: 6.5 },
  hard: { speed: 1.2, gap: 0.8, combo: 0.35, kneeRate: 2.2, met: 8 },
};

// Obstacle mix per workout mode and phase
const MIX = {
  runner: {
    "Warm-up": [["wall1", 40], ["wall2", 20], ["hurdle", 20], ["beam", 20]],
    Workout: [["wall1", 15], ["wall2", 25], ["hurdle", 25], ["beam", 25], ["hurdle1", 10]],
    "Cool-down": [["wall1", 50], ["wall2", 30], ["hurdle", 10], ["beam", 10]],
  },
  full: {
    "Warm-up": [["orbs", 25], ["wall1", 20], ["gate", 15], ["beam", 15], ["hurdle", 10], ["sprint", 15]],
    Workout: [["gate", 20], ["sprint", 15], ["hurdle", 15], ["beam", 15], ["wall2", 15], ["orbs", 10], ["hurdle1", 5], ["wall1", 5]],
    "Cool-down": [["orbs", 35], ["wall1", 30], ["wall2", 15], ["beam", 10], ["gate", 10]],
  },
};

const laneX = (lane) => (lane - 1) * LANE_W;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

function pick(weights) {
  const total = weights.reduce((s, w) => s + w[1], 0);
  let r = Math.random() * total;
  for (const [v, w] of weights) {
    if ((r -= w) < 0) return v;
  }
  return weights[weights.length - 1][0];
}

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.hiFx = true;
    this.time = 0;
    this.dist = 0;
    this.speed = 10;
    this.attract = true; // demo running on menus
    this.attractT = 0;
    this.setTheme(THEMES[0].id);
    this.resize();
    this.reset({ duration: 300, difficulty: "medium", mode: "runner" });
    this.running = false;
  }

  setTheme(id) {
    this.theme = THEME_BY_ID[id] || THEMES[0];
    this.ambient = [];
    const n = this.theme.ambient.count * (this.hiFx ? 1 : 0.4);
    for (let i = 0; i < n; i++) this.ambient.push(this.newAmbient(true));
  }

  setQuality(hi) {
    this.hiFx = hi;
    this.setTheme(this.theme.id);
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.hiFx ? 2 : 1.25);
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dpr = dpr;
    this.horizon = this.H * (this.W < this.H ? 0.4 : 0.36);
    this.focal = Math.min(this.H * 0.75, this.W * 0.5);
  }

  reset(opts) {
    this.duration = opts.duration;
    this.difficulty = opts.difficulty;
    this.mode = opts.mode;
    this.diff = DIFFICULTY[opts.difficulty] || DIFFICULTY.medium;
    this.t = 0;
    this.obstacles = [];
    this.spawnIn = 2;
    this.activeSprint = null;
    this.lane = 1;
    this.px = 0;
    this.camX = 0;
    this.roll = 0;
    this.boost = 0;
    this.jumpT = 0;
    this.airborne = false;
    this.ducking = false;
    this.duckGrace = 0;
    this.jackT = 0;
    this.reaching = false;
    this.reachT = 0;
    this.kneeT = 0;
    this.kneeSide = 1;
    this.flash = 0;
    this.flashColor = "255, 40, 80";
    this.shake = 0;
    this.popups = [];
    this.particles = [];
    this.rings = [];
    this.banner = null;
    this.ribbon = [];
    this.pending = [];
    this.runPhase = 0;
    this.stats = {
      score: 0, combo: 0, maxCombo: 0, dodged: 0, hits: 0,
      jumps: 0, squats: 0, steps: 0, jacks: 0, reaches: 0, knees: 0,
    };
    this.scoreF = 0;
  }

  start(opts) {
    this.reset(opts);
    this.running = true;
    this.attract = false;
  }

  get finished() {
    return this.t >= this.duration;
  }

  get timeLeft() {
    return Math.max(0, this.duration - this.t);
  }

  phaseBounds() {
    const warm = clamp(this.duration * 0.2, 20, 120);
    const cool = clamp(this.duration * 0.15, 15, 90);
    return { warm, cool, work: Math.max(1, this.duration - warm - cool) };
  }

  phaseInfo() {
    const { warm, cool, work } = this.phaseBounds();
    if (this.t < warm) return { name: "Warm-up", k: this.t / warm };
    if (this.t < warm + work) return { name: "Workout", k: (this.t - warm) / work };
    return { name: "Cool-down", k: clamp((this.t - warm - work) / cool, 0, 1) };
  }

  get phaseName() {
    return this.phaseInfo().name;
  }

  get multiplier() {
    return Math.min(5, 1 + Math.floor(this.stats.combo / 5));
  }

  // Rough energy estimate: MET x body mass x hours
  calories(kg) {
    const met = this.diff.met + (this.mode === "full" ? 1 : 0);
    return (met * kg * this.t) / 3600;
  }

  // ---- input ----

  setLane(lane) {
    lane = clamp(lane, 0, 2);
    if (lane !== this.lane) {
      this.lane = lane;
      if (this.running) this.stats.steps++;
      this.puff(laneX(lane), 4);
    }
  }

  moveLane(dir) {
    this.setLane(this.lane + dir);
  }

  jump() {
    if (this.jumpT > 0) return;
    this.jumpT = JUMP_TIME;
    if (this.running) this.stats.jumps++;
    this.puff(this.px, 8);
  }

  setAirborne(v) {
    this.airborne = v;
  }

  setDucking(v) {
    if (v && !this.ducking && this.running) this.stats.squats++;
    if (!v && this.ducking) this.duckGrace = DUCK_GRACE;
    this.ducking = v;
  }

  jack() {
    this.jackT = JACK_WINDOW;
    if (this.running) this.stats.jacks++;
  }

  setReach(v) {
    if (v && !this.reaching) {
      this.reachT = REACH_WINDOW;
      if (this.running) this.stats.reaches++;
    }
    this.reaching = v;
  }

  kneeLift() {
    this.kneeT = 0.3;
    this.kneeSide = -this.kneeSide;
    if (!this.running) return;
    this.stats.knees++;
    const s = this.activeSprint;
    if (s) {
      s.count++;
      this.scoreF += 25 * this.multiplier;
      this.burst(this.px, 0.3, 0.3, OBST.sprint.color, 6, 3);
      this.pending.push({ type: "knee", count: s.count, target: s.target });
    }
  }

  // ---- queries for the HUD ----

  nextObstacle() {
    let best = null;
    for (const o of this.obstacles) {
      if (!o.done && !o.active && o.z > 0 && (!best || o.z < best.z)) best = o;
    }
    return best;
  }

  nextCue() {
    const s = this.activeSprint;
    if (s) return { text: `HIGH KNEES ${s.count}/${s.target}`, color: OBST.sprint.color, urgent: true };
    const o = this.nextObstacle();
    if (!o) return null;
    const t = o.z / this.speed;
    if (t > 2.4) return null;
    let text = OBST[o.type].cue;
    if (o.type === "wall" || (o.type === "hurdle" && o.lanes.length < 3)) {
      if (!o.lanes.includes(this.lane)) return { text: "STAY", color: "#9fffb0", urgent: false };
      if (o.type === "wall") {
        const open = [0, 1, 2].filter((l) => !o.lanes.includes(l))
          .sort((a, b) => Math.abs(a - this.lane) - Math.abs(b - this.lane))[0];
        text = open < this.lane ? "STEP LEFT" : "STEP RIGHT";
      }
    }
    return { text, color: OBST[o.type].color, urgent: t < 0.9 };
  }

  // ---- simulation ----

  spawn(kind, z) {
    const all = [0, 1, 2];
    let o;
    if (kind === "wall1") o = { type: "wall", lanes: [Math.floor(Math.random() * 3)] };
    else if (kind === "wall2") {
      const open = Math.floor(Math.random() * 3);
      o = { type: "wall", lanes: all.filter((l) => l !== open) };
    } else if (kind === "hurdle1") o = { type: "hurdle", lanes: [this.lane] };
    else if (kind === "sprint") {
      o = {
        type: "sprint", lanes: all, len: this.speed * SPRINT_TIME, dur: SPRINT_TIME,
        target: Math.ceil(SPRINT_TIME * this.diff.kneeRate), count: 0, active: false,
      };
    } else o = { type: kind, lanes: all };
    o.z = z;
    o.done = false;
    o.ok = false;
    this.obstacles.push(o);
    return o;
  }

  pace(phase) {
    const d = this.diff;
    let speed;
    let gap;
    if (phase.name === "Warm-up") [speed, gap] = [lerp(12, 16, phase.k), 2.6];
    else if (phase.name === "Workout") [speed, gap] = [lerp(16, 24, phase.k), lerp(2.0, 1.3, phase.k)];
    else [speed, gap] = [lerp(16, 10, phase.k), 2.6];
    return { speed: speed * d.speed, gap: gap * d.gap };
  }

  update(dt) {
    const events = this.pending;
    this.pending = [];
    this.t += dt;
    const phase = this.phaseInfo();
    const { speed, gap } = this.pace(phase);
    this.speed = lerp(this.speed, speed, ease(2, dt));
    this.advanceVisuals(dt);

    // Stop spawning near the end so the session finishes cleanly
    this.spawnIn -= dt;
    if (this.spawnIn <= 0 && this.timeLeft > 6) {
      const mix = MIX[this.mode][phase.name];
      const kind = pick(mix);
      const o = this.spawn(kind, Z_FAR);
      this.spawnIn = gap * (0.85 + Math.random() * 0.3);
      if (o.type === "sprint") this.spawnIn += o.dur;
      else if (Math.random() < this.diff.combo) {
        const rest = mix.filter(([k]) => k !== kind && k !== "sprint");
        this.spawn(pick(rest), Z_FAR + this.speed * 1.0);
        this.spawnIn += 1.0;
      }
    }

    for (const o of this.obstacles) {
      o.z -= this.speed * dt;
      if (o.type === "sprint") {
        if (!o.active && !o.done && o.z <= 0) {
          o.active = true;
          this.activeSprint = o;
          this.showBanner("HIGH KNEES!", OBST.sprint.color);
          events.push({ type: "sprint-start" });
        }
        if (o.active && o.z + o.len <= 0) {
          o.active = false;
          o.done = true;
          this.activeSprint = null;
          this.resolve(o, o.count >= o.target, events);
        }
        continue;
      }
      if (!o.done && o.z <= 0) {
        o.done = true;
        this.resolve(o, !this.fails(o), events);
      }
    }
    this.obstacles = this.obstacles.filter((o) => (o.type === "sprint" ? o.z + o.len : o.z) > -4);

    this.scoreF += dt * 10 * this.multiplier;
    this.stats.score = Math.round(this.scoreF);
    return events;
  }

  fails(o) {
    const inLane = o.lanes.includes(this.lane);
    switch (o.type) {
      case "wall": return inLane;
      case "hurdle": return inLane && !(this.jumpT > 0 || this.airborne);
      case "beam": return inLane && !(this.ducking || this.duckGrace > 0);
      case "gate": return !(this.jackT > 0);
      case "orbs": return !(this.reaching || this.reachT > 0);
      default: return false;
    }
  }

  resolve(o, ok, events) {
    const info = OBST[o.type];
    o.ok = ok;
    if (ok) {
      const before = this.multiplier;
      this.stats.combo++;
      this.stats.maxCombo = Math.max(this.stats.maxCombo, this.stats.combo);
      this.stats.dodged++;
      const pts = (o.type === "sprint" ? 150 : 100) * this.multiplier;
      this.scoreF += pts;
      this.popup("+" + pts, "#ffcf5a");
      const y = o.type === "orbs" ? 2.6 : o.type === "beam" ? 1.7 : 0.8;
      this.burst(this.px, y, 0.4, info.color, this.hiFx ? 26 : 12, 6);
      this.rings.push({ age: 0, color: info.color });
      events.push({ type: "dodge", obstacle: o.type, combo: this.stats.combo });
      if (this.multiplier > before) {
        this.boost = 1;
        this.showBanner(`x${this.multiplier} MULTIPLIER`, "#ffcf5a");
        events.push({ type: "multiplier", value: this.multiplier });
      }
    } else {
      this.stats.hits++;
      this.stats.combo = 0;
      this.popup(info.need, info.color);
      if (info.solid) {
        this.flash = 1;
        this.flashColor = "255, 40, 80";
        this.shake = 0.35;
        this.burst(this.px, 1, 0.4, "#ff4060", this.hiFx ? 30 : 12, 8);
        events.push({ type: "hit", obstacle: o.type });
      } else {
        this.flash = 0.5;
        this.flashColor = "120, 120, 160";
        events.push({ type: "miss", obstacle: o.type });
      }
    }
  }

  advanceVisuals(dt) {
    this.time += dt;
    this.dist += this.speed * dt;
    this.px = lerp(this.px, laneX(this.lane), ease(14, dt));
    this.camX = lerp(this.camX, this.px * 0.4, ease(5, dt));
    this.roll = lerp(this.roll, (laneX(this.lane) - this.px) * -0.02, ease(8, dt));
    this.jumpT = Math.max(0, this.jumpT - dt);
    this.duckGrace = Math.max(0, this.duckGrace - dt);
    this.jackT = Math.max(0, this.jackT - dt);
    this.reachT = Math.max(0, this.reachT - dt);
    this.kneeT = Math.max(0, this.kneeT - dt);
    this.flash = Math.max(0, this.flash - dt * 2.5);
    this.shake = Math.max(0, this.shake - dt);
    this.boost = Math.max(0, this.boost - dt * 1.2);
    this.runPhase += dt * (6 + this.speed * 0.45);

    for (const p of this.popups) p.age += dt;
    this.popups = this.popups.filter((p) => p.age < 1);
    for (const r of this.rings) r.age += dt;
    this.rings = this.rings.filter((r) => r.age < 0.5);
    if (this.banner) {
      this.banner.age += dt;
      if (this.banner.age > 1.4) this.banner = null;
    }

    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt - this.speed * dt * 0.3;
      p.vy -= p.grav * dt;
      if (p.y < 0) {
        p.y = 0;
        p.vy *= -0.4;
      }
    }
    this.particles = this.particles.filter((p) => p.age < p.life);

    this.updateAmbient(dt);

    this.ribbon.unshift({ x: this.px, y: this.feetY() });
    if (this.ribbon.length > 26) this.ribbon.pop();

    // Running dust
    if (this.hiFx && this.feetY() < 0.05 && Math.random() < dt * 20) {
      this.particles.push({
        x: this.px + (Math.random() - 0.5) * 0.4, y: 0.05, z: 0.2,
        vx: (Math.random() - 0.5), vy: 0.6 + Math.random(), vz: -1, grav: 3,
        age: 0, life: 0.45, color: this.theme.colors.ribbon, size: 0.06,
      });
    }
  }

  // Demo on menus: the runner dodges by itself
  idle(dt) {
    this.speed = lerp(this.speed, 13, ease(2, dt));
    if (this.attract) {
      this.attractT -= dt;
      if (this.attractT <= 0) {
        this.attractT = 0.9 + Math.random() * 1.4;
        const r = Math.random();
        if (r < 0.45) this.lane = clamp(this.lane + (Math.random() < 0.5 ? -1 : 1), 0, 2);
        else if (r < 0.75 && this.jumpT <= 0) this.jumpT = JUMP_TIME;
        else this.kneeT = 0.3;
      }
    }
    this.advanceVisuals(dt);
  }

  // ---- particles ----

  burst(x, y, z, color, n, power) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = power * (0.4 + Math.random() * 0.8);
      this.particles.push({
        x, y, z,
        vx: Math.cos(a) * v, vy: Math.abs(Math.sin(a)) * v + 1, vz: (Math.random() - 0.3) * v,
        grav: 9, age: 0, life: 0.5 + Math.random() * 0.4, color, size: 0.07 + Math.random() * 0.06,
      });
    }
  }

  puff(x, n) {
    if (!this.hiFx) return;
    for (let i = 0; i < n; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 0.6, y: 0.05, z: 0.3,
        vx: (Math.random() - 0.5) * 2, vy: 0.5 + Math.random() * 1.2, vz: -0.5, grav: 2,
        age: 0, life: 0.5, color: this.theme.colors.ribbon, size: 0.08,
      });
    }
  }

  newAmbient(anywhere) {
    const t = this.theme.ambient.type;
    const p = {
      x: (Math.random() - 0.5) * 30,
      y: Math.random() * 9,
      z: anywhere ? Math.random() * Z_FAR : Z_FAR * (0.6 + Math.random() * 0.4),
      ph: Math.random() * 6,
    };
    if (t === "embers") p.y = Math.random() * 2;
    if (t === "warp") p.y = (Math.random() - 0.3) * 12;
    return p;
  }

  updateAmbient(dt) {
    const t = this.theme.ambient.type;
    const mul = t === "warp" ? 2.2 : 1;
    for (let i = 0; i < this.ambient.length; i++) {
      const p = this.ambient[i];
      p.z -= this.speed * dt * mul;
      if (t === "snow") {
        p.y -= 1.1 * dt;
        p.x += Math.sin(this.time + p.ph) * 0.6 * dt;
      } else if (t === "embers") {
        p.y += 1.4 * dt;
        p.x += Math.sin(this.time * 2 + p.ph) * 0.8 * dt;
      } else if (t === "rain") {
        p.y -= 16 * dt;
      } else if (t === "dust") {
        p.y += Math.sin(this.time + p.ph) * 0.2 * dt;
      }
      if (p.z < -CAM_BACK + 1 || p.y < 0 || p.y > 12) this.ambient[i] = this.newAmbient(false);
    }
  }

  popup(text, color) {
    this.popups.push({ text, color, age: 0 });
  }

  showBanner(text, color) {
    this.banner = { text, color, age: 0 };
  }

  // ---- rendering helpers (also used by themes) ----

  get skyShift() {
    return -this.camX * 14;
  }

  proj(x, y, z) {
    const s = (this.focal * (1 + this.boost * 0.07)) / (z + CAM_BACK);
    return [this.W / 2 + (x - this.camX) * s, this.horizon + (CAM_H - y) * s, s];
  }

  glow(color, blur = 14) {
    if (!this.hiFx || !color) {
      this.ctx.shadowBlur = 0;
      return;
    }
    this.ctx.shadowColor = color;
    this.ctx.shadowBlur = blur;
  }

  poly(pts, fill, stroke, lw = 2) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }

  // Axis-aligned box: top, inner side and front faces
  box(x0, x1, y0, y1, z0, z1, color, alpha, solid) {
    if (z0 < -CAM_BACK + 0.6) return;
    const { ctx } = this;
    const P = (x, y, z) => this.proj(x, y, z);
    ctx.save();
    ctx.globalAlpha = alpha;
    this.glow(color, 14);
    const f = (a) => solid || hexA(color, a);
    if (y1 < CAM_H) this.poly([P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], f(0.35), color);
    if (x1 < this.camX) this.poly([P(x1, y0, z0), P(x1, y0, z1), P(x1, y1, z1), P(x1, y1, z0)], f(0.25), color);
    if (x0 > this.camX) this.poly([P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0)], f(0.25), color);
    this.poly([P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0)], f(0.45), color);
    ctx.restore();
  }

  feetY() {
    if (this.jumpT > 0) {
      const p = 1 - this.jumpT / JUMP_TIME;
      return 4 * JUMP_H * p * (1 - p);
    }
    return this.airborne ? 0.4 : 0;
  }

  // ---- rendering ----

  render() {
    const { ctx, W, H } = this;
    ctx.fillStyle = this.theme.colors.skyTop;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    if (this.shake > 0) {
      const a = this.shake * 20;
      ctx.translate((Math.random() - 0.5) * a, (Math.random() - 0.5) * a);
    }
    ctx.translate(W / 2, H * 0.7);
    ctx.rotate(this.roll);
    ctx.translate(-W / 2, -H * 0.7);

    this.drawSky();
    this.drawGround();
    this.drawSide();
    this.drawAmbient();
    this.drawRibbon();

    const vis = this.obstacles.filter((o) => (o.type === "sprint" ? o.z + o.len > -2 : o.z > -2.5));
    const ahead = vis.filter((o) => o.type === "sprint" || o.z >= 0.3).sort((a, b) => b.z - a.z);
    const behind = vis.filter((o) => o.type !== "sprint" && o.z < 0.3);
    for (const o of ahead) this.drawObstacle(o);
    this.drawRings();
    this.drawPlayer();
    for (const o of behind) this.drawObstacle(o);
    this.drawParticles();
    ctx.restore();

    this.drawSpeedLines();
    this.drawVignette();
    this.drawPopups();
    this.drawBanner();
    if (this.flash > 0) {
      ctx.fillStyle = `rgba(${this.flashColor}, ${this.flash * 0.28})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  drawSky() {
    const { ctx, W, horizon } = this;
    const c = this.theme.colors;
    const g = ctx.createLinearGradient(0, -100, 0, horizon);
    g.addColorStop(0, c.skyTop);
    g.addColorStop(1, c.skyBottom);
    ctx.fillStyle = g;
    ctx.fillRect(-100, -100, W + 200, horizon + 101);
    this.theme.drawSky(this, ctx);
    this.glow(null);
    // Haze at the horizon
    const hz = ctx.createLinearGradient(0, horizon - 50, 0, horizon + 30);
    hz.addColorStop(0, hexA(c.fog, 0));
    hz.addColorStop(0.65, hexA(c.fog, 0.28));
    hz.addColorStop(1, hexA(c.fog, 0));
    ctx.fillStyle = hz;
    ctx.fillRect(-100, horizon - 50, W + 200, 80);
  }

  drawGround() {
    const { ctx, W, H, horizon } = this;
    const c = this.theme.colors;
    const line = (x0, y0, x1, y1) => {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    };
    const near = -CAM_BACK + 0.4;

    if (!this.theme.noGround) {
      const g = ctx.createLinearGradient(0, horizon, 0, H);
      g.addColorStop(0, c.groundTop);
      g.addColorStop(1, c.groundBottom);
      ctx.fillStyle = g;
      ctx.fillRect(-100, horizon, W + 200, H - horizon + 100);

      const step = 4;
      const off = this.dist % step;
      ctx.lineWidth = 1;
      for (let z = step - off; z < Z_FAR; z += step) {
        const [, y] = this.proj(0, 0, z);
        ctx.strokeStyle = hexA(c.grid, 0.5 * (1 - z / Z_FAR));
        line(-100, y, W + 100, y);
      }
      ctx.strokeStyle = hexA(c.grid, 0.22);
      for (let i = -14; i <= 14; i++) {
        const x = (i + 0.5) * LANE_W;
        const [x0, y0] = this.proj(x, 0, near);
        const [x1, y1] = this.proj(x, 0, Z_FAR);
        line(x0, y0, x1, y1);
      }
    }

    // Trail surface
    this.poly(
      [this.proj(-EDGE, 0, near), this.proj(EDGE, 0, near), this.proj(EDGE, 0, Z_FAR), this.proj(-EDGE, 0, Z_FAR)],
      c.trail,
    );
    // Moving tiles on the trail for a sense of speed
    const tile = 6;
    const toff = this.dist % (tile * 2);
    for (let z = -toff - tile; z < Z_FAR; z += tile * 2) {
      const z0 = Math.max(near, z);
      const z1 = Math.min(Z_FAR, z + tile);
      if (z1 <= z0) continue;
      this.poly(
        [this.proj(-EDGE, 0, z0), this.proj(EDGE, 0, z0), this.proj(EDGE, 0, z1), this.proj(-EDGE, 0, z1)],
        hexA(c.grid, 0.05),
      );
    }

    // Lane dividers: dashed, scrolling
    ctx.save();
    ctx.lineCap = "round";
    this.glow(c.lane, 10);
    ctx.strokeStyle = hexA(c.lane, 0.7);
    ctx.lineWidth = 2;
    const dash = 3;
    const doff = this.dist % (dash * 2);
    for (const i of [-0.5, 0.5]) {
      for (let z = -doff; z < Z_FAR; z += dash * 2) {
        const z0 = Math.max(near, z);
        const [x0, y0] = this.proj(i * LANE_W, 0, z0);
        const [x1, y1] = this.proj(i * LANE_W, 0, z + dash);
        line(x0, y0, x1, y1);
      }
    }
    // Outer edges: solid, bright
    this.glow(c.edge, 18);
    ctx.strokeStyle = c.edge;
    ctx.lineWidth = 3;
    for (const i of [-1, 1]) {
      const [x0, y0] = this.proj(i * EDGE, 0, near);
      const [x1, y1] = this.proj(i * EDGE, 0, Z_FAR);
      line(x0, y0, x1, y1);
    }
    ctx.restore();
  }

  drawSide() {
    const side = this.theme.side;
    const S = side.spacing;
    const first = Math.floor(this.dist / S);
    const n = Math.ceil(Z_FAR / S) + 1;
    for (let k = n; k >= 0; k--) {
      const idx = first + k;
      const z = idx * S - this.dist;
      if (z < -CAM_BACK + 1 || z > Z_FAR) continue;
      for (const s of [-1, 1]) {
        this.ctx.save();
        this.ctx.globalAlpha = clamp((Z_FAR - z) / 15, 0, 1);
        side.draw(this, this.ctx, s, z, idx * 2 + (s > 0 ? 1 : 0) + 1);
        this.ctx.restore();
      }
    }
    this.glow(null);
  }

  drawAmbient() {
    const { ctx } = this;
    const a = this.theme.ambient;
    ctx.save();
    ctx.fillStyle = a.color;
    ctx.strokeStyle = a.color;
    for (const p of this.ambient) {
      const [x, y, s] = this.proj(p.x, p.y, p.z);
      const fade = clamp(1 - p.z / Z_FAR, 0, 1);
      if (a.type === "rain") {
        const [x2, y2] = this.proj(p.x, p.y + 0.6, p.z + 0.4);
        ctx.globalAlpha = 0.35 * fade;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      } else if (a.type === "warp") {
        const [x2, y2] = this.proj(p.x, p.y, p.z + this.speed * 0.08);
        ctx.globalAlpha = 0.8 * fade;
        ctx.lineWidth = Math.max(1, s * 0.03);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      } else {
        const r = Math.max(1, s * (a.type === "snow" ? 0.05 : 0.04));
        ctx.globalAlpha = (a.type === "embers" ? 0.5 + 0.5 * Math.sin(this.time * 6 + p.ph) : 0.7) * fade;
        ctx.fillRect(x - r / 2, y - r / 2, r, r);
      }
    }
    ctx.restore();
  }

  // Light ribbon trailing the runner
  drawRibbon() {
    const { ctx } = this;
    const r = this.ribbon;
    if (r.length < 2) return;
    ctx.save();
    this.glow(this.theme.colors.ribbon, 18);
    ctx.lineCap = "round";
    for (let i = 1; i < r.length; i++) {
      const [x0, y0, s0] = this.proj(r[i - 1].x, 0.03 + r[i - 1].y * 0.3, 0.3 - (i - 1) * 0.17);
      const [x1, y1] = this.proj(r[i].x, 0.03 + r[i].y * 0.3, 0.3 - i * 0.17);
      ctx.strokeStyle = hexA(this.theme.colors.ribbon, 1 - i / r.length);
      ctx.lineWidth = s0 * 0.32;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawObstacle(o) {
    const fade = clamp((Z_FAR - o.z) / 12, 0, 1);
    const alpha = (o.done && !o.ok ? 0.35 : 1) * fade;
    const color = OBST[o.type].color;
    const lo = Math.min(...o.lanes);
    const hi = Math.max(...o.lanes);
    const x0 = laneX(lo) - LANE_W / 2 + 0.12;
    const x1 = laneX(hi) + LANE_W / 2 - 0.12;
    const z = o.z;
    const { ctx } = this;
    // Pulse as it gets close
    const pulse = o.z > 0 && o.z < this.speed * 1.2 ? 0.75 + 0.25 * Math.sin(this.time * 18) : 1;

    switch (o.type) {
      case "wall":
        for (const l of o.lanes) {
          const a = laneX(l) - LANE_W / 2 + 0.12;
          const b = laneX(l) + LANE_W / 2 - 0.12;
          this.box(a, b, 0, 2.4, z, z + 0.6, color, alpha * pulse);
          // Warning stripes
          if (z > 0) {
            ctx.save();
            ctx.globalAlpha = alpha * 0.6;
            ctx.strokeStyle = "#fff";
            ctx.lineWidth = 1.5;
            for (let k = 0; k < 3; k++) {
              const y = 0.6 + k * 0.6;
              const [ax, ay] = this.proj(a + 0.2, y, z);
              const [bx, by] = this.proj(b - 0.2, y + 0.4, z);
              ctx.beginPath();
              ctx.moveTo(ax, ay);
              ctx.lineTo(bx, by);
              ctx.stroke();
            }
            ctx.restore();
          }
        }
        break;
      case "hurdle":
        this.box(x0, x0 + 0.12, 0, 0.55, z, z + 0.12, color, alpha);
        this.box(x1 - 0.12, x1, 0, 0.55, z, z + 0.12, color, alpha);
        this.box(x0, x1, 0.55, 0.85, z, z + 0.3, color, alpha * pulse);
        break;
      case "beam":
        this.box(x0, x0 + 0.12, 0, 1.5, z, z + 0.12, color, alpha);
        this.box(x1 - 0.12, x1, 0, 1.5, z, z + 0.12, color, alpha);
        this.box(x0, x1, 1.5, 1.9, z, z + 0.4, color, alpha * pulse);
        break;
      case "gate": {
        this.box(x0, x0 + 0.2, 0, 3, z, z + 0.2, color, alpha);
        this.box(x1 - 0.2, x1, 0, 3, z, z + 0.2, color, alpha);
        this.box(x0, x1, 3, 3.2, z, z + 0.2, color, alpha);
        // Star outline: the pose to make
        const pts = [];
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5 + Math.sin(this.time * 2) * 0.05;
          const r = i % 2 ? 0.5 : 1.3;
          pts.push(this.proj(Math.cos(a) * r * 1.1, 1.55 - Math.sin(a) * r, z));
        }
        ctx.save();
        ctx.globalAlpha = alpha * pulse;
        this.glow(color, 22);
        this.poly(pts, hexA(color, 0.12), color, 3);
        ctx.restore();
        break;
      }
      case "orbs": {
        if (o.done && o.ok) break;
        ctx.save();
        ctx.globalAlpha = alpha;
        for (const l of o.lanes) {
          const bob = Math.sin(this.time * 3 + l) * 0.12;
          const [x, y, s] = this.proj(laneX(l), 2.7 + bob, z);
          const r = s * 0.38;
          const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2);
          g.addColorStop(0, "rgba(255,255,255,0.95)");
          g.addColorStop(0.3, hexA(color, 0.8));
          g.addColorStop(1, hexA(color, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, r * 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        break;
      }
      case "sprint": {
        // Glowing zone on the trail with chevrons
        const z0 = Math.max(-CAM_BACK + 0.4, z);
        const z1 = Math.min(Z_FAR, z + o.len);
        if (z1 <= z0) break;
        ctx.save();
        ctx.globalAlpha = fade * (o.done && !o.ok ? 0.4 : 1);
        this.poly(
          [this.proj(-EDGE, 0.01, z0), this.proj(EDGE, 0.01, z0), this.proj(EDGE, 0.01, z1), this.proj(-EDGE, 0.01, z1)],
          hexA(color, 0.14),
        );
        this.glow(color, 12);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        for (let k = Math.ceil(z0 / 3) * 3; k < z1; k += 3) {
          const ph = (k + this.dist) % 6 < 3 ? 1 : 0.5;
          ctx.globalAlpha = fade * ph;
          const pts = [this.proj(-EDGE * 0.6, 0.02, k), this.proj(0, 0.02, k + 1.2), this.proj(EDGE * 0.6, 0.02, k)];
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          ctx.lineTo(pts[1][0], pts[1][1]);
          ctx.lineTo(pts[2][0], pts[2][1]);
          ctx.stroke();
        }
        ctx.restore();
        break;
      }
    }
  }

  drawRings() {
    const { ctx } = this;
    for (const r of this.rings) {
      const [x, y, s] = this.proj(this.px, 0.05, 0.3);
      const k = r.age / 0.5;
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 3;
      this.glow(r.color, 16);
      ctx.beginPath();
      ctx.ellipse(x, y, s * (0.4 + k * 3), s * (0.1 + k * 0.7), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Glowing stick runner; arms and legs follow the moves you make
  drawPlayer() {
    const { ctx } = this;
    const feet = this.feetY();
    const duck = this.ducking;
    const h = duck ? DUCK_H : STAND_H;
    const x = this.px;
    const z = 0.3;
    const pt = (dx, dy) => this.proj(x + dx, feet + dy, z);
    const inAir = feet > 0.05;
    const swing = inAir ? 0.25 : Math.sin(this.runPhase) * 0.35;
    const jack = this.jackT > JACK_WINDOW - 0.45;
    const armsUp = this.reaching || this.reachT > REACH_WINDOW - 0.3 || jack;
    const kneeUp = this.kneeT > 0;

    const [sx, sy, ss] = this.proj(x, 0, z);
    ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
    ctx.beginPath();
    ctx.ellipse(sx, sy, (ss * 0.5) / (1 + feet), (ss * 0.13) / (1 + feet), 0, 0, Math.PI * 2);
    ctx.fill();

    const hip = h * 0.5;
    const neck = h * 0.82;
    const seg = (a, b) => {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    };

    ctx.save();
    ctx.strokeStyle = "#ffffff";
    this.glow(this.theme.colors.accent, 22);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, ss * 0.12);

    const pHip = pt(0, hip);
    const pNeck = pt(0, neck);
    const spread = jack ? 0.45 : 0;
    let lKnee = pt(duck ? -0.32 : -0.12 + swing * 0.3 - spread * 0.6, duck ? 0.35 : 0.48 + (inAir ? 0.15 : 0));
    let rKnee = pt(duck ? 0.32 : 0.12 - swing * 0.3 + spread * 0.6, duck ? 0.35 : 0.48 + (inAir ? 0.15 : 0));
    let lFoot = pt(-0.2 + swing * 0.2 - spread, inAir ? 0.1 : Math.max(0, swing) * 0.15);
    let rFoot = pt(0.2 - swing * 0.2 + spread, inAir ? 0.1 : Math.max(0, -swing) * 0.15);
    if (kneeUp && !duck) {
      if (this.kneeSide > 0) {
        lKnee = pt(-0.15, hip + 0.05);
        lFoot = pt(-0.2, 0.45);
      } else {
        rKnee = pt(0.15, hip + 0.05);
        rFoot = pt(0.2, 0.45);
      }
    }
    seg(pHip, lKnee); seg(lKnee, lFoot);
    seg(pHip, rKnee); seg(rKnee, rFoot);
    seg(pHip, pNeck);
    const armY = neck - 0.05;
    const sh = pt(0, armY);
    const lHand = armsUp ? pt(-0.5, neck + 0.6) : pt(-0.45, inAir ? neck + 0.3 : armY - 0.4 - swing * 0.2);
    const rHand = armsUp ? pt(0.5, neck + 0.6) : pt(0.45, inAir ? neck + 0.3 : armY - 0.4 + swing * 0.2);
    seg(sh, lHand);
    seg(sh, rHand);
    const head = pt(0, neck + 0.2);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(head[0], head[1], ss * 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawParticles() {
    const { ctx } = this;
    ctx.save();
    for (const p of this.particles) {
      const [x, y, s] = this.proj(p.x, p.y, p.z);
      const r = Math.max(1.5, s * p.size);
      ctx.globalAlpha = 1 - p.age / p.life;
      ctx.fillStyle = p.color;
      ctx.fillRect(x - r / 2, y - r / 2, r, r);
    }
    ctx.restore();
  }

  drawSpeedLines() {
    const k = clamp((this.speed - 17) / 10, 0, 0.35) + this.boost * 0.4;
    if (k <= 0.02) return;
    const { ctx, W, H, horizon } = this;
    const n = this.hiFx ? 16 : 6;
    ctx.save();
    ctx.strokeStyle = `rgba(255, 255, 255, ${k})`;
    ctx.lineWidth = 1.5;
    const cx = W / 2;
    const R = Math.hypot(W, H) * 0.6;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r0 = R * (0.55 + Math.random() * 0.3);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, horizon + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * R, horizon + Math.sin(a) * R);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawVignette() {
    const { ctx, W, H } = this;
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.62);
    g.addColorStop(0, "rgba(0, 0, 0, 0)");
    g.addColorStop(1, "rgba(0, 0, 0, 0.55)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  drawPopups() {
    const { ctx } = this;
    const [x, y] = this.proj(this.px, 2.7, 0.3);
    ctx.save();
    ctx.textAlign = "center";
    ctx.font = "800 28px Orbitron, 'Segoe UI', sans-serif";
    for (const p of this.popups) {
      ctx.globalAlpha = 1 - p.age;
      ctx.fillStyle = p.color;
      this.glow(p.color, 14);
      const sc = 1 + Math.max(0, 0.25 - p.age) * 1.6;
      ctx.save();
      ctx.translate(x, y - p.age * 70);
      ctx.scale(sc, sc);
      ctx.fillText(p.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  drawBanner() {
    const b = this.banner;
    if (!b) return;
    const { ctx, W, H } = this;
    const inK = Math.min(1, b.age / 0.15);
    const out = b.age > 1.1 ? 1 - (b.age - 1.1) / 0.3 : 1;
    ctx.save();
    ctx.globalAlpha = clamp(out, 0, 1);
    ctx.translate(W / 2, H * 0.24);
    const sc = 0.6 + 0.4 * inK + (inK < 1 ? 0 : Math.max(0, 0.08 - (b.age - 0.15) * 0.2));
    ctx.scale(sc, sc);
    ctx.textAlign = "center";
    ctx.font = `900 ${Math.round(Math.min(W / 14, 56))}px Orbitron, 'Segoe UI', sans-serif`;
    this.glow(b.color, 30);
    ctx.fillStyle = b.color;
    ctx.fillText(b.text, 0, 0);
    ctx.restore();
  }
}
