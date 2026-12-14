// Webcam + MediaPipe pose landmarks + rule-based move detection.
import {
  PoseLandmarker,
  FilesetResolver,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_BASE = "https://storage.googleapis.com/mediapipe-models/pose_landmarker";
const MODELS = {
  lite: `${MODEL_BASE}/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`,
  full: `${MODEL_BASE}/pose_landmarker_full/float16/1/pose_landmarker_full.task`,
};

// MediaPipe pose landmark indices
export const LM = {
  NOSE: 0,
  L_SHOULDER: 11, R_SHOULDER: 12,
  L_ELBOW: 13, R_ELBOW: 14,
  L_WRIST: 15, R_WRIST: 16,
  L_HIP: 23, R_HIP: 24,
  L_KNEE: 25, R_KNEE: 26,
  L_ANKLE: 27, R_ANKLE: 28,
};

export const SKELETON = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
];

export async function listCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === "videoinput");
}

export async function startCamera(video, deviceId) {
  const video_ = { width: { ideal: 640 }, height: { ideal: 480 } };
  if (deviceId) video_.deviceId = { exact: deviceId };
  else video_.facingMode = "user";
  const stream = await navigator.mediaDevices.getUserMedia({ video: video_, audio: false });
  video.srcObject = stream;
  await video.play();
  return stream;
}

export async function createLandmarker(quality = "lite") {
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
  const make = (delegate) =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODELS[quality] || MODELS.lite, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  try {
    return await make("GPU");
  } catch (err) {
    console.warn("GPU delegate failed, falling back to CPU", err);
    return make("CPU");
  }
}

// All thresholds are in torso lengths (shoulder center to hip center),
// so they work at any distance from the camera.
export const DEFAULTS = {
  smoothing: 0.5,     // EMA weight of the newest sample
  laneEnter: 0.55,    // sideways offset to enter a side lane
  laneExit: 0.35,     // offset below which you are back in the middle
  jumpRise: 0.2,      // body rise that counts as a jump
  jumpReset: 0.08,    // must drop below this before the next jump counts
  duckDrop: 0.3,      // body drop that counts as a squat
  duckRelease: 0.18,  // rise back above this to stand up
  armsUp: 0.35,       // both wrists this far above the shoulders
  jackSpread: 0.9,    // ankle spread for a star jump
  kneeLift: 0.45,     // one knee this much higher than the other
  minVisibility: 0.5,
  calibSamples: 45,   // about 1.5 s of still frames
  baselineDrift: 0.003, // slow re-centering of standing height
};

