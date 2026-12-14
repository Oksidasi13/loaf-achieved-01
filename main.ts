// Loaf Achieved — a flour-dusted robot's first sourdough.
//
// One 1024x1024 PNG, painted from scratch with signed-distance shapes:
// a tiny earnest kitchen robot, apron and face white with flour, hoists a
// hilariously lopsided sourdough loaf on a wooden board. The loaf leans,
// droops over the board's edge, and squashes the robot's chef hat; the
// robot squints with pride anyway. Node standard library only, seeded
// flour speckles, so every run is byte-identical.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const px = new Uint8ClampedArray(W * H * 3);

// ---------- colour helpers ----------
type Col = [number, number, number, number];
const C = (hex: string, a = 1): Col => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
  a,
];
const mix = (c1: Col, c2: Col, t: number): Col => [
  c1[0] + (c2[0] - c1[0]) * t,
  c1[1] + (c2[1] - c1[1]) * t,
  c1[2] + (c2[2] - c1[2]) * t,
  c1[3] + (c2[3] - c1[3]) * t,
];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
// Vertical gradient paint.
const vgrad = (y0: number, y1: number, c1: Col, c2: Col) => (_x: number, y: number) =>
  mix(c1, c2, clamp01((y - y0) / (y1 - y0)));
// Radial gradient paint (light pooling).
const rgrad = (cx: number, cy: number, r: number, c1: Col, c2: Col) => (x: number, y: number) =>
  mix(c1, c2, clamp01(Math.hypot(x - cx, y - cy) / r));
// Plump form shading: lit from the upper left, warm shadow lower right.
const blob = (cx: number, cy: number, rx: number, ry: number, light: Col, base: Col, dark: Col) =>
  (x: number, y: number) => {
    const t = clamp01(0.5 + ((x - cx) / rx) * 0.32 + ((y - cy) / ry) * 0.42);
    return t < 0.5 ? mix(light, base, t * 2) : mix(base, dark, (t - 0.5) * 2);
  };

// ---------- tiny SDF rasteriser ----------
type Sdf = (x: number, y: number) => number;
type Paint = (x: number, y: number) => Col;

function fill(sdf: Sdf, box: [number, number, number, number], paint: Paint, soft = 1.6) {
  const x0 = Math.max(0, Math.floor(box[0]));
  const y0 = Math.max(0, Math.floor(box[1]));
  const x1 = Math.min(W - 1, Math.ceil(box[2]));
  const y1 = Math.min(H - 1, Math.ceil(box[3]));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const cov = clamp01(0.5 - sdf(x, y) / soft);
      if (cov <= 0) continue;
      const c = paint(x, y);
      const a = cov * c[3];
      if (a <= 0) continue;
      const i = (y * W + x) * 3;
      px[i] = px[i] * (1 - a) + c[0] * a;
      px[i + 1] = px[i + 1] * (1 - a) + c[1] * a;
      px[i + 2] = px[i + 2] * (1 - a) + c[2] * a;
    }
  }
}
const solid = (c: Col): Paint => () => c;

