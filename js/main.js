// App flow: menu -> loading -> setup -> calibrating -> countdown -> playing (<-> paused) -> results.
import {
  startCamera, createLandmarker, listCameras, detectorConfig, frameCheck, MoveDetector, SKELETON,
} from "./pose.js";
import { Game, OBST } from "./game.js";
import { THEMES, THEME_BY_ID } from "./themes.js";
import { Sound } from "./sound.js";

const $ = (id) => document.getElementById(id);
const els = {
  game: $("game"), hud: $("hud"), camWrap: $("cam-wrap"), cam: $("cam"), camSlot: $("cam-slot"),
  camStatus: $("cam-status"), video: $("video"), message: $("message"), cue: $("cue"),
  menu: $("menu"), setup: $("setup"), pause: $("pause"), results: $("results"),
  resultsTitle: $("results-title"), resultsSub: $("results-sub"),
  resultsGrid: $("results-grid"), resultsMoves: $("results-moves"), history: $("history"),
  maps: $("maps"), mapName: $("map-name"), checks: $("checks"), checkDistance: $("check-distance"),
  setupBar: document.querySelector("#setup-bar div"),
  setCamera: $("set-camera"), setSensitivity: $("set-sensitivity"), setModel: $("set-model"),
  setGraphics: $("set-graphics"), setWeight: $("set-weight"), setMusic: $("set-music"),
  time: $("hud-time"), phase: $("hud-phase"), score: $("hud-score"), combo: $("hud-combo"),
  comboFill: $("hud-combo-fill"), kcal: $("hud-kcal"), moves: $("hud-moves"),
  progress: $("hud-progress"), progressFill: $("hud-progress-fill"),
};
const camCtx = els.cam.getContext("2d");
const lightCanvas = document.createElement("canvas");
lightCanvas.width = 16;
lightCanvas.height = 12;
const lightCtx = lightCanvas.getContext("2d", { willReadFrequently: true });

const SETTINGS_KEY = "neonTrail.settings";
const HISTORY_KEY = "neonTrail.history";
const POSE_LOST_PAUSE = 0.6; // seconds without a pose before the game holds
const SETUP_HOLD = 1.2;      // seconds all checks must stay green
const isPhone = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820;

const NAMES = {
  runner: "Runner", full: "Full Body", easy: "Easy", medium: "Medium", hard: "Hard",
};

const DEFAULT_SETTINGS = {
  mode: "runner", difficulty: "medium", duration: 300, theme: "sunset",
  camera: "", sensitivity: "medium", model: "lite", graphics: isPhone ? "low" : "high",
  weight: 70, music: true,
};

const settings = { ...DEFAULT_SETTINGS, ...loadJSON(SETTINGS_KEY, {}) };

const game = new Game(els.game);
const sound = new Sound();
const detector = new MoveDetector();
const landmarkers = {};

let state = "menu";
let mode = null;            // "camera" | "keyboard"
let lastMode = null;
let sessionStarted = false;
let landmarker = null;
let stream = null;
let wakeLock = null;
let lastVideoTime = -1;
let lastPoseAt = 0;
let lastPoseFrame = 0;
let poseFrames = 0;
let lastMeasure = null;
let lastMove = null;
let lightOk = true;
let setupOk = 0;
let countdownT = 0;
let lastCount = 0;
let goT = 0;
let lostShown = false;
let camView = "";            // "" small, "large", "off" (V key)
let lastScore = 0;
let lastCueText = "";
let lastFrame = performance.now();

