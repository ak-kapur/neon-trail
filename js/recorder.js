// Records raw pose landmarks + labels per frame, for training a move
// classifier later. Labels come from the rule-based detector, so they are
// noisy: review/clean them before training.
const r3 = (v) => Math.round(v * 1000) / 1000;

export class PoseRecorder {
  constructor() {
    this.frames = [];
    this.enabled = false;
    this.meta = {};
    this.t0 = 0;
  }

  start(meta) {
    this.frames = [];
    this.enabled = true;
    this.meta = { ...meta, startedAt: new Date().toISOString() };
    this.t0 = performance.now();
  }

  stop() {
    this.enabled = false;
  }

  add(landmarks, labels) {
    if (!this.enabled) return;
    this.frames.push({
      t: Math.round(performance.now() - this.t0),
      lm: landmarks.map((p) => [r3(p.x), r3(p.y), r3(p.z), r3(p.visibility ?? 0)]),
      ...labels,
    });
  }

  hasData() {
    return this.frames.length > 0;
  }

  download() {
    const payload = {
      meta: this.meta,
      landmarkFormat: "mediapipe-pose-33, each [x, y, z, visibility], x/y normalized, not mirrored",
      labelFormat: "lane 0-2, duck 0/1, air 0/1, jump 1 on take-off frame, expected = next obstacle type",
      frames: this.frames,
    };
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `pose-session-${this.meta.startedAt.replace(/[:.]/g, "-")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
}