function ellSdf(cx: number, cy: number, rx: number, ry: number, rot = 0): Sdf {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    return (Math.hypot(lx / rx, ly / ry) - 1) * Math.min(rx, ry);
  };
}
function E(cx: number, cy: number, rx: number, ry: number, paint: Paint, rot = 0, soft = 1.6) {
  const r = Math.max(rx, ry) + soft + 2;
  fill(ellSdf(cx, cy, rx, ry, rot), [cx - r, cy - r, cx + r, cy + r], paint, soft);
}
function rrectSdf(cx: number, cy: number, hw: number, hh: number, rad: number, rot = 0): Sdf {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const lx = Math.abs(dx * cos + dy * sin) - (hw - rad);
    const ly = Math.abs(-dx * sin + dy * cos) - (hh - rad);
    return Math.hypot(Math.max(lx, 0), Math.max(ly, 0)) + Math.min(Math.max(lx, ly), 0) - rad;
  };
}
function RR(cx: number, cy: number, hw: number, hh: number, rad: number, paint: Paint, rot = 0, soft = 1.6) {
  const r = Math.hypot(hw, hh) + soft + 2;
  fill(rrectSdf(cx, cy, hw, hh, rad, rot), [cx - r, cy - r, cx + r, cy + r], paint, soft);
}
function segDist(x: number, y: number, x1: number, y1: number, x2: number, y2: number) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const t = clamp01(((x - x1) * vx + (y - y1) * vy) / (vx * vx + vy * vy || 1));
  return Math.hypot(x - (x1 + vx * t), y - (y1 + vy * t));
}
function CAP(x1: number, y1: number, x2: number, y2: number, r: number, paint: Paint, soft = 1.6) {
  fill(
    (x, y) => segDist(x, y, x1, y1, x2, y2) - r,
    [Math.min(x1, x2) - r - 2, Math.min(y1, y2) - r - 2, Math.max(x1, x2) + r + 2, Math.max(y1, y2) + r + 2],
    paint,
    soft,
  );
}
// A stroked curve through points (mouths, steam, score cuts, brows).
function CURVE(pts: [number, number][], r: number, paint: Paint, soft = 1.6) {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  fill(
    (x, y) => {
      let d = Infinity;
      for (let i = 0; i < pts.length - 1; i++)
        d = Math.min(d, segDist(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
      return d - r;
    },
    [Math.min(...xs) - r - 2, Math.min(...ys) - r - 2, Math.max(...xs) + r + 2, Math.max(...ys) + r + 2],
    paint,
    soft,
  );
}
function arcPts(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 24): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}
function POLY(pts: [number, number][], paint: Paint, soft = 1.6) {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  fill(
    (x, y) => {
      let d = Infinity;
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        d = Math.min(d, segDist(x, y, pts[j][0], pts[j][1], pts[i][0], pts[i][1]));
        if (pts[i][1] > y !== pts[j][1] > y && x < ((pts[j][0] - pts[i][0]) * (y - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0])
          inside = !inside;
      }
      return inside ? -d : d;
    },
    [Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, Math.max(...ys) + 2],
    paint,
    soft,
  );
}
// Four-point sparkle.
function SPARK(cx: number, cy: number, r: number, paint: Paint) {
  const w = r * 0.22;
  POLY(
    [[cx, cy - r], [cx + w, cy - w], [cx + r, cy], [cx + w, cy + w], [cx, cy + r], [cx - w, cy + w], [cx - r, cy], [cx - w, cy - w]],
    paint,
  );
}

// Seeded RNG so the flour falls the same way on every run.
let seed = 20261214;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

// ---------- palette ----------
const ink = C("#4a2c1a"); // warm brown outline
const cream = C("#fff3df");
const teal = C("#2e7f7a");
const tealDark = C("#1d5754");
const red = C("#c94f42");
const flour = C("#fffaf0");

// ---------- kitchen backdrop ----------
// Warm plaster wall, lighter where the morning pools in the middle.
fill(() => -1, [0, 0, W, H], (x, y) => {
  const base = mix(C("#f6cf9e"), C("#e39a63"), clamp01(y / H));
  const glow = 1 - clamp01(Math.hypot(x - 512, y - 380) / 720);
  return mix(base, C("#ffe9c4"), glow * 0.45);
});

// Arched window, left: pale sky, low sun, gingham curtains, a herb pot.
{
  const winSdf: Sdf = (x, y) =>
    Math.min(rrectSdf(196, 360, 118, 215, 26)(x, y), ellSdf(196, 168, 118, 96)(x, y));
  fill(winSdf, [60, 60, 335, 590], solid(C("#8a5a34")));
  const inner: Sdf = (x, y) =>
    Math.min(rrectSdf(196, 360, 104, 201, 20)(x, y), ellSdf(196, 172, 104, 84)(x, y));
  fill(inner, [80, 80, 315, 570], vgrad(90, 560, C("#fdf3d0"), C("#f7c98b")));
  E(150, 210, 44, 44, rgrad(150, 210, 70, C("#fff8dc"), C("#ffd98a", 0)), 0, 30); // sun glow
  E(150, 210, 30, 30, solid(C("#ffedb5")));
  E(120, 470, 130, 62, solid(C("#e8b478", 0.75))); // distant rooftops/hill
  E(285, 505, 120, 66, solid(C("#d99a5b", 0.8)));
  CAP(196, 96, 196, 558, 7, solid(C("#8a5a34"))); // muntins
  CAP(94, 330, 298, 330, 7, solid(C("#8a5a34")));
  // Curtains: soft gingham swags either side.
  const gingham = (base: Col): Paint => (x, y) => {
    const stripe = (Math.floor(x / 16) % 2 === 0 ? 0.16 : 0) + (Math.floor(y / 16) % 2 === 0 ? 0.16 : 0);
    return mix(base, C("#ffffff"), stripe);
  };
  POLY([[86, 110], [150, 130], [138, 430], [104, 470], [82, 300]], gingham(C("#d96a5a")));
  POLY([[306, 110], [244, 130], [256, 430], [290, 470], [310, 300]], gingham(C("#d96a5a")));
  RR(196, 572, 132, 16, 8, solid(C("#a06a3c"))); // sill
  // Herb pot on the sill.
  POLY([[238, 520], [282, 520], [274, 560], [246, 560]], solid(C("#b85c3e")));
  for (const [lx, ly, lr] of [[244, 500, -0.7], [260, 488, 0], [276, 500, 0.7]] as const)
    E(lx, ly, 10, 26, solid(C("#5d8f4e")), lr);
}

// Shelf with jars, right; a hanging pan; pendant lamp; string lights.
{
  RR(838, 300, 150, 13, 6, solid(C("#96633a")));
  RR(838, 306, 150, 5, 2, solid(C("#7c4f2b")));
  const jar = (cx: number, h: number, body: Col, lid: Col) => {
    RR(cx, 300 - h / 2 - 8, 34, h / 2, 12, blob(cx, 300 - h / 2, 34, h / 2, mix(body, cream, 0.45), body, mix(body, ink, 0.35)));
    RR(cx, 292 - h, 37, 10, 5, solid(lid));
    E(cx - 13, 300 - h / 2 - 16, 7, h / 4, solid(C("#ffffff", 0.35)));
  };
  jar(752, 92, C("#e9d8b8"), C("#b85c3e")); // flour jar
  jar(838, 70, C("#d98e4a"), C("#7c4f2b")); // honey
  jar(922, 104, C("#a8c3a0"), C("#5d8f4e")); // herbs
  CAP(905, 345, 905, 392, 6, solid(C("#6b4a2f"))); // hanging pan
  E(905, 438, 52, 52, blob(905, 438, 52, 52, C("#9aa3a8"), C("#6e777d"), C("#454d52")));
  E(905, 438, 38, 38, solid(C("#596267")));
  CAP(838, 0, 838, 92, 4, solid(C("#6b4a2f"))); // pendant cord
  POLY([[782, 150], [894, 150], [862, 92], [814, 92]], blob(838, 130, 60, 40, C("#e07a5f"), C("#c94f42"), C("#93352b")));
  E(838, 168, 66, 30, rgrad(838, 160, 90, C("#ffe9b0", 0.85), C("#ffe9b0", 0)), 0, 40);
  E(838, 154, 17, 17, solid(C("#fff3c4")));
  // String lights sagging across the top corners.
  for (const [x0, x1, sag] of [[-20, 430, 66], [600, 1050, 66]] as const) {
    const pts: [number, number][] = [];
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      pts.push([x0 + (x1 - x0) * t, 14 + Math.sin(t * Math.PI) * sag]);
    }
    CURVE(pts, 2.5, solid(C("#7c4f2b", 0.8)));
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      const bx = x0 + (x1 - x0) * t;
      const by = 14 + Math.sin(t * Math.PI) * sag;
      E(bx, by + 13, 17, 17, rgrad(bx, by + 13, 26, C("#ffe6a3", 0.8), C("#ffe6a3", 0)), 0, 18);
      E(bx, by + 13, 7, 9, solid(C("#ffedb5")));
    }
  }
}

