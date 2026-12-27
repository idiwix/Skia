import type { Vec3 } from '../types';

export const TERRAIN_SIZE = 800;
export const TERRAIN_HALF = 400;
export const TREELINE_Y = 165;
export const DEFAULT_TERRAIN_SEED = 42073;

export const VILLAGE_CENTER_X = 0;
export const VILLAGE_CENTER_Z = 305;
export const VILLAGE_HALF_W = 108;
export const VILLAGE_HALF_D = 41;
export const VILLAGE_ELEVATION = 17;

let currentSeed = DEFAULT_TERRAIN_SEED;
let perm = new Uint8Array(512);
let gradX = new Float32Array(256);
let gradZ = new Float32Array(256);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildNoiseTables(seed: number): void {
  const rng = mulberry32(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    p[i] = i;
    const angle = rng() * Math.PI * 2;
    gradX[i] = Math.cos(angle);
    gradZ[i] = Math.sin(angle);
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255];
  }
}

buildNoiseTables(currentSeed);

export function getTerrainSeed(): number {
  return currentSeed;
}

export function setTerrainSeed(seed: number): void {
  const normalized = Math.floor(seed) >>> 0;
  if (normalized === currentSeed) return;
  currentSeed = normalized;
  buildNoiseTables(currentSeed);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function gradDot(hash: number, dx: number, dz: number): number {
  const idx = hash & 255;
  return gradX[idx] * dx + gradZ[idx] * dz;
}

function noise2D(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = fade(xf);
  const v = fade(zf);

  const X = xi & 255;
  const Z = zi & 255;

  const aa = perm[perm[X] + Z];
  const ab = perm[perm[X] + Z + 1];
  const ba = perm[perm[X + 1] + Z];
  const bb = perm[perm[X + 1] + Z + 1];

  const x1 = lerp(gradDot(aa, xf, zf), gradDot(ba, xf - 1, zf), u);
  const x2 = lerp(gradDot(ab, xf, zf - 1), gradDot(bb, xf - 1, zf - 1), u);
  return lerp(x1, x2, v);
}

function fbm2D(x: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2D(x * freq, z * freq) * amp;
    norm += amp;
    freq *= 2.03;
    amp *= 0.48;
  }
  return sum / norm;
}

function ridgedMultifractal2D(x: number, z: number, octaves: number): number {
  let sum = 0;
  let freq = 1;
  let amp = 0.55;
  let weight = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    const n = noise2D(x * freq, z * freq);
    // Softened abs produces crisp Alpine arêtes without razor-thin vertical spikes.
    let signal = 1 - Math.sqrt(n * n + 0.0085);
    signal = signal * signal * weight;
    weight = clamp(signal * 1.65, 0.2, 1);
    sum += signal * amp;
    norm += amp;
    freq *= 2.02;
    amp *= 0.48;
  }
  return sum / norm;
}

function gaussian2D(
  x: number,
  z: number,
  cx: number,
  cz: number,
  rx: number,
  rz: number,
): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  return Math.exp(-(dx * dx + dz * dz));
}

function roundedRectMask(
  x: number,
  z: number,
  cx: number,
  cz: number,
  halfW: number,
  halfD: number,
  radius: number,
  feather: number,
): number {
  const qx = Math.abs(x - cx) - (halfW - radius);
  const qz = Math.abs(z - cz) - (halfD - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qz, 0));
  const inside = Math.min(Math.max(qx, qz), 0);
  const sd = outside + inside - radius;
  return 1 - smoothstep(-feather * 0.25, feather, sd);
}