function loadJSON(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------- menu & settings

function buildMaps() {
  for (const t of THEMES) {
    const c = t.colors;
    const b = document.createElement("button");
    b.className = "map";
    b.dataset.value = t.id;
    b.title = t.tagline;
    b.style.setProperty("--sky", `linear-gradient(${c.skyTop}, ${c.skyBottom})`);
    b.style.setProperty("--ground", `linear-gradient(${c.groundTop}, ${c.groundBottom})`);
    b.style.setProperty("--edge", c.edge);
    b.style.setProperty("--sun", c.fog);
    b.innerHTML = `<span>${t.name}</span>`;
    els.maps.appendChild(b);
  }
}

function applySettings() {
  document.querySelectorAll("[data-setting]").forEach((group) => {
    const key = group.dataset.setting;
    group.querySelectorAll("[data-value]").forEach((b) => {
      b.classList.toggle("selected", String(settings[key]) === b.dataset.value);
    });
  });
  const theme = THEME_BY_ID[settings.theme] || THEMES[0];
  els.mapName.textContent = `${theme.name}: ${theme.tagline}`;
  if (game.theme.id !== theme.id) game.setTheme(theme.id);
  const hi = settings.graphics === "high";
  if (game.hiFx !== hi) game.setQuality(hi);
  document.querySelectorAll(".legend .fb").forEach((li) => li.classList.toggle("off", settings.mode !== "full"));
  els.setSensitivity.value = settings.sensitivity;
  els.setModel.value = settings.model;
  els.setGraphics.value = settings.graphics;
  els.setWeight.value = settings.weight;
  els.setMusic.checked = settings.music;
  els.setCamera.value = settings.camera;
  sound.setMusic(settings.music);
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

document.querySelectorAll("[data-setting]").forEach((group) => {
  group.addEventListener("click", (e) => {
    const b = e.target.closest("[data-value]");
    if (!b) return;
    const key = group.dataset.setting;
    settings[key] = key === "duration" ? Number(b.dataset.value) : b.dataset.value;
    applySettings();
  });
});

els.setSensitivity.addEventListener("change", () => { settings.sensitivity = els.setSensitivity.value; applySettings(); });
els.setModel.addEventListener("change", () => { settings.model = els.setModel.value; applySettings(); });
els.setGraphics.addEventListener("change", () => { settings.graphics = els.setGraphics.value; applySettings(); });
els.setCamera.addEventListener("change", () => { settings.camera = els.setCamera.value; applySettings(); });
els.setMusic.addEventListener("change", () => { settings.music = els.setMusic.checked; applySettings(); });
els.setWeight.addEventListener("change", () => {
  const w = Number(els.setWeight.value);
  settings.weight = w >= 30 && w <= 200 ? Math.round(w) : 70;
  applySettings();
});

async function refreshCameraList() {
  try {
    const cams = await listCameras();
    els.setCamera.innerHTML = '<option value="">Front camera (default)</option>' +
      cams.map((c, i) => `<option value="${c.deviceId}">${c.label || `Camera ${i + 1}`}</option>`).join("");
    els.setCamera.value = cams.some((c) => c.deviceId === settings.camera) ? settings.camera : "";
  } catch {
    // no camera API: keep default
  }
}

// ---------------------------------------------------------------- screens

function setState(next) {
  state = next;
  const inSession = ["calibrating", "countdown", "playing", "paused"].includes(state);
  els.menu.classList.toggle("hidden", state !== "menu");
  els.results.classList.toggle("hidden", state !== "results");
  els.setup.classList.toggle("hidden", state !== "setup");
  els.pause.classList.toggle("hidden", state !== "paused");
  els.hud.classList.toggle("hidden", !(inSession && sessionStarted) && state !== "playing");
  if (state !== "playing") els.cue.classList.add("hidden");
  if (["menu", "results", "paused", "setup", "playing"].includes(state)) setMessage("");
  $("btn-recal").classList.toggle("hidden", mode !== "camera");
  placeCam();
}

function placeCam() {
  const show = mode === "camera" &&
    ["loading", "setup", "calibrating", "countdown", "playing", "paused"].includes(state);
  if (state === "setup") {
    if (els.camWrap.parentElement !== els.camSlot) els.camSlot.appendChild(els.camWrap);
    els.camWrap.className = "embedded";
  } else {
    if (els.camWrap.parentElement !== document.body) document.body.insertBefore(els.camWrap, els.video);
    els.camWrap.className = state === "calibrating" ? "large" : camView;
  }
  els.camWrap.classList.toggle("hidden", !show);
}

function setMessage(text, cls = "") {
  els.message.textContent = text;
  els.message.className = text ? cls : "hidden";
  if (cls) {
    void els.message.offsetWidth; // restart the animation
  }
}

// ---------------------------------------------------------------- session flow

async function getLandmarker(quality) {
  if (!landmarkers[quality]) landmarkers[quality] = await createLandmarker(quality);
  return landmarkers[quality];
}

async function startCameraSession() {
  sound.ensure();
  mode = "camera";
  lastMode = mode;
  setState("loading");
  setMessage("Starting camera...");
  els.camStatus.textContent = "starting camera";
  try {
    try {
      stream = await startCamera(els.video, settings.camera || null);
    } catch (err) {
      if (!settings.camera) throw err;
      stream = await startCamera(els.video, null); // saved camera gone, use default
    }
  } catch (err) {
    console.error(err);
    return failToMenu("Could not open the camera. Allow camera access, and use localhost or HTTPS.");
  }
  fitCamCanvas();
  refreshCameraList();
  try {
    setMessage(settings.model === "full" ? "Loading accurate pose model..." : "Loading pose model...");
    els.camStatus.textContent = "loading pose model";
    landmarker = await getLandmarker(settings.model);
  } catch (err) {
    console.error(err);
    stopCamera();
    return failToMenu("Could not load the pose model. Check your internet connection.");
  }
  detector.setConfig(detectorConfig(settings.sensitivity, settings.difficulty));
  setupOk = 0;
  setState("setup");
}

function fitCamCanvas() {
  const v = els.video;
  const aspect = v.videoWidth / v.videoHeight || 4 / 3;
  els.cam.width = 480;
  els.cam.height = Math.round(480 / aspect);
}

function failToMenu(text) {
  mode = null;
  setState("menu");
  alert(text);
}

function startKeyboardSession() {
  sound.ensure();
  mode = "keyboard";
  lastMode = mode;
  startCountdown();
}

function beginCalibration() {
  if (state === "playing") sound.stopMusic();
  detector.reset();
  lastMove = null;
  setState("calibrating");
}

function startCountdown() {
  countdownT = 3;
  lastCount = 4;
  setState("countdown");
}

function startPlaying() {
  if (!sessionStarted) {
    sessionStarted = true;
    game.start({ duration: settings.duration, difficulty: settings.difficulty, mode: settings.mode });
    lastScore = 0;
    const b = game.phaseBounds();
    const segs = els.progress.querySelectorAll(".seg");
    [b.warm, b.work, b.cool].forEach((v, i) => { segs[i].style.width = `${(v / game.duration) * 100}%`; });
    keepAwake(true);
  }
  lastPoseAt = performance.now();
  lostShown = false;
  setState("playing");
  setMessage("GO!", "count");
  goT = 0.7;
  sound.startMusic();
}

function togglePause() {
  if (state === "playing") {
    sound.stopMusic();
    setState("paused");
  } else if (state === "paused") {
    startCountdown();
  }
}

function endSession(completed) {
  game.running = false;
  game.attract = true;
  sessionStarted = false;
  game.setDucking(false);
  game.setReach(false);
  sound.stopMusic();
  keepAwake(false);
  const s = game.stats;
  const entry = {
    date: new Date().toISOString(),
    mode: settings.mode, difficulty: settings.difficulty, theme: game.theme.id,
    seconds: Math.round(game.t),
    kcal: Math.round(game.calories(settings.weight)),
    score: s.score, dodged: s.dodged, hits: s.hits, maxCombo: s.maxCombo,
    jumps: s.jumps, squats: s.squats, steps: s.steps,
    jacks: s.jacks, reaches: s.reaches, knees: s.knees,
  };
  if (entry.seconds >= 10) saveHistory(entry);
  showResults(entry, completed);
  stopCamera();
  setState("results");
}

function backToMenu() {
  game.running = false;
  game.attract = true;
  sessionStarted = false;
  sound.stopMusic();
  keepAwake(false);
  stopCamera();
  mode = null;
  renderHistory();
  setState("menu");
}

function stopCamera() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  els.video.srcObject = null;
  lastVideoTime = -1;
}

async function keepAwake(on) {
  try {
    if (on && "wakeLock" in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request("screen");
    else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    // wake lock is optional
  }
}

// ---------------------------------------------------------------- pose

function sampleLight() {
  lightCtx.drawImage(els.video, 0, 0, 16, 12);
  const d = lightCtx.getImageData(0, 0, 16, 12).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  lightOk = sum / (d.length / 4) > 50;
}

function handlePose(lm, now) {
  const fdt = Math.min(0.2, (now - lastPoseFrame) / 1000);
  lastPoseFrame = now;
  const aspect = els.video.videoWidth / els.video.videoHeight || 4 / 3;
  const m = lm ? MoveDetector.measure(lm, aspect) : null;
  lastMeasure = m;
  if (m) lastPoseAt = now;
  if (++poseFrames % 12 === 0) sampleLight();

  if (state === "setup") {
    const fc = frameCheck(lm, m, aspect);
    fc.light = lightOk;
    els.checks.querySelectorAll("li").forEach((li) => li.classList.toggle("ok", !!fc[li.dataset.k]));
    els.checkDistance.textContent = fc.distanceHint;
    const all = fc.body && fc.distance && fc.centred && fc.light;
    setupOk = all ? setupOk + fdt : Math.max(0, setupOk - fdt * 2);
    els.setupBar.style.width = `${Math.min(100, (setupOk / SETUP_HOLD) * 100)}%`;
    if (setupOk >= SETUP_HOLD) {
      sound.good(4);
      beginCalibration();
    }
    return;
  }

  if (state === "calibrating") {
    const done = detector.addCalibrationSample(m);
    if (done) {
      sound.good(7);
      startCountdown();
    } else if (m) {
      setMessage(`Stand tall, arms at your sides\nCalibrating ${Math.round(detector.calibProgress * 100)}%`);
    } else {
      setMessage("Step back until your whole body\nis in view");
    }
    return;
  }

  if (state !== "playing" && state !== "countdown" && state !== "paused") return;
  const r = detector.update(m);
  lastMove = r;
  if (!r || state !== "playing") return;
  game.setLane(r.lane);
  if (r.jumped) game.jump();
  game.setAirborne(r.airborne);
  game.setDucking(r.ducking);
  if (game.mode === "full") {
    if (r.jack) game.jack();
    game.setReach(r.armsUp);
    if (r.knee) game.kneeLift();
  }
}

function drawCam(lm) {
  const W = els.cam.width;
  const H = els.cam.height;
  const v = els.video;
  camCtx.save();
  camCtx.translate(W, 0);
  camCtx.scale(-1, 1);
  if (v.readyState >= 2) camCtx.drawImage(v, 0, 0, W, H);
  camCtx.restore();
  camCtx.fillStyle = "rgba(7, 3, 15, 0.35)";
  camCtx.fillRect(0, 0, W, H);

  const aspect = v.videoWidth / v.videoHeight || 4 / 3;
  const xs = W / aspect;
  const b = detector.baseline;

  // Threshold guides: lane edges (pink), jump line (orange), squat line (cyan)
  if (b) {
    const c = detector.cfg;
    const bx = b.x * xs;
    const by = b.y * H;
    const line = (x0, y0, x1, y1, color) => {
      camCtx.strokeStyle = color;
      camCtx.beginPath();
      camCtx.moveTo(x0, y0);
      camCtx.lineTo(x1, y1);
      camCtx.stroke();
    };
    camCtx.lineWidth = 2;
    camCtx.setLineDash([8, 6]);
    const lx = c.laneEnter * b.torso * xs;
    line(bx - lx, 0, bx - lx, H, "#ff3d8b");
    line(bx + lx, 0, bx + lx, H, "#ff3d8b");
    line(0, by - c.jumpRise * b.torso * H, W, by - c.jumpRise * b.torso * H, "#ff9a3d");
    line(0, by + c.duckDrop * b.torso * H, W, by + c.duckDrop * b.torso * H, "#22d3ee");
    camCtx.setLineDash([]);
  }

  if (lm) {
    const P = (p) => [(1 - p.x) * W, p.y * H];
    camCtx.strokeStyle = "#f4f0ff";
    camCtx.lineWidth = 3;
    camCtx.lineCap = "round";
    camCtx.shadowColor = "#22d3ee";
    camCtx.shadowBlur = 10;
    for (const [a, bIdx] of SKELETON) {
      const [x0, y0] = P(lm[a]);
      const [x1, y1] = P(lm[bIdx]);
      camCtx.beginPath();
      camCtx.moveTo(x0, y0);
      camCtx.lineTo(x1, y1);
      camCtx.stroke();
    }
    camCtx.shadowBlur = 0;
    camCtx.fillStyle = "#ff3d8b";
    for (const i of [0, 15, 16, 25, 26, 27, 28]) {
      if ((lm[i].visibility ?? 0) < 0.5) continue;
      const [x, y] = P(lm[i]);
      camCtx.beginPath();
      camCtx.arc(x, y, 4, 0, Math.PI * 2);
      camCtx.fill();
    }
  }
  if (lastMeasure) {
    camCtx.fillStyle = "#ffcf5a";
    camCtx.beginPath();
    camCtx.arc(lastMeasure.x * xs, lastMeasure.y * H, 6, 0, Math.PI * 2);
    camCtx.fill();
  }

  if (!lm) els.camStatus.textContent = "no pose - step into view";
  else if (lastMove) {
    const r = lastMove;
    const move = r.ducking ? "SQUAT" : r.airborne ? "JUMP" : r.armsUp ? "ARMS UP"
      : ["LEFT", "MIDDLE", "RIGHT"][r.lane];
    els.camStatus.textContent = `${move}   offset ${r.offset.toFixed(2)}   rise ${r.rise.toFixed(2)}`;
  } else els.camStatus.textContent = lightOk ? "tracking" : "tracking - more light helps";
}

// ---------------------------------------------------------------- HUD, results, history

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const totalMoves = (s) => s.jumps + s.squats + s.steps + s.jacks + s.reaches + s.knees;

function updateHud() {
  const s = game.stats;
  els.time.textContent = fmtTime(Math.ceil(game.timeLeft));
  els.phase.textContent = game.phaseName;
  els.score.textContent = s.score;
  if (s.score - lastScore >= 100) {
    els.score.classList.remove("pop");
    void els.score.offsetWidth;
    els.score.classList.add("pop");
  }
  lastScore = s.score;
  const mult = game.multiplier;
  els.combo.textContent = s.combo >= 2 ? `x${mult}  ·  ${s.combo} COMBO` : "";
  els.comboFill.style.width = `${mult >= 5 ? 100 : ((s.combo % 5) / 5) * 100}%`;
  els.kcal.textContent = Math.round(game.calories(settings.weight));
  els.moves.textContent = totalMoves(s);
  els.progressFill.style.width = `${(game.t / game.duration) * 100}%`;

  const cue = game.nextCue();
  if (!cue) {
    els.cue.classList.add("hidden");
    lastCueText = "";
  } else {
    els.cue.classList.remove("hidden");
    if (cue.text !== lastCueText) {
      els.cue.textContent = cue.text;
      els.cue.style.setProperty("--c", cue.color);
      lastCueText = cue.text;
    }
    els.cue.classList.toggle("urgent", cue.urgent);
  }
}

function showResults(e, completed) {
  const total = e.dodged + e.hits;
  const acc = total ? Math.round((e.dodged / total) * 100) + "%" : "-";
  els.resultsTitle.textContent = completed ? "Session complete" : "Session ended";
  els.resultsSub.textContent =
    `${NAMES[e.mode]}  ·  ${NAMES[e.difficulty]}  ·  ${THEME_BY_ID[e.theme].name}`;
  const items = [
    ["Score", e.score, "hero"],
    ["Time", fmtTime(e.seconds)], ["Accuracy", acc], ["kcal (est.)", e.kcal],
    ["Best combo", e.maxCombo], ["Cleared", e.dodged], ["Missed", e.hits],
  ];
  els.resultsGrid.innerHTML = items
    .map(([k, v, cls], i) =>
      `<div class="stat ${cls || ""}" style="animation-delay:${i * 60}ms"><div class="v">${v}</div><div class="k">${k.toUpperCase()}</div></div>`)
    .join("");
  const moves = [
    ["Jumps", e.jumps, OBST.hurdle.color], ["Squats", e.squats, OBST.beam.color], ["Steps", e.steps, OBST.wall.color],
  ];
  if (e.mode === "full") {
    moves.push(["Star jumps", e.jacks, OBST.gate.color], ["Reaches", e.reaches, OBST.orbs.color],
      ["High knees", e.knees, OBST.sprint.color]);
  }
  els.resultsMoves.innerHTML = moves
    .map(([k, v, c]) => `<div class="move" style="--c:${c}"><b>${v}</b>${k}</div>`)
    .join("");
}

function saveHistory(entry) {
  const h = loadJSON(HISTORY_KEY, []);
  h.unshift(entry);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(h.slice(0, 30)));
}

function renderHistory() {
  const h = loadJSON(HISTORY_KEY, []).slice(0, 5);
  if (!h.length) {
    els.history.innerHTML = "";
    return;
  }
  const rows = h
    .map((e) => {
      const d = new Date(e.date).toLocaleDateString(undefined, { day: "numeric", month: "short" });
      const total = e.dodged + e.hits;
      const acc = total ? Math.round((e.dodged / total) * 100) + "%" : "-";
      const kind = `${NAMES[e.mode] || "Runner"} ${(NAMES[e.difficulty] || "").charAt(0)}`;
      return `<tr><td>${d}</td><td>${kind}</td><td>${fmtTime(e.seconds)}</td><td>${e.score}</td>` +
        `<td>${acc}</td><td>${e.kcal ?? "-"}</td></tr>`;
    })
    .join("");
  els.history.innerHTML =
    "<b>RECENT SESSIONS</b><table><tr><th>Date</th><th>Workout</th><th>Time</th><th>Score</th>" +
    "<th>Acc</th><th>kcal</th></tr>" + rows + "</table>";
}

// ---------------------------------------------------------------- main loop

function musicPace() {
  const p = game.phaseInfo();
  if (p.name === "Warm-up") sound.setPace(112, 0.4);
  else if (p.name === "Workout") sound.setPace(122 + 12 * p.k, 0.7 + 0.3 * p.k);
  else sound.setPace(104, 0.3);
}

function loop(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  // Run the pose model once per new video frame
  const v = els.video;
  if (mode === "camera" && landmarker && stream && v.readyState >= 2 && v.currentTime !== lastVideoTime) {
    lastVideoTime = v.currentTime;
    const res = landmarker.detectForVideo(v, now);
    const lm = res.landmarks && res.landmarks[0] ? res.landmarks[0] : null;
    handlePose(lm, now);
    drawCam(lm);
  }

  if (state === "countdown") {
    countdownT -= dt;
    const n = Math.ceil(countdownT);
    if (n !== lastCount && n > 0) {
      lastCount = n;
      sound.tick();
      setMessage(String(n), "count");
    }
    if (countdownT <= 0) {
      sound.go();
      startPlaying();
    }
    game.idle(dt);
  } else if (state === "playing") {
    const lost = mode === "camera" && (now - lastPoseAt) / 1000 > POSE_LOST_PAUSE;
    if (lost) {
      if (!lostShown) setMessage("Step back into view");
      lostShown = true;
    } else {
      if (lostShown) setMessage("");
      lostShown = false;
      musicPace();
      for (const ev of game.update(dt)) {
        if (ev.type === "hit") sound.bad();
        else if (ev.type === "miss") sound.miss();
        else if (ev.type === "dodge") sound.good(ev.combo);
        else if (ev.type === "multiplier") sound.levelUp();
        else if (ev.type === "knee") sound.knee();
        else if (ev.type === "sprint-start") sound.go();
      }
      updateHud();
      if (game.finished) endSession(true);
    }
  } else if (state !== "paused") {
    game.idle(dt);
  }

  if (goT > 0) {
    goT -= dt;
    if (goT <= 0 && state === "playing" && !lostShown) setMessage("");
  }

  game.render();
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------- input

const KEY_LEFT = ["ArrowLeft", "a", "A"];
const KEY_RIGHT = ["ArrowRight", "d", "D"];
const KEY_JUMP = ["ArrowUp", "w", "W", " "];
const KEY_DUCK = ["ArrowDown", "s", "S"];
const KEY_REACH = ["r", "R"];
const GAME_KEYS = [...KEY_LEFT, ...KEY_RIGHT, ...KEY_JUMP, ...KEY_DUCK, ...KEY_REACH, "j", "J", "k", "K"];

window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
  const k = e.key;
  if (k === "Escape") {
    if (sessionStarted) endSession(false);
    else if (state !== "menu" && state !== "results") backToMenu();
    return;
  }
  if ((k === "p" || k === "P") && (state === "playing" || state === "paused")) return togglePause();
  if (k === "v" || k === "V") {
    camView = { "": "large", large: "off", off: "" }[camView];
    return placeCam();
  }
  if ((k === "c" || k === "C") && mode === "camera" && sessionStarted) return beginCalibration();
  if (mode !== "keyboard" || state !== "playing") return;
  if (GAME_KEYS.includes(k)) e.preventDefault();
  if (e.repeat) return;
  if (KEY_LEFT.includes(k)) game.moveLane(-1);
  else if (KEY_RIGHT.includes(k)) game.moveLane(1);
  else if (KEY_JUMP.includes(k)) game.jump();
  else if (KEY_DUCK.includes(k)) game.setDucking(true);
  else if (KEY_REACH.includes(k)) game.setReach(true);
  else if (k === "j" || k === "J") game.jack();
  else if (k === "k" || k === "K") game.kneeLift();
});