// Tiled backsplash, kept quiet so the robot owns the middle.
for (let row = 0; row < 4; row++)
  for (let colI = 0; colI < 12; colI++) {
    const tx = colI * 92 + (row % 2) * 46 - 20;
    const ty = 596 + row * 52;
    RR(tx + 43, ty + 23, 42, 23, 7, solid(mix(C("#f2d7ae"), C("#eec493"), (row + colI) % 2 ? 0.5 : 0, )));
  }
fill((_x, y) => 596 - y, [0, 560, W, 596], solid(C("#00000000", 0))); // (no-op keeps tile band tidy)

// Wooden counter the robot stands on.
POLY([[0, 806], [W, 806], [W, H], [0, H]], vgrad(806, H, C("#c98d54"), C("#96633a")));
RR(512, 802, 540, 15, 7, solid(C("#e0aa6c")));
for (let i = 0; i < 5; i++) CAP(0, 856 + i * 42, W, 848 + i * 42, 2.5, solid(C("#7c4f2b", 0.35)));
for (let i = 0; i < 26; i++) {
  const gx = rnd() * W;
  const gy = 830 + rnd() * 180;
  CAP(gx, gy, gx + 40 + rnd() * 90, gy + (rnd() - 0.5) * 6, 1.6, solid(C("#8a5a34", 0.28)));
}