/** Distance from point (x, z) to line segment (ax, az)-(bx, bz). */
function distToSegment(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { dist: number; t: number } {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = x - ax;
  const wz = z - az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 1e-6 ? clamp((wx * vx + wz * vz) / lenSq, 0, 1) : 0;
  const px = ax + vx * t;
  const pz = az + vz * t;
  return { dist: Math.hypot(x - px, z - pz), t };
}

function computeRawAlpineHeight(x: number, z: number): number {
  // Subtle coordinate warping so gullies and ridges feel organically carved by glaciers.
  const warpX = fbm2D(x * 0.0028 + 3.1, z * 0.0028 - 1.7, 3) * 34;
  const warpZ = fbm2D(x * 0.0028 - 5.4, z * 0.0028 + 2.9, 3) * 28;
  const wx = x + warpX;
  const wz = z + warpZ;

  // Base slope descending from the high northern massif (z = -340) to the valley (z = 360).
  const northT = clamp((310 - wz) / 600, 0, 1.15);
  let h = 10 + Math.pow(northT, 1.38) * 188;

  // Back slope falloff near the far north edge so the summit forms a dramatic ridge line.
  const backFalloff = smoothstep(-245, -398, z);
  h -= backFalloff * 78;

  // Primary summit massif (-12, -255), plus framing French Alps cirque shoulders.
  const mainPeak = gaussian2D(wx, wz, -12, -252, 132, 108);
  const westPeak = gaussian2D(wx, wz, -228, -210, 135, 118);
  const eastPeak = gaussian2D(wx, wz, 218, -186, 138, 120);
  h += mainPeak * 84 + westPeak * 66 + eastPeak * 62;

  // Flanking outer ridges framing the ski bowl like a classic Alpine amphitheatre.
  const westFlank = smoothstep(-165, -385, x) * smoothstep(265, -130, z);
  const eastFlank = smoothstep(165, 385, x) * smoothstep(265, -130, z);
  h += (westFlank * 48 + eastFlank * 44) * (0.75 + 0.25 * ridgedMultifractal2D(wx * 0.004, wz * 0.004, 3));

  // Add ridged multifractal alpine arêtes (dramatic up high, gentle below treeline).
  const upperMask = smoothstep(55, -160, z);
  const ridged = ridgedMultifractal2D(wx * 0.0046 + 7.2, wz * 0.0046 - 3.9, 4);
  const ridgedDetail = ridgedMultifractal2D(x * 0.0085 - 2.1, z * 0.0085 + 4.3, 3);
  h += (ridged - 0.36) * (10 + upperMask * 44);
  h += (ridgedDetail - 0.42) * (2.5 + upperMask * 14);

  // Smooth rolling micro-undulation on mid & lower snowfields.
  const roll = fbm2D(x * 0.0055 + 11.3, z * 0.0055 - 8.7, 3);
  h += roll * (11 - upperMask * 4);

  // Carve upper couloirs descending from the cirque to the mid-mountain shelf (Rouge/Noire terrain).
  const couloirWest = distToSegment(x, z, -125, -205, -72, -32);
  const cwProfile = Math.exp(-(couloirWest.dist * couloirWest.dist) / (2 * 44 * 44));
  h -= cwProfile * (16 + Math.sin(couloirWest.t * Math.PI) * 14);

  const couloirEast = distToSegment(x, z, 96, -198, 66, -24);
  const ceProfile = Math.exp(-(couloirEast.dist * couloirEast.dist) / (2 * 42 * 42));
  h -= ceProfile * (15 + Math.sin(couloirEast.t * Math.PI) * 13);

  // Subtle spine ridge between the two upper couloirs for rock cliff contrast.
  const centerSpine = distToSegment(x, z, -10, -238, -2, -98);
  const spineProfile = Math.exp(-(centerSpine.dist * centerSpine.dist) / (2 * 34 * 34));
  h += spineProfile * (15 * (1 - centerSpine.t * 0.45));

  // Wide mid-mountain shelf around z = -55..55, x = -185..185 (target y = 110..130m).
  const shelfMask = roundedRectMask(x, z, 0, 0, 170, 52, 42, 82);
  const shelfTarget =
    120 +
    fbm2D(x * 0.0055 + 4.1, z * 0.0055 - 6.2, 2) * 5.5 -
    (z / 55) * 6;
  h = lerp(h, shelfTarget, shelfMask * 0.78);

  // Natural steady fall line from mid-shelf (z = 48) down to front de neige (z = 265),
  // avoiding smoothstep's steep 1.5x middle bump so bowls remain inviting for Verte/Bleue runs.
  const lowerT = clamp((z - 42) / 226, 0, 1);
  const lowerApronMask = smoothstep(18, 68, z) * (1 - smoothstep(255, 310, z));
  const lowerBase = lerp(113, 18, lowerT);

  // Lower western sweeping bowl for Verte / Bleue pistes.
  const westBowl = distToSegment(x, z, -155, 48, -102, 265);
  const wbMask = Math.exp(-(westBowl.dist * westBowl.dist) / (2 * 82 * 82));
  h = lerp(h, lowerBase - 2 + fbm2D(x * 0.005, z * 0.005, 2) * 2.5, wbMask * lowerApronMask * 0.78);

  // Lower eastern scenic gully for Bleue / Rouge runs.
  const eastGully = distToSegment(x, z, 152, 52, 98, 262);
  const egMask = Math.exp(-(eastGully.dist * eastGully.dist) / (2 * 68 * 68));
  h = lerp(h, lowerBase + 1 + fbm2D(x * 0.006 + 2.3, z * 0.006 - 1.4, 2) * 3.0, egMask * lowerApronMask * 0.68);

  // Central front-facing piste corridor running straight toward the village plateau.
  const centerBowl = distToSegment(x, z, 0, 42, 0, 265);
  const cbMask = Math.exp(-(centerBowl.dist * centerBowl.dist) / (2 * 60 * 60));
  h = lerp(h, lowerBase + 1, cbMask * lowerApronMask * 0.74);

  // Outer southern valley floor (z > 345) eases gently down to y ≈ 5..12m.
  const valleyDrop = smoothstep(325, 410, z);
  h = lerp(h, 6 + fbm2D(x * 0.007, z * 0.007, 2) * 2.0, valleyDrop * 0.58);

  // Gentle front de neige village plateau (z = 260..350, x = -112..112) leveled to y ≈ 17m.
  const villageMask = roundedRectMask(
    x,
    z,
    VILLAGE_CENTER_X,
    VILLAGE_CENTER_Z,
    VILLAGE_HALF_W + 4,
    VILLAGE_HALF_D + 4,
    24,
    56,
  );
  const villageMicro = fbm2D(x * 0.01, z * 0.01, 2) * 0.65;
  h = lerp(h, VILLAGE_ELEVATION + villageMicro, villageMask * 0.99);

  // Clamp subtle summit band so peaks land cleanly in 265..286m regardless of seed.
  if (h > 250) {
    h = 250 + (h - 250) * 0.55;
  }
  return clamp(h, 0, 288);
}

/** Deterministic single-source-of-truth terrain height in meters (Y-up). */
export function getHeight(x: number, z: number): number {
  return computeRawAlpineHeight(x, z);
}

/** Normalized surface normal computed via central finite differences. */
export function getNormal(x: number, z: number): Vec3 {
  const eps = 1.0;
  const hL = getHeight(x - eps, z);
  const hR = getHeight(x + eps, z);
  const hD = getHeight(x, z - eps);
  const hU = getHeight(x, z + eps);

  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

/** Terrain slope percentage (rise / run * 100) via central finite differences. */
export function getSlopePct(x: number, z: number): number {
  const eps = 1.0;
  const dx = (getHeight(x + eps, z) - getHeight(x - eps, z)) / (2 * eps);
  const dz = (getHeight(x, z + eps) - getHeight(x, z - eps)) / (2 * eps);
  return Math.hypot(dx, dz) * 100;
}

/** True inside the leveled front de neige village base plateau. */
export function isInVillageZone(x: number, z: number): boolean {
  const mask = roundedRectMask(
    x,
    z,
    VILLAGE_CENTER_X,
    VILLAGE_CENTER_Z,
    VILLAGE_HALF_W,
    VILLAGE_HALF_D,
    22,
    4,
  );
  if (mask < 0.85) return false;
  return getSlopePct(x, z) < 12;
}