// Sensitivity scales every threshold; difficulty makes the exercise moves deeper.
export function detectorConfig(sensitivity = "medium", difficulty = "medium") {
  const s = { low: 1.25, medium: 1, high: 0.8 }[sensitivity] ?? 1;
  const d = { easy: 0.85, medium: 1, hard: 1.2 }[difficulty] ?? 1;
  const D = DEFAULTS;
  return {
    laneEnter: D.laneEnter * s,
    laneExit: D.laneExit * s,
    jumpRise: D.jumpRise * s * d,
    duckDrop: D.duckDrop * s * d,
    duckRelease: D.duckRelease * s * d,
    armsUp: D.armsUp * s,
    jackSpread: D.jackSpread * s * d,
    kneeLift: D.kneeLift * s * d,
  };
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Is the whole body in a usable position? Used by the setup screen.
export function frameCheck(lm, m, aspect) {
  if (!lm) return { body: false, distance: false, centred: false, distanceHint: "No one in view" };
  const vis = (i) => (lm[i].visibility ?? 0) > 0.5;
  const head = vis(LM.NOSE) && lm[LM.NOSE].y > 0.02;
  const feet = vis(LM.L_ANKLE) && vis(LM.R_ANKLE) && lm[LM.L_ANKLE].y < 0.98 && lm[LM.R_ANKLE].y < 0.98;
  const body = !!m && head && feet;
  let distance = false;
  let distanceHint = "Step back";
  if (m) {
    if (m.torso > 0.28) distanceHint = "Too close, step back";
    else if (m.torso < 0.1) distanceHint = "Too far, come closer";
    else {
      distance = true;
      distanceHint = "Good distance";
    }
  }
  const centred = !!m && Math.abs(m.x / aspect - 0.5) < 0.18;
  return { body, distance, centred, distanceHint };
}

export class MoveDetector {
  constructor(cfg = {}) {
    this.setConfig(cfg);
    this.reset();
  }

  setConfig(cfg) {
    this.cfg = { ...DEFAULTS, ...cfg };
  }

  reset() {
    this.baseline = null;
    this.samples = [];
    this.smooth = null;
    this.lane = 1;
    this.ducking = false;
    this.airborne = false;
    this.armsUp = false;
    this.jackReady = true;
    this.kneeReady = true;
  }

  get calibProgress() {
    return Math.min(1, this.samples.length / this.cfg.calibSamples);
  }

  // Body center, torso size and limb features from landmarks. x is mirrored
  // (selfie view) and scaled by aspect so x and y share the same units.
  static measure(lm, aspect, minVis = DEFAULTS.minVisibility) {
    for (const i of [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP]) {
      if ((lm[i].visibility ?? 1) < minVis) return null;
    }
    const vis = (i) => (lm[i].visibility ?? 1) >= minVis;
    const sx = ((lm[11].x + lm[12].x) / 2) * aspect;
    const sy = (lm[11].y + lm[12].y) / 2;
    const hx = ((lm[23].x + lm[24].x) / 2) * aspect;
    const hy = (lm[23].y + lm[24].y) / 2;
    const torso = Math.hypot(sx - hx, sy - hy);
    if (torso < 0.03) return null;

    // Lowest wrist height above the shoulders (both arms must be up)
    const arm = vis(LM.L_WRIST) && vis(LM.R_WRIST)
      ? Math.min(sy - lm[LM.L_WRIST].y, sy - lm[LM.R_WRIST].y) / torso
      : null;
    const spread = vis(LM.L_ANKLE) && vis(LM.R_ANKLE)
      ? (Math.abs(lm[LM.L_ANKLE].x - lm[LM.R_ANKLE].x) * aspect) / torso
      : null;
    const knee = vis(LM.L_KNEE) && vis(LM.R_KNEE)
      ? (lm[LM.R_KNEE].y - lm[LM.L_KNEE].y) / torso
      : null;
    return { x: aspect - (sx + hx) / 2, y: (sy + hy) / 2, torso, arm, spread, knee };
  }

  // Returns true once enough steady samples are collected.
  addCalibrationSample(m) {
    if (!m) {
      this.samples = [];
      return false;
    }
    const first = this.samples[0];
    if (
      first &&
      (Math.abs(m.x - first.x) > 0.25 * first.torso ||
        Math.abs(m.y - first.y) > 0.15 * first.torso)
    ) {
      this.samples = []; // moved too much, start over
    }
    this.samples.push(m);
    if (this.samples.length < this.cfg.calibSamples) return false;

    const med = (k) => median(this.samples.map((s) => s[k]));
    this.baseline = { x: med("x"), y: med("y"), torso: med("torso") };
    this.smooth = { x: this.baseline.x, y: this.baseline.y };
    this.lane = 1;
    this.ducking = false;
    this.airborne = false;
    this.armsUp = false;
    this.samples = [];
    return true;
  }

  update(m) {
    if (!this.baseline || !m) return null;
    const c = this.cfg;
    const b = this.baseline;
    this.smooth.x += c.smoothing * (m.x - this.smooth.x);
    this.smooth.y += c.smoothing * (m.y - this.smooth.y);

    const offset = (this.smooth.x - b.x) / b.torso; // negative = your left
    const rise = (b.y - this.smooth.y) / b.torso;   // positive = up

    // Lanes with hysteresis
    if (this.lane === 1) {
      if (offset < -c.laneEnter) this.lane = 0;
      else if (offset > c.laneEnter) this.lane = 2;
    } else if (this.lane === 0) {
      if (offset > c.laneEnter) this.lane = 2;
      else if (offset > -c.laneExit) this.lane = 1;
    } else {
      if (offset < -c.laneEnter) this.lane = 0;
      else if (offset < c.laneExit) this.lane = 1;
    }

    // Jump is an event, fired once per take-off
    let jumped = false;
    if (!this.airborne && rise > c.jumpRise) {
      this.airborne = true;
      jumped = true;
    } else if (this.airborne && rise < c.jumpReset) {
      this.airborne = false;
    }

    // Squat is a held state
    if (!this.ducking && -rise > c.duckDrop) this.ducking = true;
    else if (this.ducking && -rise < c.duckRelease) this.ducking = false;

    // Arms overhead (held), reach fires on the way up
    let reached = false;
    if (m.arm != null) {
      if (!this.armsUp && m.arm > c.armsUp) {
        this.armsUp = true;
        reached = true;
      } else if (this.armsUp && m.arm < c.armsUp * 0.4) {
        this.armsUp = false;
      }
    }

    // Star jump: arms up and feet wide, once until the arms come down
    let jack = false;
    if (this.armsUp && this.jackReady && m.spread != null && m.spread > c.jackSpread) {
      jack = true;
      this.jackReady = false;
    }
    if (!this.armsUp) this.jackReady = true;

    // High knee: one knee clearly above the other, once until level again
    let knee = false;
    if (m.knee != null) {
      if (this.kneeReady && Math.abs(m.knee) > c.kneeLift) {
        knee = true;
        this.kneeReady = false;
      } else if (Math.abs(m.knee) < c.kneeLift * 0.4) {
        this.kneeReady = true;
      }
    }

    // Follow slow drift (stepping closer/further) while standing normally
    if (!this.ducking && !this.airborne && Math.abs(rise) < 0.1) {
      b.y += c.baselineDrift * (this.smooth.y - b.y);
    }

    return {
      lane: this.lane, jumped, airborne: this.airborne, ducking: this.ducking,
      armsUp: this.armsUp, reached, jack, knee, offset, rise,
    };
  }
}