// ---------- countertop props: the scene of the flour fight ----------
// Soft shadow pool under the robot.
E(512, 918, 270, 42, solid(C("#5e3a1e", 0.4)), 0, 34);
// Flour spill the robot is standing in.
for (const [cx, cy, rx, ry] of [[512, 916, 235, 34], [330, 902, 110, 24], [700, 906, 120, 26], [455, 934, 150, 22]] as const)
  E(cx, cy, rx, ry, solid(C("#fff6e6", 0.92)), 0, 14);

// Tipped-over flour sack, left, still spilling.
{
  E(238, 884, 118, 30, solid(C("#5e3a1e", 0.35)), 0, 22);
  const sack: [number, number][] = [[176, 826], [228, 796], [286, 806], [322, 838], [308, 894], [202, 902], [162, 872]];
  POLY(sack.map(([x, y]) => [x, y + 5] as [number, number]), solid(ink));
  POLY(sack, blob(238, 845, 90, 62, C("#f3e3c2"), C("#e2c491"), C("#c39e63")));
  E(314, 850, 30, 36, solid(C("#fffaf0")), 0.6); // flour bulging from the mouth
  E(336, 888, 58, 17, solid(flour), 0, 9); // spill fanning across the counter
  E(338, 872, 52, 20, solid(flour), 0, 10);
  CURVE([[192, 830], [240, 812], [292, 826]], 5, solid(C("#c39e63"))); // folded, stitched mouth
  // Wheat stamp on the sack.
  CAP(232, 876, 232, 832, 3.5, solid(C("#b85c3e")));
  for (let i = 0; i < 4; i++) {
    E(222, 868 - i * 11, 6, 11, solid(C("#d98e4a")), -0.6);
    E(242, 868 - i * 11, 6, 11, solid(C("#d98e4a")), 0.6);
  }
}
// Rolling pin + a cracked egg, right.
{
  E(796, 912, 128, 20, solid(C("#5e3a1e", 0.3)), 0, 18);
  CAP(712, 898, 884, 886, 28, solid(ink));
  CAP(712, 896, 884, 884, 24, blob(798, 890, 90, 26, C("#e8bd85"), C("#d3a05f"), C("#a9783f")));
  CAP(676, 900, 716, 896, 11, solid(C("#96633a")));
  CAP(880, 884, 920, 880, 11, solid(C("#96633a")));
  E(770, 882, 60, 13, solid(C("#fffaf0", 0.85)), -0.06, 8); // flour dusting
  E(908, 922, 30, 17, solid(flour)); // eggshell halves + yolk
  E(908, 918, 15, 11, solid(C("#f2a93b")));
  E(948, 930, 20, 12, solid(C("#fdf6e8")));
}

