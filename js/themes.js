// Map themes: sky, ground colours, roadside scenery and ambient particles.
// Each draw function gets the Game (g) for projection, size and time.

// Stable pseudo-random number in [0, 1) from a seed
export const rnd = (s) => {
  const x = Math.sin(s * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function stars(g, ctx, count, seed = 1, maxY = 0.95) {
  ctx.fillStyle = "#fff";
  for (let i = 0; i < count; i++) {
    const x = rnd(i + seed) * (g.W + 120) - 60 + g.skyShift * 0.3;
    const y = rnd(i * 3.1 + seed) * g.horizon * maxY;
    const r = rnd(i * 7.7) * 1.5 + 0.4;
    ctx.globalAlpha = 0.35 + 0.35 * Math.sin(g.time * 1.5 + i);
    ctx.fillRect(x, y, r, r);
  }
  ctx.globalAlpha = 1;
}

// Silhouette from a height list across the screen width
function ridge(g, ctx, heights, scale, fill, stroke, shift = 0) {
  const n = heights.length;
  const W = g.W + 200;
  ctx.beginPath();
  ctx.moveTo(-100 + shift, g.horizon + 1);
  for (let i = 0; i < n; i++) {
    ctx.lineTo(-100 + shift + (i / (n - 1)) * W, g.horizon - heights[i] * g.H * scale);
  }
  ctx.lineTo(-100 + shift + W, g.horizon + 1);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

const peaks = (n, seed, sharp) =>
  Array.from({ length: n }, (_, i) => {
    const base = 0.3 + 0.7 * Math.abs(Math.sin(i * 0.9 + seed));
    return (i % 2 ? base : base * (sharp ? 0.45 : 0.75)) * (0.6 + 0.4 * rnd(i + seed));
  });

// ---------------------------------------------------------------- Sunset Drive
const sunsetRidge = peaks(40, 3, false);

const sunset = {
  id: "sunset",
  name: "Sunset Drive",
  tagline: "Striped sun, endless grid",
  colors: {
    skyTop: "#07030f", skyBottom: "#3a0d5c",
    groundTop: "#1a0636", groundBottom: "#07030f",
    grid: "#a43dff", edge: "#ff3d8b", lane: "#22d3ee",
    trail: "rgba(10, 3, 24, 0.75)", fog: "#ff3d8b", accent: "#22d3ee", ribbon: "#a43dff",
  },
  ambient: { type: "dust", count: 50, color: "#ff8fc4" },
  drawSky(g, ctx) {
    stars(g, ctx, 90);
    const r = g.H * 0.17;
    const cx = g.W / 2 + g.skyShift;
    const cy = g.horizon - r * 0.35;
    const sg = ctx.createLinearGradient(0, cy - r, 0, cy + r);
    sg.addColorStop(0, "#ffcf5a");
    sg.addColorStop(0.55, "#ff3d8b");
    sg.addColorStop(1, "#a43dff");
    ctx.save();
    ctx.beginPath();
    ctx.rect(-100, -100, g.W + 200, g.horizon + 100);
    ctx.clip();
    g.glow("#ff3d8b", 50);
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    g.glow(null);
    ctx.fillStyle = "#3a0d5c";
    for (let i = 0; i < 7; i++) {
      // stripes drift down slowly
      const p = ((i + (g.time * 0.25) % 1) / 7);
      ctx.fillRect(cx - r, cy + r * (p * 1.1 - 0.05), r * 2, 1 + p * 7);
    }
    ctx.restore();
    ridge(g, ctx, sunsetRidge, 0.1, "#14062b", "#7c3aed", g.skyShift * 0.6);
  },
  side: {
    spacing: 10,
    draw(g, ctx, side, z, seed) {
      // Neon light posts
      const x = side * (3.3 + 1.2);
      const h = 4.2;
      g.box(x - 0.08, x + 0.08, 0, h, z, z + 0.16, "#7c3aed", 1);
      const [px, py, s] = g.proj(x - side * 0.6, h, z);
      g.glow(seed % 2 ? "#ff3d8b" : "#22d3ee", 22);
      ctx.fillStyle = seed % 2 ? "#ff7ab0" : "#7af0ff";
      ctx.fillRect(px - s * 0.7, py - s * 0.06, s * 1.4, s * 0.12);
      g.glow(null);
    },
  },
};

// ---------------------------------------------------------------- Neon City
const skyline = Array.from({ length: 70 }, (_, i) => ({
  w: 0.012 + rnd(i * 2.3) * 0.025,
  h: 0.04 + rnd(i * 5.1) * 0.16 + (Math.abs(i - 35) < 12 ? 0.05 : 0),
}));

const city = {
  id: "city",
  name: "Neon City",
  tagline: "Rain-slick towers at midnight",
  colors: {
    skyTop: "#01030c", skyBottom: "#0c2142",
    groundTop: "#071428", groundBottom: "#02050d",
    grid: "#2f7dff", edge: "#22d3ee", lane: "#ff3d8b",
    trail: "rgba(2, 8, 20, 0.8)", fog: "#2f7dff", accent: "#ff3d8b", ribbon: "#22d3ee",
  },
  ambient: { type: "rain", count: 140, color: "#9fd8ff" },
  drawSky(g, ctx) {
    stars(g, ctx, 30, 9, 0.5);
    // Moon
    const mx = g.W * 0.78 + g.skyShift * 0.4;
    const my = g.horizon * 0.28;
    g.glow("#bcd7ff", 40);
    ctx.fillStyle = "#e6efff";
    ctx.beginPath();
    ctx.arc(mx, my, g.H * 0.05, 0, Math.PI * 2);
    ctx.fill();
    g.glow(null);
    // Far skyline with lit windows
    let x = -100 + g.skyShift * 0.5;
    const total = g.W + 200;
    for (let i = 0; i < skyline.length && x < g.W + 100; i++) {
      const b = skyline[i];
      const w = b.w * total;
      const h = b.h * g.H;
      ctx.fillStyle = "#050b1c";
      ctx.fillRect(x, g.horizon - h, w - 2, h + 1);
      ctx.fillStyle = i % 3 ? "rgba(255, 61, 139, 0.55)" : "rgba(34, 211, 238, 0.55)";
      for (let wy = g.horizon - h + 5; wy < g.horizon - 4; wy += 7) {
        for (let wx = x + 3; wx < x + w - 5; wx += 6) {
          if (rnd(wx * 0.37 + wy * 1.3) > 0.72) ctx.fillRect(wx, wy, 2, 3);
        }
      }
      x += w;
    }
  },
  side: {
    spacing: 7,
    draw(g, ctx, side, z, seed) {
      // Towers with window bands
      const x0 = side * (3.3 + 1.6 + rnd(seed) * 1.5);
      const w = 2 + rnd(seed * 3) * 2.5;
      const h = 6 + rnd(seed * 7) * 16;
      const xa = side > 0 ? x0 : x0 - w;
      const xb = side > 0 ? x0 + w : x0;
      const col = rnd(seed * 11) > 0.5 ? "#ff3d8b" : "#22d3ee";
      g.box(xa, xb, 0, h, z, z + 4, col, 0.9, "#060d20");
      // Window bands on the face toward the trail
      const xf = side > 0 ? xa : xb;
      ctx.strokeStyle = hexA(col, 0.5);
      ctx.lineWidth = 1;
      for (let y = 1.2; y < h - 0.5; y += 1.4) {
        const [ax, ay] = g.proj(xf, y, z + 0.3);
        const [bx, by] = g.proj(xf, y, z + 3.7);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
    },
  },
};

// ---------------------------------------------------------------- Aurora Peaks
const auroraPeaks = peaks(30, 7, true);
const auroraNear = peaks(22, 13, true);

const aurora = {
  id: "aurora",
  name: "Aurora Peaks",
  tagline: "Ice, snow and northern lights",
  colors: {
    skyTop: "#010812", skyBottom: "#0b3346",
    groundTop: "#0d3a4a", groundBottom: "#03121a",
    grid: "#5ef2d6", edge: "#7dffe0", lane: "#b6e3ff",
    trail: "rgba(4, 22, 32, 0.75)", fog: "#5ef2d6", accent: "#7dffe0", ribbon: "#5ef2d6",
  },
  ambient: { type: "snow", count: 120, color: "#ffffff" },
  drawSky(g, ctx) {
    stars(g, ctx, 110, 5, 0.8);
    // Aurora ribbons
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const bands = [["#3dffb0", 0.18, 0], ["#3dc6ff", 0.26, 2], ["#b36bff", 0.12, 4]];
    for (const [col, yk, ph] of bands) {
      const baseY = g.horizon * (0.25 + yk);
      for (let i = 0; i < 2; i++) {
        ctx.beginPath();
        for (let x = -100; x <= g.W + 100; x += 20) {
          const y = baseY + Math.sin(x * 0.006 + g.time * 0.4 + ph + i) * g.H * 0.04
            + Math.sin(x * 0.017 - g.time * 0.7 + ph) * g.H * 0.015;
          if (x === -100) ctx.moveTo(x + g.skyShift * 0.3, y);
          else ctx.lineTo(x + g.skyShift * 0.3, y);
        }
        ctx.strokeStyle = hexA(col, 0.18);
        ctx.lineWidth = g.H * (0.05 - i * 0.025);
        ctx.stroke();
      }
    }
    ctx.restore();
    ridge(g, ctx, auroraPeaks, 0.16, "#0e2a3d", "rgba(190, 240, 255, 0.5)", g.skyShift * 0.4);
    ridge(g, ctx, auroraNear, 0.08, "#123a4d", "rgba(220, 250, 255, 0.7)", g.skyShift * 0.8);
  },
  side: {
    spacing: 8,
    draw(g, ctx, side, z, seed) {
      // Ice crystals
      const x = side * (3.3 + 1.5 + rnd(seed) * 3);
      const h = 2 + rnd(seed * 5) * 4;
      const w = 0.5 + rnd(seed * 9) * 0.5;
      const top = g.proj(x, h, z);
      const l = g.proj(x - w, h * 0.35, z);
      const r = g.proj(x + w, h * 0.35, z);
      const b = g.proj(x, 0, z);
      g.glow("#7dffe0", 16);
      g.poly([top, r, b, l], "rgba(125, 255, 224, 0.18)", "#bff8ff", 1.5);
      g.glow(null);
    },
  },
};

// ---------------------------------------------------------------- Ember Canyon
const canyonFar = peaks(34, 21, false);
const canyonNear = peaks(18, 29, true);

const ember = {
  id: "ember",
  name: "Ember Canyon",
  tagline: "Lava light and rising sparks",
  colors: {
    skyTop: "#0d0202", skyBottom: "#5a1405",
    groundTop: "#2a0904", groundBottom: "#080101",
    grid: "#ff6a1a", edge: "#ffb02e", lane: "#ff5a2e",
    trail: "rgba(16, 3, 2, 0.8)", fog: "#ff5a1a", accent: "#ffb02e", ribbon: "#ff6a1a",
  },
  ambient: { type: "embers", count: 90, color: "#ffb347" },
  drawSky(g, ctx) {
    // Heat haze sun
    const cx = g.W / 2 + g.skyShift;
    const cy = g.horizon - g.H * 0.04;
    const r = g.H * 0.3;
    const sg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    sg.addColorStop(0, "rgba(255, 170, 60, 0.9)");
    sg.addColorStop(0.25, "rgba(255, 90, 30, 0.45)");
    sg.addColorStop(1, "rgba(255, 60, 20, 0)");
    ctx.fillStyle = sg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ridge(g, ctx, canyonFar, 0.14, "#2a0703", "rgba(255, 110, 40, 0.6)", g.skyShift * 0.4);
    ridge(g, ctx, canyonNear, 0.07, "#170302", "rgba(255, 160, 60, 0.8)", g.skyShift * 0.8);
  },
  side: {
    spacing: 9,
    draw(g, ctx, side, z, seed) {
      // Rock spires with glowing cracks
      const x = side * (3.3 + 1.5 + rnd(seed) * 3);
      const h = 2.5 + rnd(seed * 3) * 5;
      const w = 0.8 + rnd(seed * 5) * 0.8;
      const top = g.proj(x + side * 0.3, h, z);
      const l = g.proj(x - w, 0, z);
      const r = g.proj(x + w, 0, z);
      g.poly([top, r, l], "#1a0402", "#ff6a1a", 1.2);
      const [cx0, cy0] = g.proj(x, h * 0.15, z - 0.01);
      const [cx1, cy1] = g.proj(x + side * 0.15, h * 0.7, z - 0.01);
      g.glow("#ff6a1a", 12);
      ctx.strokeStyle = "#ffb02e";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx0, cy0);
      ctx.lineTo((cx0 + cx1) / 2 + 4, (cy0 + cy1) / 2);
      ctx.lineTo(cx1, cy1);
      ctx.stroke();
      g.glow(null);
    },
  },
};

// ---------------------------------------------------------------- Deep Space
const space = {
  id: "space",
  name: "Deep Space",
  tagline: "A light bridge through the stars",
  noGround: true,
  colors: {
    skyTop: "#000000", skyBottom: "#0b0524",
    groundTop: "#000000", groundBottom: "#000000",
    grid: "#6b5bff", edge: "#8a7dff", lane: "#ff7ad9",
    trail: "rgba(30, 20, 80, 0.55)", fog: "#6b5bff", accent: "#ff7ad9", ribbon: "#8a7dff",
  },
  ambient: { type: "warp", count: 110, color: "#cfd6ff" },
  drawSky(g, ctx) {
    // Nebula clouds
    const blobs = [[0.25, 0.35, "#7b2cff"], [0.7, 0.55, "#2c6bff"], [0.5, 0.8, "#ff2c9c"]];
    for (const [bx, by, col] of blobs) {
      const x = bx * g.W + g.skyShift * 0.3;
      const y = by * g.H * 0.6;
      const r = g.H * 0.4;
      const ng = ctx.createRadialGradient(x, y, 0, x, y, r);
      ng.addColorStop(0, hexA(col, 0.22));
      ng.addColorStop(1, hexA(col, 0));
      ctx.fillStyle = ng;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    stars(g, ctx, 180, 17, 1.6);
    // Ringed planet
    const px = g.W * 0.2 + g.skyShift * 0.5;
    const py = g.H * 0.2;
    const pr = g.H * 0.08;
    const pg = ctx.createLinearGradient(px - pr, py - pr, px + pr, py + pr);
    pg.addColorStop(0, "#ff9ad5");
    pg.addColorStop(1, "#3a1a7a");
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 200, 240, 0.7)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(px, py, pr * 1.9, pr * 0.45, -0.35, 0, Math.PI * 2);
    ctx.stroke();
  },
  side: {
    spacing: 9,
    draw(g, ctx, side, z, seed) {
      // Tumbling asteroids at different heights
      const x = side * (3.3 + 2 + rnd(seed) * 6);
      const y = -1 + rnd(seed * 3) * 6;
      const [cx, cy, s] = g.proj(x, y, z);
      const r = s * (0.4 + rnd(seed * 5) * 0.8);
      const rot = g.time * (rnd(seed * 7) - 0.5) * 2;
      const pts = [];
      for (let i = 0; i < 7; i++) {
        const a = rot + (i / 7) * Math.PI * 2;
        const rr = r * (0.7 + rnd(seed * 13 + i) * 0.4);
        pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
      }
      g.poly(pts, "#1b1638", "rgba(170, 160, 255, 0.7)", 1.2);
    },
  },
};

export const THEMES = [sunset, city, aurora, ember, space];
export const THEME_BY_ID = Object.fromEntries(THEMES.map((t) => [t.id, t]));
