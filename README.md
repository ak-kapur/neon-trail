# Neon Trail

A webcam workout game that runs in the browser. You run down a three-lane neon trail and
clear obstacles with your own body: step left or right to change lanes, jump hurdles, squat
under beams, and in Full Body mode do star jumps, overhead reaches and high knees. Pose
tracking runs on your device, and the camera feed never leaves the browser.

Works on laptops and phones: prop the phone up 2-3 m away and use the front camera.

## Features

- **Two workouts:** *Runner* (steps, jumps, squats) and *Full Body* (adds star gates,
  sky orbs and high-knee sprint zones).
- **Three difficulties:** Easy, Medium and Hard. They change speed, obstacle density,
  back-to-back combos, and how deep a squat or high a jump has to be.
- **Five maps:** Sunset Drive, Neon City, Aurora Peaks, Ember Canyon and Deep Space. Each
  has its own sky, roadside scenery and weather particles.
- **Camera setup check:** a live checklist (full body in view, distance, centred, light)
  that moves on by itself once everything is green, then a 1.5 s calibration.
- **Feel:** next-move prompts, combo multiplier, particle bursts, camera lean, speed lines,
  and a procedural beat that follows the workout phase.
- **Results:** score, accuracy, best combo, a count for every move, and a calorie
  estimate (MET x body weight x time). Recent sessions are kept in local storage.

| Obstacle | Colour | Move |
|---|---|---|
| Hurdle | orange | jump |
| Beam | cyan | squat |
| Wall (1-2 lanes) | pink | step into an open lane |
| Star gate | lime | star jump (arms up, feet wide) |
| Sky orbs | violet | both arms overhead |
| Sprint zone | yellow | high knees until the counter is full |

## How it works

- **Pose tracking:** MediaPipe Tasks Vision `PoseLandmarker`, Lite or Full model, run once
  per new video frame (GPU delegate, CPU fallback).
- **Move detection:** calibration measures your standing body centre and torso length.
  All thresholds are in torso lengths, so detection works at any distance. Lanes use
  hysteresis. A jump fires once per take-off and a squat lasts while you hold it. Star
  jumps, reaches and knee lifts come from wrist, ankle and knee positions relative to
  the torso. The sensitivity setting scales every threshold.
- **Game:** pseudo-3D on a 2D canvas, no engine. A timed session runs warm-up, workout
  and cool-down phases that set speed and how often obstacles appear. Getting hit breaks
  your combo but never ends the session.

## Run locally

The camera needs `localhost` or HTTPS.

```
python -m http.server 8765
```

Open http://localhost:8765. **Keyboard test** lets you play without a camera.

| Key | Action |
|---|---|
| Left / Right, A / D | change lane |
| Up, W, Space | jump |
| Down, S (hold) | squat |
| J / R (hold) / K | star jump / reach / knee lift |
| P | pause |
| C | recalibrate |
| V | camera preview: small, large, hidden |
| Esc | end session |

On a touch screen in test mode, swipe to move, jump and squat.

## Project layout

```
index.html        page, HUD, menus
css/style.css     styles
js/main.js        app state machine, pose loop, camera setup, HUD, settings, history
js/game.js        obstacles, scoring, phases, effects, canvas rendering
js/themes.js      the five maps
js/pose.js        camera, PoseLandmarker, MoveDetector, frame check
js/sound.js       Web Audio effects and procedural music
js/recorder.js    pose data recorder (not wired in yet, kept for classifier work)
```

No build step and no dependencies to install. MediaPipe and fonts load from CDNs.

## Roadmap

- Move classifier trained on recorded pose data (TF.js)
- Form feedback from joint angles (squat depth, knee alignment)
- Adaptive difficulty based on reaction time and accuracy
- AI coach summary after each session (served from a backend, no API key in the browser)