// ---------- the robot ----------
// Arms first (they pass behind the head), straining up to the board.
const armPaint = blob(512, 560, 320, 260, C("#57a8a2"), teal, tealDark);
for (const s of [-1, 1]) {
  const shX = 512 + s * 118;
  const elX = 512 + s * 196;
  const haX = 512 + s * 168;
  CAP(shX, 706, elX, 548, 37, solid(ink));
  CAP(elX, 548, haX, 398, 33, solid(ink));
  CAP(shX, 706, elX, 548, 31, armPaint);
  CAP(elX, 548, haX, 398, 27, armPaint);
  E(elX, 548, 34, 34, blob(elX, 548, 34, 34, C("#e8bd85"), C("#c98d54"), C("#96633a"))); // elbow joint
  E(elX, 548, 13, 13, solid(C("#7c4f2b")));
  E(shX, 706, 40, 40, blob(shX, 706, 40, 40, C("#e8bd85"), C("#c98d54"), C("#96633a"))); // shoulder
  // Segment rings on the forearms.
  for (const t of [0.35, 0.62]) {
    const rx = elX + (haX - elX) * t;
    const ry = 548 + (398 - 548) * t;
    CAP(rx - 24, ry + 8, rx + 24, ry - 8, 5, solid(C("#1d5754", 0.55)));
  }
}
// Legs: planted wide, knees bent under the load; one heel lifted.
for (const s of [-1, 1]) {
  const hipX = 512 + s * 66;
  const kneeX = 512 + s * 104;
  const footX = 512 + s * 122;
  CAP(hipX, 824, kneeX, 862, 27, solid(ink));
  CAP(kneeX, 862, footX, 896, 24, solid(ink));
  CAP(hipX, 824, kneeX, 862, 21, armPaint);
  CAP(kneeX, 862, footX, 896, 18, armPaint);
  E(kneeX, 862, 24, 24, blob(kneeX, 862, 24, 24, C("#e8bd85"), C("#c98d54"), C("#96633a")));
  // Big rounded shoe, toe dusted with flour.
  E(footX + s * 14, 912, 56, 27, solid(ink));
  E(footX + s * 14, 908, 52, 24, blob(footX, 908, 52, 24, C("#e07a5f"), red, C("#93352b")));
  E(footX + s * 40, 896, 26, 12, solid(C("#fffaf0", 0.9)), s * 0.3, 6);
  RR(footX + s * 14, 928, 54, 8, 4, solid(C("#6b4a2f")));
}
// Torso: teal enamel belly under a red gingham apron.
E(512, 756, 148, 122, solid(ink));
E(512, 752, 142, 116, blob(512, 752, 142, 116, C("#6fbfb8"), teal, tealDark));
E(512, 790, 62, 52, blob(512, 790, 62, 52, C("#ffe9b0"), C("#f2c14e"), C("#d98e2b"))); // belly lamp
E(512, 790, 62, 52, rgrad(512, 790, 95, C("#ffe9b0", 0.55), C("#ffe9b0", 0)), 0, 30);
{
  // Apron: gingham bib + skirt, straps, pocket with a wheat stalk.
  const apron: [number, number][] = [[428, 676], [596, 676], [624, 856], [400, 856]];
  POLY(apron.map(([x, y]) => [x, y + 5] as [number, number]), solid(ink));
  POLY(apron, (x, y) => {
    const stripe = (Math.floor(x / 22) % 2 === 0 ? 0.22 : 0) + (Math.floor(y / 22) % 2 === 0 ? 0.22 : 0);
    const shade = clamp01((y - 676) / 200) * 0.18;
    return mix(mix(C("#d96a5a"), C("#fff3df"), stripe), C("#93352b"), shade);
  });
  CAP(452, 676, 470, 622, 13, solid(C("#c94f42"))); // neck straps
  CAP(572, 676, 554, 622, 13, solid(C("#c94f42")));
  CURVE([[428, 700], [512, 716], [596, 700]], 6, solid(C("#fff3df"))); // bib trim
  RR(512, 806, 56, 40, 12, solid(C("#fff3df"))); // pocket
  RR(512, 806, 56, 40, 12, (x, y) => C("#c94f42", Math.abs(y - 772) < 5 || Math.abs(x - 512) > 50 ? 0.85 : 0));
  CAP(512, 792, 512, 742, 4, solid(C("#b8862f"))); // wheat in the pocket
  for (let i = 0; i < 4; i++) {
    E(500, 782 - i * 12, 7, 13, solid(C("#e9b949")), -0.55);
    E(524, 782 - i * 12, 7, 13, solid(C("#e9b949")), 0.55);
  }
  // Flour handprint slapped on the apron skirt.
  E(452, 792, 20, 24, solid(C("#fffaf0", 0.95)), 0.3, 5);
  for (let i = 0; i < 4; i++) CAP(436 + i * 11, 776, 432 + i * 12, 752 - (i === 1 || i === 2 ? 8 : 0), 6, solid(C("#fffaf0", 0.95)), 4);
  E(580, 742, 34, 20, solid(C("#fffaf0", 0.8)), -0.4, 9); // dust patches
  E(446, 838, 44, 16, solid(C("#fffaf0", 0.75)), 0.2, 9);
}
// Neck ring.
RR(512, 648, 52, 20, 9, solid(C("#96633a")));
RR(512, 644, 52, 8, 4, solid(C("#c98d54")));