window.addEventListener("keyup", (e) => {
  if (mode !== "keyboard") return;
  if (KEY_DUCK.includes(e.key)) game.setDucking(false);
  if (KEY_REACH.includes(e.key)) game.setReach(false);
});

// Swipe controls for test mode on touch screens
let touch0 = null;
els.game.addEventListener("touchstart", (e) => {
  const t = e.changedTouches[0];
  touch0 = { x: t.clientX, y: t.clientY };
}, { passive: true });
els.game.addEventListener("touchend", (e) => {
  if (!touch0 || mode !== "keyboard" || state !== "playing") return;
  const t = e.changedTouches[0];
  const dx = t.clientX - touch0.x;
  const dy = t.clientY - touch0.y;
  touch0 = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 30) {
    if (game.mode === "full") game.jack(); // tap = star jump
    return;
  }
  if (Math.abs(dx) > Math.abs(dy)) game.moveLane(dx > 0 ? 1 : -1);
  else if (dy < 0) game.jump();
  else {
    game.setDucking(true);
    setTimeout(() => game.setDucking(false), 600);
  }
}, { passive: true });

document.addEventListener("visibilitychange", () => {
  if (document.hidden && state === "playing") togglePause();
  if (!document.hidden && sessionStarted) keepAwake(true);
});

window.addEventListener("resize", () => game.resize());

$("btn-camera").addEventListener("click", startCameraSession);
$("btn-keyboard").addEventListener("click", startKeyboardSession);
$("btn-again").addEventListener("click", backToMenu);
$("btn-retry").addEventListener("click", () => (lastMode === "camera" ? startCameraSession() : startKeyboardSession()));
$("btn-setup-skip").addEventListener("click", () => beginCalibration());
$("btn-setup-back").addEventListener("click", backToMenu);
$("btn-resume").addEventListener("click", togglePause);
$("btn-recal").addEventListener("click", beginCalibration);
$("btn-end").addEventListener("click", () => endSession(false));

buildMaps();
applySettings();
refreshCameraList();
renderHistory();
setState("menu");
requestAnimationFrame(loop);
