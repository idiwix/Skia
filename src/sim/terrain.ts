import type { Vec3 } from '../types';

export const TERRAIN_SIZE = 1800;
export const TERRAIN_HALF = 900;
export const TREELINE_Y = 230;
export const DEFAULT_TERRAIN_SEED = 42073;

export const VILLAGE_CENTER_X = 0;
export const VILLAGE_CENTER_Z = 470;
export const VILLAGE_HALF_W = 190;
export const VILLAGE_HALF_D = 88;
export const VILLAGE_ELEVATION = 18;

export const MID_STATION_X = 15;
export const MID_STATION_Z = -45;
export const SUMMIT_PEAK_X = 80;
export const SUMMIT_PEAK_Z = -540;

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
    // Softened abs yields crisp Alpine arêtes without vertical spikes.
    let signal = 1 - Math.sqrt(n * n + 0.01);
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
  // Domain warp so ridges, bowls, and couloirs flow like glacially carved French Alps rock.
  const warpX = fbm2D(x * 0.00125 + 3.1, z * 0.00125 - 1.7, 3) * 62;
  const warpZ = fbm2D(x * 0.00125 - 5.4, z * 0.00125 + 2.9, 3) * 52;
  const wx = x + warpX;
  const wz = z + warpZ;

  // Base north-rising massif gradient from south valley (z = 420) to crest (z = -540).
  const northT = clamp((420 - wz) / 960, 0, 1.05);
  let h = 14 + Math.pow(northT, 1.28) * 268;

  // East/West ridge asymmetry so the mountain reads as a multi-face massif, not a slab.
  const eastLift = smoothstep(-140, 380, x) * smoothstep(280, -320, z);
  h += eastLift * 54;

  // --- Broad jagged main crest & sub-peaks (y ≈ 320–480 m, distinct unclipped silhouettes) ---
  // Grand Sommet (main peak near 80, -540)
  const grandSommet = gaussian2D(wx, wz, SUMMIT_PEAK_X, SUMMIT_PEAK_Z, 210, 170);
  // Aiguille de l'Est (dramatic eastern summit shoulder)
  const aiguilleEst = gaussian2D(wx, wz, 420, -440, 185, 165);
  // Pointe Nord-Ouest (western ridge crest)
  const pointeNW = gaussian2D(wx, wz, -320, -490, 200, 175);
  // Dent du Glacier (craggy sub-peak framing the glacial cirque)
  const dentGlacier = gaussian2D(wx, wz, 270, -280, 140, 125);
  // Pointe du Soleil (sunny western bowl headwall)
  const pointeSoleil = gaussian2D(wx, wz, -550, -340, 195, 170);

  h +=
    grandSommet * 165 +
    aiguilleEst * 132 +
    pointeNW * 102 +
    dentGlacier * 108 +
    pointeSoleil * 78;

  // Connecting jagged crest arête between Pointe NW, Grand Sommet, and Aiguille de l'Est.
  const westCrest = distToSegment(wx, wz, -320, -490, 80, -540);
  h += Math.exp(-(westCrest.dist * westCrest.dist) / (2 * 92 * 92)) * 46;
  const eastCrest = distToSegment(wx, wz, 80, -540, 420, -440);
  h += Math.exp(-(eastCrest.dist * eastCrest.dist) / (2 * 86 * 86)) * 52;

  // Crisp rocky detail via ridged multifractal (dramatic up high, gentle in bowls/valley).
  const highRockMask = smoothstep(85, -300, z);
  const ridgedMacro = ridgedMultifractal2D(wx * 0.0022 + 7.2, wz * 0.0022 - 3.9, 4);
  const ridgedMid = ridgedMultifractal2D(x * 0.0044 - 2.1, z * 0.0044 + 4.3, 3);
  h += (ridgedMacro - 0.36) * (16 + highRockMask * 62);
  h += (ridgedMid - 0.42) * (4 + highRockMask * 22);

  // Rolling Alpine meadow undulations.
  const roll = fbm2D(x * 0.0026 + 11.3, z * 0.0026 - 8.7, 3);
  h += roll * (18 - highRockMask * 5);

  // --- Steep glacial cirque & couloirs on the East / NE upper face ---
  const cirqueMask = gaussian2D(wx, wz, 225, -315, 185, 138);
  h -= cirqueMask * 42;

  // Three carved couloirs descending from the upper crest toward the central plateau & east bowl.
  const couloirWest = distToSegment(x, z, -120, -460, -75, -120);
  h -=
    Math.exp(-(couloirWest.dist * couloirWest.dist) / (2 * 56 * 56)) *
    (26 + Math.sin(couloirWest.t * Math.PI) * 22);

  const couloirCentral = distToSegment(x, z, 115, -490, 95, -130);
  h -=
    Math.exp(-(couloirCentral.dist * couloirCentral.dist) / (2 * 52 * 52)) *
    (34 + Math.sin(couloirCentral.t * Math.PI) * 28);

  const couloirEast = distToSegment(x, z, 355, -410, 290, -85);
  h -=
    Math.exp(-(couloirEast.dist * couloirEast.dist) / (2 * 64 * 64)) *
    (38 + Math.sin(couloirEast.t * Math.PI) * 26);

  // Central rocky arête spine rising north from the mid-mountain hub up toward Grand Sommet.
  const centralArete = distToSegment(x, z, 28, -485, 12, -135);
  h +=
    Math.exp(-(centralArete.dist * centralArete.dist) / (2 * 48 * 48)) *
    (30 * (1 - centralArete.t * 0.42));

  // --- Face 2: Broad central ridge & mid-mountain plateau (y ≈ 150–210 m) ---
  const midPlateauMask = roundedRectMask(x, z, MID_STATION_X, MID_STATION_Z, 195, 98, 72, 115);
  const midTarget =
    182 +
    fbm2D(x * 0.0026 + 4.1, z * 0.0026 - 6.2, 2) * 10 -
    ((z - MID_STATION_Z) / 98) * 10;
  h = lerp(h, midTarget, midPlateauMask * 0.9);

  // Broad central spur descending from the mid-station hub toward the valley (Bleue/Rouge cruisers).
  const centralSpur = distToSegment(x, z, 15, 35, 5, 365);
  const spurApron = smoothstep(5, 85, z) * (1 - smoothstep(320, 420, z));
  const spurMask = Math.exp(-(centralSpur.dist * centralSpur.dist) / (2 * 155 * 155));
  const spurTarget = lerp(168, 22, centralSpur.t);
  h = lerp(h, spurTarget + fbm2D(x * 0.003, z * 0.003, 2) * 7, spurMask * spurApron * 0.68);

  // --- Face 1: Gentle sunny West Bowl (Verte / Bleue sweeping terrain) ---
  const westSaddle = gaussian2D(x, z, -355, -225, 195, 145);
  h = lerp(h, 198 + fbm2D(x * 0.003, z * 0.003, 2) * 8, westSaddle * 0.62);

  const westBowlLine = distToSegment(x, z, -410, -200, -260, 345);
  const wbApron = smoothstep(-290, -120, z) * (1 - smoothstep(325, 445, z));
  const wbMask = Math.exp(-(westBowlLine.dist * westBowlLine.dist) / (2 * 245 * 245));
  // Gentle ~24-28% straight fall line (10-18% winding Verte/Bleue pistes across the sunlit bowl).
  const wbTarget = lerp(176, 20, Math.pow(westBowlLine.t, 0.95));
  const wbMicro = fbm2D(x * 0.0024 + 1.9, z * 0.0024 - 2.4, 2) * 6;
  h = lerp(h, wbTarget + wbMicro, wbMask * wbApron * 0.88);

  // Secondary gentle east-lower runout gully linking the glacial cirque down to the valley.
  const eastRunout = distToSegment(x, z, 330, -85, 295, 360);
  const erApron = smoothstep(-105, 10, z) * (1 - smoothstep(320, 425, z));
  const erMask = Math.exp(-(eastRunout.dist * eastRunout.dist) / (2 * 145 * 145));
  const erTarget = lerp(192, 22, Math.pow(eastRunout.t, 0.98));
  h = lerp(h, erTarget + fbm2D(x * 0.0032 + 6.1, z * 0.0032, 2) * 6, erMask * erApron * 0.72);

  // --- Back-side alpine pass behind the main crest (separates main ridge from north horizon) ---
  const backDip = smoothstep(-585, -720, z) * (1 - smoothstep(-740, -885, z));
  h -= backDip * 95;

  // --- South Valley Floor & Front de Neige (z ∈ [320, 620], y ≈ 0–25 m) ---
  const valleyMask = roundedRectMask(x, z, 0, 515, 455, 200, 140, 175);
  const valleyFloor = 13 + fbm2D(x * 0.0025, z * 0.0025, 2) * 5.5 + ((620 - clamp(z, 320, 660)) / 340) * 6;
  h = lerp(h, valleyFloor, valleyMask * 0.9);

  // Outer far south valley floor eases smoothly down to y ≈ 5–16 m.
  const southEdge = smoothstep(590, 900, z);
  h = lerp(h, 9 + fbm2D(x * 0.0026, z * 0.0026, 2) * 4, southEdge * 0.62);

  // --- Surrounding secondary flanking peaks & valley-framing horizon ridges ---
  const westWallMask = smoothstep(-570, -890, x);
  const eastWallMask = smoothstep(570, 890, x);
  const northWallMask = smoothstep(-695, -900, z);

  const wallRidgeNoise =
    0.58 + 0.42 * ridgedMultifractal2D(x * 0.0028 + 13.7, z * 0.0028 - 9.3, 3);
  const flankSouthTaper = smoothstep(820, -280, z);

  const westFlankTarget = (118 + flankSouthTaper * 230) * wallRidgeNoise;
  const eastFlankTarget = (126 + flankSouthTaper * 255) * wallRidgeNoise;
  const northBackdropTarget = (255 + 145 * ridgedMultifractal2D(x * 0.0024 - 4.1, z * 0.0024 + 8.3, 3));

  h = lerp(h, Math.max(h, westFlankTarget), westWallMask * 0.88);
  h = lerp(h, Math.max(h, eastFlankTarget), eastWallMask * 0.88);
  h = lerp(h, Math.max(h, northBackdropTarget), northWallMask * 0.82);

  // Gentle extra secondary framing peaks in the outer flanks.
  h +=
    gaussian2D(x, z, -790, 220, 145, 195) * 85 +
    gaussian2D(x, z, 790, 180, 150, 205) * 95 +
    gaussian2D(x, z, -770, -490, 185, 190) * 92 +
    gaussian2D(x, z, 780, -460, 185, 195) * 96;

  // --- Leveled Front de Neige village plateau (x ∈ [-190, 190], z ∈ [382, 558]) ---
  const villageMask = roundedRectMask(
    x,
    z,
    VILLAGE_CENTER_X,
    VILLAGE_CENTER_Z,
    VILLAGE_HALF_W + 10,
    VILLAGE_HALF_D + 10,
    38,
    78,
  );
  const villageMicro = fbm2D(x * 0.006, z * 0.006, 2) * 0.7;
  h = lerp(h, VILLAGE_ELEVATION + villageMicro, villageMask * 0.99);

  // Smooth exponential compression above 375m so peaks form sharp spires inside 320–478m with zero flat clipping.
  if (h > 375) {
    h = 375 + 102 * Math.tanh((h - 375) / 145);
  }
  return clamp(h, 0, 480);
}

/** Deterministic single-source-of-truth terrain height in meters (Y-up). */
export function getHeight(x: number, z: number): number {
  return computeRawAlpineHeight(x, z);
}

/** Normalized surface normal computed via central finite differences. */
export function getNormal(x: number, z: number): Vec3 {
  const eps = 1.5;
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
  const eps = 1.5;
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
    36,
    6,
  );
  if (mask < 0.85) return false;
  return getSlopePct(x, z) < 10;
}