// Head: big cream enamel dome, ear dials, dark face screen.
E(512, 528, 186, 158, solid(ink));
E(512, 522, 180, 152, blob(512, 522, 180, 152, C("#fff8ea"), C("#f3dfba"), C("#d9b57e")));
for (const s of [-1, 1]) {
  E(512 + s * 182, 540, 34, 44, solid(ink));
  E(512 + s * 180, 538, 30, 40, blob(512 + s * 180, 538, 30, 40, C("#e07a5f"), red, C("#93352b")));
  E(512 + s * 180, 538, 13, 13, solid(C("#f2c14e")));
  CAP(512 + s * 180, 538, 512 + s * 180 + (s > 0 ? 9 : -4), 528, 4, solid(ink)); // dial needle
}
// Face screen.
RR(512, 534, 140, 108, 52, solid(C("#173f3d")));
RR(512, 530, 140, 108, 52, (x, y) => {
  const t = clamp01((y - 430) / 220);
  const sheen = Math.max(0, 1 - Math.abs((x - 430) - (y - 450) * 0.55) / 90) * 0.16;
  return mix(mix(C("#2a6b66"), C("#173f3d"), t), C("#bfe8df"), sheen);
});
// The proud squint: one big glowing amber eye, lid lowered, glancing up
// at the loaf; the other eye squeezed shut in a happy arc.
E(462, 516, 47, 47, rgrad(462, 516, 78, C("#ffd98a", 0.75), C("#ffd98a", 0)), 0, 26);
E(462, 518, 36, 38, blob(462, 518, 36, 38, C("#ffe9b0"), C("#f2a93b"), C("#c77414")));
E(462, 506, 17, 19, solid(C("#4a2c1a"))); // pupil, looking up
E(455, 498, 7, 7, solid(C("#ffffff")));
E(474, 522, 4, 4, solid(C("#fff3c4", 0.9)));
POLY([[420, 476], [504, 468], [506, 492], [424, 502]], solid(C("#173f3d"))); // lowered lid
CURVE(arcPts(462, 512, 44, 40, Math.PI * 1.08, Math.PI * 1.92), 6, solid(C("#0f2e2c"))); // lid line
CURVE(arcPts(462, 466, 42, 26, Math.PI * 1.15, Math.PI * 1.85), 8, solid(C("#f2c14e"))); // raised brow
CURVE(arcPts(566, 524, 30, 24, Math.PI * 1.08, Math.PI * 1.92), 10, solid(C("#ffd98a"))); // shut happy eye
CURVE(arcPts(566, 478, 30, 18, Math.PI * 1.15, Math.PI * 1.85), 7, solid(C("#f2c14e")));
// Determined grin: open mouth, teeth, tongue.
E(512, 596, 44, 34, solid(C("#5e2a20")));
E(512, 612, 30, 18, solid(C("#e88a7a"))); // tongue
RR(512, 578, 40, 13, 6, solid(C("#fffaf0"))); // teeth
CAP(512, 568, 512, 588, 3, solid(C("#d9c8a8")));
CURVE(arcPts(512, 588, 48, 38, Math.PI * 0.08, Math.PI * 0.92), 5, solid(C("#0f2e2c", 0.6)));
// Blush + flour handprint on the cheek, dust across the screen.
E(404, 580, 26, 15, solid(C("#f09a7a", 0.75)), 0, 10);
E(620, 580, 26, 15, solid(C("#f09a7a", 0.75)), 0, 10);
E(614, 566, 17, 20, solid(C("#fffaf0", 0.92)), -0.35, 5);
for (let i = 0; i < 4; i++) CAP(600 + i * 10, 552, 598 + i * 11, 530 - (i === 1 || i === 2 ? 7 : 0), 5, solid(C("#fffaf0", 0.92)), 4);
E(408, 472, 30, 17, solid(C("#fffaf0", 0.85)), 0.5, 9);
E(512, 648, 66, 14, solid(C("#fffaf0", 0.55)), 0, 10); // dust on the chin rim
// Rivets around the head shell.
for (const a of [0.35, 0.9, 2.25, 2.8]) {
  const rx = 512 + Math.cos(a) * 162;
  const ry = 522 + Math.sin(a) * 134;
  E(rx, ry, 6, 6, solid(C("#c98d54")));
}

// ---------- the board and the loaf ----------
// Wooden peel board, tilting under the weight (right side sinking).
{
  CAP(268, 368, 756, 396, 30, solid(ink));
  CAP(268, 364, 756, 392, 26, (x, y) => {
    const grain = Math.sin((y - x * 0.055) * 0.55) * 0.5 + 0.5;
    return mix(C("#d3a05f"), C("#b57f42"), grain * 0.55);
  });
  CAP(756, 392, 838, 410, 17, solid(ink)); // handle
  CAP(756, 390, 836, 408, 13, solid(C("#c98d54")));
  E(838, 410, 9, 9, solid(C("#7c4f2b"))); // hanging hole
  E(430, 352, 130, 15, solid(C("#fffaf0", 0.8)), 0.05, 9); // flour on the board
}
// The loaf itself: huge, golden, leaning right, drooping over the edge.
{
  const lobes: [number, number, number, number, number][] = [
    [512, 268, 252, 112, -0.05], // main body
    [392, 238, 128, 88, -0.18], // high left shoulder
    [640, 282, 140, 96, 0.22], // sagging right mass
    [726, 344, 74, 78, 0.35], // droop spilling over the board edge
    [742, 404, 46, 52, 0.2], // the drip that nearly slides off
    [300, 292, 84, 66, 0.1], // left heel
  ];
  for (const [cx, cy, rx, ry, rot] of lobes) E(cx, cy + 7, rx + 5, ry + 5, solid(C("#6e3f16")), rot);
  for (const [cx, cy, rx, ry, rot] of lobes)
    E(cx, cy, rx, ry, blob(cx, cy, rx, ry, C("#f0b96a"), C("#d98e3b"), C("#a35d1d")), rot);
  // Deep golden belly shadow along the bottom.
  E(540, 356, 250, 52, solid(C("#8a4d18", 0.5)), 0.04, 26);
  E(736, 420, 40, 34, solid(C("#8a4d18", 0.45)), 0.2, 18);
  // Toasted blisters and crackle.
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2;
    const rr = Math.sqrt(rnd());
    const bx = 512 + Math.cos(a) * rr * 235;
    const by = 262 + Math.sin(a) * rr * 96;
    E(bx, by, 3 + rnd() * 7, 2 + rnd() * 5, solid(rnd() > 0.5 ? C("#b5722a", 0.5) : C("#f7cd8a", 0.55)), rnd() * 3, 4);
  }
  // The proud score: three pale slashes, the middle one opening into an ear.
  const slash = (cx: number, cy: number, len: number, rot: number) => {
    const dx = Math.cos(rot) * len;
    const dy = Math.sin(rot) * len;
    CURVE([[cx - dx, cy - dy + 10], [cx - dx * 0.3, cy - 14], [cx + dx * 0.4, cy - 10], [cx + dx, cy + dy + 10]], 11, solid(C("#f3d9ae")));
    CURVE([[cx - dx, cy - dy + 4], [cx, cy - 16], [cx + dx, cy + dy + 4]], 5, solid(C("#fff3d6")));
    CURVE([[cx - dx, cy - dy + 18], [cx, cy + 2], [cx + dx, cy + dy + 18]], 4, solid(C("#a35d1d", 0.75)));
  };
  slash(408, 212, 62, -0.32);
  slash(536, 196, 76, -0.2);
  slash(656, 232, 58, 0.05);
  // Flour dusting settled on top, heavier on the high shoulder.
  E(420, 196, 110, 34, solid(C("#fffaf0", 0.75)), -0.16, 16);
  E(566, 182, 92, 26, solid(C("#fffaf0", 0.6)), -0.08, 14);
  E(700, 300, 52, 30, solid(C("#fffaf0", 0.45)), 0.4, 12);
}
// Chef hat, tilted and already squashed by the board above.
{
  const lobes: [number, number, number, number][] = [
    [446, 416, 60, 42], [512, 400, 68, 46], [574, 418, 56, 40], [482, 430, 64, 34], [548, 432, 60, 32],
  ];
  for (const [cx, cy, rx, ry] of lobes) E(cx, cy + 5, rx + 4, ry + 4, solid(ink));
  for (const [cx, cy, rx, ry] of lobes)
    E(cx, cy, rx, ry, blob(cx, cy, rx, ry, C("#ffffff"), C("#fdf3df"), C("#e3cda3")));
  RR(510, 452, 106, 23, 11, solid(ink), -0.05);
  RR(510, 448, 104, 21, 10, vgrad(428, 470, C("#ffffff"), C("#ecd9b4")), -0.05);
  E(466, 408, 34, 16, solid(C("#fffaf0", 0.9)), -0.4, 8); // extra flour on the hat
  CAP(606, 446, 644, 398, 5, solid(C("#96633a"))); // antenna poking out
  E(648, 392, 13, 13, blob(648, 392, 13, 13, C("#ffe9b0"), C("#f2a93b"), C("#c77414")));
}

// Mitten hands gripping the board's front edge, fingers curled over.
for (const s of [-1, 1]) {
  const hx = 512 + s * 168;
  const hy = s < 0 ? 372 : 392;
  E(hx, hy, 42, 34, solid(ink));
  E(hx, hy - 3, 38, 30, blob(hx, hy, 38, 30, C("#8fd0c9"), C("#57a8a2"), tealDark));
  for (let i = 0; i < 4; i++) {
    const fx = hx - 27 + i * 18;
    CAP(fx, hy - 26, fx + (i - 1.5) * 3, hy + 6, 9, solid(ink));
    CAP(fx, hy - 26, fx + (i - 1.5) * 3, hy + 4, 7, solid(C("#6fbfb8")));
  }
  E(hx - 12, hy - 20, 20, 10, solid(C("#fffaf0", 0.9)), -0.3, 6); // floury knuckles
}
for (const s of [-1, 1])
  for (let i = 0; i < 3; i++)
    CURVE(arcPts(512 + s * 214, 392, 16 + i * 15, 30 + i * 16, s < 0 ? Math.PI * 0.72 : Math.PI * -0.28, s < 0 ? Math.PI * 1.28 : Math.PI * 0.28), 4, solid(C("#8a5a34", 0.55 - i * 0.14)));
// Steam curls and sparkles: fresh from the oven, ta-da.
for (const [sx, sy, flip] of [[420, 150, 1], [548, 128, -1], [668, 158, 1]] as const) {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 26; i++) {
    const t = i / 26;
    pts.push([sx + Math.sin(t * Math.PI * 2.2) * 20 * flip, sy - t * 86]);
  }
  CURVE(pts, 9, solid(C("#ffffff", 0.5)), 12);
  CURVE(pts, 4, solid(C("#ffffff", 0.65)), 8);
}
SPARK(238, 196, 26, solid(C("#f2c14e")));
SPARK(806, 238, 30, solid(C("#f2c14e")));
SPARK(856, 120, 18, solid(C("#ffd98a")));
SPARK(178, 320, 16, solid(C("#ffd98a")));
SPARK(770, 470, 15, solid(C("#f2c14e", 0.9)));

// Flour still hanging in the air from the fight.
for (let i = 0; i < 340; i++) {
  const cx = 512 + (rnd() - 0.5) * 760;
  const cy = 300 + (rnd() - 0.5) * 640;
  const falloff = 1 - Math.min(1, Math.hypot(cx - 512, cy - 520) / 560);
  if (rnd() > falloff + 0.15) continue;
  E(cx, cy, 1.5 + rnd() * 4, 1.5 + rnd() * 3.5, solid(C("#fffaf0", 0.35 + rnd() * 0.55)), 0, 3);
}
// A few soft puffs drifting off the shoulders and hat.
for (const [cx, cy, r] of [[322, 470, 34], [706, 452, 30], [392, 356, 26], [648, 330, 24]] as const) {
  E(cx, cy, r, r * 0.72, solid(C("#fffaf0", 0.5)), 0, 22);
  E(cx + r * 0.5, cy + 8, r * 0.62, r * 0.45, solid(C("#fffaf0", 0.42)), 0, 18);
}
// Warm vignette to close the frame like a film still.
fill(() => -1, [0, 0, W, H], (x, y) => {
  const d = Math.hypot(x - 512, y - 470) / 760;
  return C("#5e2f14", smooth(0.72, 1.25, d) * 0.34);
});

// ---------- PNG encode (stdlib zlib + CRC32) ----------
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  let crc = 0xffffffff;
  for (const b of body) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([len, body, tail]);
}
function encodePng(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    const row = y * (1 + W * 3);
    raw[row] = 1; // Sub filter: smooth gradients compress beautifully
    for (let x = 0; x < W * 3; x++) {
      const v = px[y * W * 3 + x];
      raw[row + 1 + x] = (v - (x >= 3 ? px[y * W * 3 + x - 3] : 0)) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const png = encodePng();
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
// Best-effort local copy so a plain local run leaves something to inspect.
try {
  mkdirSync("output", { recursive: true });
  writeFileSync(join("output", "entry.png"), png);
} catch {
  // The graded copy above is the one that matters.
}
console.log(`entry.png: ${W}x${H}, ${png.length} bytes`);
