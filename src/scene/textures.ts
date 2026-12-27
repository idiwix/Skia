import * as THREE from 'three';
import {
  TERRAIN_HALF,
  TERRAIN_SIZE,
  getHeight,
  getNormal,
  getSlopePct,
  getTerrainSeed,
  isInVillageZone,
} from '../sim/terrain';

export interface TerrainGridData {
  resolution: number;
  heights: Float32Array;
  slopes: Float32Array;
  normals: Float32Array; // packed nx, ny, nz
  ao: Float32Array; // crevice/concavity ambient occlusion in [0.76, 1.04]
  village: Uint8Array;
}

export interface TerrainTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  dispose: () => void;
}

interface MaterialTile {
  size: number;
  r: Uint8Array;
  g: Uint8Array;
  b: Uint8Array;
  bump: Uint8Array;
  rough: Uint8Array;
}

const TILE_SIZE = 256;
const WORLD_TEX_SIZE = 1024;
const SNOW_WEAR_SIZE = 512;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2D(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Seamless tileable value noise over period [0, period). */
function tileNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const x0 = ((xi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((yi % period) + period) % period;
  const y1 = (y0 + 1) % period;

  const a = hash2D(x0, y0, seed);
  const b = hash2D(x1, y0, seed);
  const c = hash2D(x0, y1, seed);
  const d = hash2D(x1, y1, seed);

  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

function tileFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(u * period, v * period, period, seed + i * 31) * amp;
    norm += amp;
    period *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

function createSnowTile(seed: number): MaterialTile {
  const count = TILE_SIZE * TILE_SIZE;
  const r = new Uint8Array(count);
  const g = new Uint8Array(count);
  const b = new Uint8Array(count);
  const bump = new Uint8Array(count);
  const rough = new Uint8Array(count);

  for (let y = 0; y < TILE_SIZE; y++) {
    const v = y / TILE_SIZE;
    for (let x = 0; x < TILE_SIZE; x++) {
      const u = x / TILE_SIZE;
      const idx = y * TILE_SIZE + x;

      // Subtle wind-drift ripples aligned diagonally across snowfields.
      const drift = tileFbm(u + v * 0.45, v * 0.65, 4, 4, seed + 11);
      const fine = tileFbm(u, v, 16, 3, seed + 71);
      const sparkle = hash2D(x, y, seed + 211);

      const shade = 0.9 + drift * 0.08 + fine * 0.04;
      const glint = sparkle > 0.985 ? 0.05 : 0;

      r[idx] = clamp(Math.round((230 * shade + 18 * glint)), 0, 255);
      g[idx] = clamp(Math.round((239 * shade + 16 * glint)), 0, 255);
      b[idx] = clamp(Math.round((249 * shade + 10 * glint)), 0, 255);

      bump[idx] = clamp(Math.round(118 + (drift - 0.5) * 90 + (fine - 0.5) * 34), 0, 255);
      // Frost sparkle lowers roughness on isolated micro-facets.
      const rVal = sparkle > 0.975 ? 0.34 : 0.46 + (1 - drift) * 0.24 + (fine - 0.5) * 0.1;
      rough[idx] = clamp(Math.round(rVal * 255), 85, 225);
    }
  }

  return { size: TILE_SIZE, r, g, b, bump, rough };
}

function createGraniteTile(seed: number): MaterialTile {
  const count = TILE_SIZE * TILE_SIZE;
  const r = new Uint8Array(count);
  const g = new Uint8Array(count);
  const b = new Uint8Array(count);
  const bump = new Uint8Array(count);
  const rough = new Uint8Array(count);

  for (let y = 0; y < TILE_SIZE; y++) {
    const v = y / TILE_SIZE;
    for (let x = 0; x < TILE_SIZE; x++) {
      const u = x / TILE_SIZE;
      const idx = y * TILE_SIZE + x;

      // Stratified Alpine granite/slate fractures + granular noise.
      const strata = tileFbm(u * 0.75, v * 2.1, 6, 4, seed + 301);
      const ridge = 1 - Math.abs(tileFbm(u, v, 8, 4, seed + 419) * 2 - 1);
      const grain = tileFbm(u, v, 24, 3, seed + 557);
      const ochre = tileFbm(u, v, 6, 2, seed + 677);

      const crack = smoothstep(0.76, 0.95, ridge);
      const base = 0.26 + strata * 0.38 + (grain - 0.5) * 0.16 - crack * 0.22;
      const warmMix = smoothstep(0.62, 0.85, ochre) * 0.16;

      const rr = lerp(base * 124, base * 142, warmMix);
      const gg = lerp(base * 132, base * 134, warmMix);
      const bb = lerp(base * 144, base * 124, warmMix);

      r[idx] = clamp(Math.round(rr), 26, 138);
      g[idx] = clamp(Math.round(gg), 30, 142);
      b[idx] = clamp(Math.round(bb), 36, 154);

      const bumpVal = 128 + (strata - 0.5) * 110 + (grain - 0.5) * 58 - crack * 85;
      bump[idx] = clamp(Math.round(bumpVal), 10, 248);

      const rVal = 0.78 + (1 - grain) * 0.14 + crack * 0.08;
      rough[idx] = clamp(Math.round(rVal * 255), 185, 248);
    }
  }

  return { size: TILE_SIZE, r, g, b, bump, rough };
}

function createScreeTile(seed: number): MaterialTile {
  const count = TILE_SIZE * TILE_SIZE;
  const r = new Uint8Array(count);
  const g = new Uint8Array(count);
  const b = new Uint8Array(count);
  const bump = new Uint8Array(count);
  const rough = new Uint8Array(count);

  for (let y = 0; y < TILE_SIZE; y++) {
    const v = y / TILE_SIZE;
    for (let x = 0; x < TILE_SIZE; x++) {
      const u = x / TILE_SIZE;
      const idx = y * TILE_SIZE + x;

      const macro = tileFbm(u, v, 8, 4, seed + 733);
      const pebble = tileFbm(u, v, 28, 2, seed + 821);
      const snowDust = smoothstep(0.56, 0.78, macro);

      const rockR = 92 + pebble * 46;
      const rockG = 100 + pebble * 46;
      const rockB = 112 + pebble * 48;

      r[idx] = clamp(Math.round(lerp(rockR, 212, snowDust * 0.7)), 0, 255);
      g[idx] = clamp(Math.round(lerp(rockG, 224, snowDust * 0.7)), 0, 255);
      b[idx] = clamp(Math.round(lerp(rockB, 236, snowDust * 0.7)), 0, 255);

      bump[idx] = clamp(Math.round(115 + (pebble - 0.5) * 128 + (macro - 0.5) * 52), 10, 248);
      rough[idx] = clamp(Math.round(lerp(0.86, 0.6, snowDust) * 255), 140, 240);
    }
  }

  return { size: TILE_SIZE, r, g, b, bump, rough };
}

/**
 * Samples height, slope, normal, village mask, and concavity AO once per vertex.
 * Shared between the terrain mesh builder and the procedural texture blender.
 */
export function sampleTerrainGrid(resolution: number): TerrainGridData {
  const side = resolution + 1;
  const total = side * side;
  const heights = new Float32Array(total);
  const slopes = new Float32Array(total);
  const normals = new Float32Array(total * 3);
  const ao = new Float32Array(total);
  const village = new Uint8Array(total);

  for (let iz = 0; iz <= resolution; iz++) {
    const z = -TERRAIN_HALF + (iz / resolution) * TERRAIN_SIZE;
    for (let ix = 0; ix <= resolution; ix++) {
      const x = -TERRAIN_HALF + (ix / resolution) * TERRAIN_SIZE;
      const i = iz * side + ix;
      heights[i] = getHeight(x, z);
      slopes[i] = getSlopePct(x, z);
      const n = getNormal(x, z);
      normals[i * 3] = n.x;
      normals[i * 3 + 1] = n.y;
      normals[i * 3 + 2] = n.z;
      village[i] = isInVillageZone(x, z) ? 1 : 0;
    }
  }

  // Approximate local concavity ambient occlusion from height Laplacian.
  const step = Math.max(1, Math.round(resolution / 64));
  for (let iz = 0; iz <= resolution; iz++) {
    const iz0 = Math.max(0, iz - step);
    const iz1 = Math.min(resolution, iz + step);
    for (let ix = 0; ix <= resolution; ix++) {
      const ix0 = Math.max(0, ix - step);
      const ix1 = Math.min(resolution, ix + step);
      const center = heights[iz * side + ix];
      const avg =
        0.25 *
        (heights[iz * side + ix0] +
          heights[iz * side + ix1] +
          heights[iz0 * side + ix] +
          heights[iz1 * side + ix]);
      // Positive diff => valley/bowl/gully (slightly shaded); negative => ridge (crisp bright).
      const diff = avg - center;
      ao[iz * side + ix] = clamp(0.96 - diff * 0.011, 0.76, 1.04);
    }
  }

  return { resolution, heights, slopes, normals, ao, village };
}

function sampleGridBilinear(
  data: Float32Array,
  side: number,
  gx: number,
  gz: number,
  stride = 1,
  offset = 0,
): number {
  const x0 = Math.min(side - 2, Math.max(0, Math.floor(gx)));
  const z0 = Math.min(side - 2, Math.max(0, Math.floor(gz)));
  const fx = clamp(gx - x0, 0, 1);
  const fz = clamp(gz - z0, 0, 1);

  const i00 = (z0 * side + x0) * stride + offset;
  const i10 = (z0 * side + x0 + 1) * stride + offset;
  const i01 = ((z0 + 1) * side + x0) * stride + offset;
  const i11 = ((z0 + 1) * side + x0 + 1) * stride + offset;

  const top = lerp(data[i00], data[i10], fx);
  const bot = lerp(data[i01], data[i11], fx);
  return lerp(top, bot, fz);
}

const cachedTextures = new Map<string, TerrainTextureSet>();

export function buildTerrainTextures(grid: TerrainGridData): TerrainTextureSet {
  const seed = getTerrainSeed();
  const cacheKey = `${seed}_${grid.resolution}`;
  const existing = cachedTextures.get(cacheKey);
  if (existing) return existing;

  const snow = createSnowTile(seed);
  const granite = createGraniteTile(seed);
  const scree = createScreeTile(seed);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = WORLD_TEX_SIZE;
  albedoCanvas.height = WORLD_TEX_SIZE;
  const albedoCtx = albedoCanvas.getContext('2d')!;
  const albedoImg = albedoCtx.createImageData(WORLD_TEX_SIZE, WORLD_TEX_SIZE);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = WORLD_TEX_SIZE;
  bumpCanvas.height = WORLD_TEX_SIZE;
  const bumpCtx = bumpCanvas.getContext('2d')!;
  const bumpImg = bumpCtx.createImageData(WORLD_TEX_SIZE, WORLD_TEX_SIZE);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = WORLD_TEX_SIZE;
  roughCanvas.height = WORLD_TEX_SIZE;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(WORLD_TEX_SIZE, WORLD_TEX_SIZE);

  const ad = albedoImg.data;
  const bd = bumpImg.data;
  const rd = roughImg.data;

  const side = grid.resolution + 1;
  const villageFloat = new Float32Array(grid.village.length);
  for (let i = 0; i < grid.village.length; i++) {
    villageFloat[i] = grid.village[i];
  }

  for (let py = 0; py < WORLD_TEX_SIZE; py++) {
    const v = py / (WORLD_TEX_SIZE - 1);
    const gz = v * grid.resolution;
    const zWorld = -TERRAIN_HALF + v * TERRAIN_SIZE;

    for (let px = 0; px < WORLD_TEX_SIZE; px++) {
      const u = px / (WORLD_TEX_SIZE - 1);
      const gx = u * grid.resolution;
      const xWorld = -TERRAIN_HALF + u * TERRAIN_SIZE;

      const h = sampleGridBilinear(grid.heights, side, gx, gz);
      const slope = sampleGridBilinear(grid.slopes, side, gx, gz);
      const nx = sampleGridBilinear(grid.normals, side, gx, gz, 3, 0);
      const nz = sampleGridBilinear(grid.normals, side, gx, gz, 3, 2);
      const villageW = sampleGridBilinear(villageFloat, side, gx, gz);

      // Tile coordinates for crisp high-frequency material detail across 1800x1800m.
      const tx = (px * 19) & (TILE_SIZE - 1);
      const ty = (py * 19) & (TILE_SIZE - 1);
      const tIdx = ty * TILE_SIZE + tx;

      // Secondary macro breakup noise prevents uniform contour stripes.
      const breakup =
        (tileNoise(u * 18, v * 18, 18, seed + 907) - 0.5) * 11 +
        (tileNoise(u * 36, v * 36, 36, seed + 971) - 0.5) * 5;
      const adjSlope = slope + breakup * 0.65;

      // Sun/wind facing mask: south/west slopes get slight icy scouring; north hollows retain deep snow.
      const sunExpose = clamp(nx * 0.55 + nz * 0.65, -1, 1);
      const elevMask = smoothstep(195, 385, h);

      // Scree transition around 35..54%, granite cliffs above 48..66% (lower threshold high up in cirque).
      const rockStart = lerp(52, 35, elevMask);
      const screeMask = smoothstep(rockStart - 16, rockStart + 1, adjSlope) * (1 - villageW * 0.9);
      const cliffMask = smoothstep(rockStart - 1, rockStart + 15, adjSlope + sunExpose * 4.5);

      // Wind-scoured blue-ice sheen on exposed high glacial ridges.
      const ridgeIceMask =
        smoothstep(275, 415, h) *
        smoothstep(18, 42, adjSlope) *
        (1 - cliffMask) *
        (0.45 + 0.55 * smoothstep(-0.2, 0.7, -nx * 0.5 + nz * 0.35));

      // Blend Snow → Scree → Granite strictly from slope & elevation.
      let colR = snow.r[tIdx];
      let colG = snow.g[tIdx];
      let colB = snow.b[tIdx];
      let bumpV = snow.bump[tIdx];
      let roughV = snow.rough[tIdx];

      // Subtle cool shadow blue on north-facing snowfields.
      const northShade = smoothstep(0.1, -0.7, nz) * 0.16;
      colR = lerp(colR, 194, northShade);
      colG = lerp(colG, 217, northShade);
      colB = lerp(colB, 242, northShade);

      // Groomed / compacted front de neige plaza tone.
      if (villageW > 0.01) {
        const cord = Math.sin((xWorld + zWorld * 0.15) * 0.85) * 3.5;
        colR = lerp(colR, 224 + cord, villageW * 0.35);
        colG = lerp(colG, 234 + cord, villageW * 0.35);
        colB = lerp(colB, 245 + cord * 0.8, villageW * 0.35);
        roughV = lerp(roughV, 168, villageW * 0.45);
      }

      // Icy wind-scoured high ridges.
      if (ridgeIceMask > 0.01) {
        colR = lerp(colR, 174, ridgeIceMask * 0.62);
        colG = lerp(colG, 208, ridgeIceMask * 0.62);
        colB = lerp(colB, 238, ridgeIceMask * 0.62);
        roughV = lerp(roughV, 82, ridgeIceMask * 0.75);
      }

      // Scree / talus band.
      if (screeMask > 0.01) {
        const sWeight = screeMask * (0.48 + 0.52 * elevMask);
        colR = lerp(colR, scree.r[tIdx], sWeight);
        colG = lerp(colG, scree.g[tIdx], sWeight);
        colB = lerp(colB, scree.b[tIdx], sWeight);
        bumpV = lerp(bumpV, scree.bump[tIdx], sWeight);
        roughV = lerp(roughV, scree.rough[tIdx], sWeight);
      }

      // Dark granite cliff band.
      if (cliffMask > 0.01) {
        colR = lerp(colR, granite.r[tIdx], cliffMask);
        colG = lerp(colG, granite.g[tIdx], cliffMask);
        colB = lerp(colB, granite.b[tIdx], cliffMask);
        bumpV = lerp(bumpV, granite.bump[tIdx], cliffMask);
        roughV = lerp(roughV, granite.rough[tIdx], cliffMask);
      }

      // Faint mossy/pine-needle floor darkening deep under treeline in flat forest pockets.
      if (h < 185 && slope < 28 && villageW < 0.05) {
        const forestNoise = tileNoise(u * 26, v * 26, 26, seed + 1231);
        const duff = smoothstep(185, 55, h) * smoothstep(0.54, 0.9, forestNoise) * 0.14;
        colR = lerp(colR, 164, duff);
        colG = lerp(colG, 184, duff);
        colB = lerp(colB, 196, duff);
      }

      const o = (py * WORLD_TEX_SIZE + px) * 4;
      ad[o] = clamp(Math.round(colR), 0, 255);
      ad[o + 1] = clamp(Math.round(colG), 0, 255);
      ad[o + 2] = clamp(Math.round(colB), 0, 255);
      ad[o + 3] = 255;

      const bv = clamp(Math.round(bumpV), 0, 255);
      bd[o] = bv;
      bd[o + 1] = bv;
      bd[o + 2] = bv;
      bd[o + 3] = 255;

      const rv = clamp(Math.round(roughV), 0, 255);
      rd[o] = rv;
      rd[o + 1] = rv;
      rd[o + 2] = rv;
      rd[o + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = 4;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.flipY = false;
  bumpMap.anisotropy = 4;
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.flipY = false;
  roughnessMap.anisotropy = 4;
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;

  const set: TerrainTextureSet = {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
      cachedTextures.delete(cacheKey);
    },
  };
  cachedTextures.set(cacheKey, set);
  return set;
}

/**
 * Placeholder Phase 3 snow-wear overlay CanvasTexture.
 * Left transparent in Phase 1; skiers and Dameuses will paint directly onto this canvas in Phase 3.
 */
export function createSnowWearTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = SNOW_WEAR_SIZE;
  canvas.height = SNOW_WEAR_SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, SNOW_WEAR_SIZE, SNOW_WEAR_SIZE);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

let cachedCorduroyTex: THREE.CanvasTexture | null = null;

/**
 * Procedural groomed corduroy snow texture for piste ribbons.
 * Cross-section U ∈ [0, 1] feathers smoothly to alpha=0 along both edges;
 * longitudinal V tiles seamlessly along the run length.
 */
export function createCorduroyTexture(): THREE.CanvasTexture {
  if (cachedCorduroyTex) return cachedCorduroyTex;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      // Soft feathered edges on both left and right sides of the groomed corridor.
      const edgeDist = Math.min(u, 1 - u);
      const alpha = smoothstep(0.0, 0.14, edgeDist);

      // Subtle groomed parallel snowcat ridges + light diagonal cross-grain.
      const grooves = Math.sin(u * Math.PI * 52) * 0.5 + 0.5;
      const micro = tileNoise(u * 12, v * 12, 12, 1301);
      const laneShade = Math.sin(u * Math.PI * 6) * 0.025;
      const brightness = 0.9 + grooves * 0.065 + (micro - 0.5) * 0.03 + laneShade;

      // Subtle berm darkening right inside the feathered edges so piste reads cleanly.
      const berm = smoothstep(0.04, 0.18, edgeDist) * (1 - smoothstep(0.18, 0.28, edgeDist)) * 0.04;
      const finalB = brightness - berm;

      const idx = (y * size + x) * 4;
      d[idx] = clamp(Math.round(234 * finalB), 185, 255);
      d[idx + 1] = clamp(Math.round(244 * finalB), 198, 255);
      d[idx + 2] = clamp(Math.round(255 * Math.min(1.03, finalB + 0.02)), 214, 255);
      d[idx + 3] = clamp(Math.round(alpha * 228), 0, 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedCorduroyTex = tex;
  return tex;
}

export interface ChaletTextureSet {
  timberMap: THREE.CanvasTexture;
  slateMap: THREE.CanvasTexture;
  stoneMap: THREE.CanvasTexture;
  dispose: () => void;
}

let cachedChaletTextures: ChaletTextureSet | null = null;

/** Procedural Savoyard timber, slate roof, and stone foundation textures. */
export function createChaletTextureSet(): ChaletTextureSet {
  if (cachedChaletTextures) return cachedChaletTextures;

  const size = 256;

  // 1. Warm Alpine larch timber planks
  const timberCanvas = document.createElement('canvas');
  timberCanvas.width = size;
  timberCanvas.height = size;
  const tCtx = timberCanvas.getContext('2d')!;
  const tImg = tCtx.createImageData(size, size);
  const td = tImg.data;
  const plankCount = 8;
  const plankH = size / plankCount;
  for (let y = 0; y < size; y++) {
    const plankIdx = Math.floor(y / plankH);
    const py = (y % plankH) / plankH;
    const seam = py < 0.07 || py > 0.94 ? 0.58 : 1.0;
    const plankTone = 0.88 + hash2D(plankIdx, 7, 401) * 0.2;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const grain = tileFbm(u * 3, v * 18, 6, 3, 419 + plankIdx * 13);
      const shade = seam * plankTone * (0.85 + grain * 0.26);
      const idx = (y * size + x) * 4;
      td[idx] = clamp(Math.round(138 * shade), 35, 210);
      td[idx + 1] = clamp(Math.round(92 * shade), 24, 160);
      td[idx + 2] = clamp(Math.round(56 * shade), 16, 115);
      td[idx + 3] = 255;
    }
  }
  tCtx.putImageData(tImg, 0, 0);
  const timberMap = new THREE.CanvasTexture(timberCanvas);
  timberMap.colorSpace = THREE.SRGBColorSpace;
  timberMap.wrapS = THREE.RepeatWrapping;
  timberMap.wrapT = THREE.RepeatWrapping;
  timberMap.anisotropy = 4;

  // 2. Dark Alpine slate roof shingles
  const slateCanvas = document.createElement('canvas');
  slateCanvas.width = size;
  slateCanvas.height = size;
  const sCtx = slateCanvas.getContext('2d')!;
  const sImg = sCtx.createImageData(size, size);
  const sd = sImg.data;
  const rows = 10;
  const cols = 8;
  for (let y = 0; y < size; y++) {
    const r = Math.floor((y / size) * rows);
    const ry = ((y / size) * rows) % 1;
    const rowOffset = (r % 2) * 0.5;
    for (let x = 0; x < size; x++) {
      const cxRaw = (x / size) * cols + rowOffset;
      const c = Math.floor(cxRaw) % cols;
      const rx = cxRaw % 1;
      const gap = ry < 0.08 || rx < 0.05 ? 0.62 : 1.0;
      const tileTone = 0.8 + hash2D(c, r, 709) * 0.34;
      const fine = tileNoise((x / size) * 24, (y / size) * 24, 24, 733);
      const shade = gap * tileTone * (0.9 + fine * 0.18);
      const idx = (y * size + x) * 4;
      sd[idx] = clamp(Math.round(54 * shade), 20, 112);
      sd[idx + 1] = clamp(Math.round(62 * shade), 24, 124);
      sd[idx + 2] = clamp(Math.round(74 * shade), 30, 142);
      sd[idx + 3] = 255;
    }
  }
  sCtx.putImageData(sImg, 0, 0);
  const slateMap = new THREE.CanvasTexture(slateCanvas);
  slateMap.colorSpace = THREE.SRGBColorSpace;
  slateMap.wrapS = THREE.RepeatWrapping;
  slateMap.wrapT = THREE.RepeatWrapping;
  slateMap.anisotropy = 4;

  // 3. Stacked Alpine granite foundation masonry
  const stoneCanvas = document.createElement('canvas');
  stoneCanvas.width = size;
  stoneCanvas.height = size;
  const mCtx = stoneCanvas.getContext('2d')!;
  const mImg = mCtx.createImageData(size, size);
  const md = mImg.data;
  const sRows = 7;
  const sCols = 5;
  for (let y = 0; y < size; y++) {
    const r = Math.floor((y / size) * sRows);
    const ry = ((y / size) * sRows) % 1;
    const offset = (r % 2) * 0.45 + hash2D(r, 11, 881) * 0.15;
    for (let x = 0; x < size; x++) {
      const cxRaw = (x / size) * sCols + offset;
      const c = Math.floor(cxRaw) % sCols;
      const rx = cxRaw % 1;
      const mortar = ry < 0.09 || rx < 0.06;
      const speck = tileNoise((x / size) * 28, (y / size) * 28, 28, 919);
      const blockTone = 0.78 + hash2D(c, r, 947) * 0.34;
      const idx = (y * size + x) * 4;
      if (mortar) {
        md[idx] = 74;
        md[idx + 1] = 78;
        md[idx + 2] = 84;
      } else {
        const shade = blockTone * (0.86 + speck * 0.25);
        md[idx] = clamp(Math.round(126 * shade), 58, 178);
        md[idx + 1] = clamp(Math.round(129 * shade), 62, 180);
        md[idx + 2] = clamp(Math.round(134 * shade), 66, 186);
      }
      md[idx + 3] = 255;
    }
  }
  mCtx.putImageData(mImg, 0, 0);
  const stoneMap = new THREE.CanvasTexture(stoneCanvas);
  stoneMap.colorSpace = THREE.SRGBColorSpace;
  stoneMap.wrapS = THREE.RepeatWrapping;
  stoneMap.wrapT = THREE.RepeatWrapping;
  stoneMap.anisotropy = 4;

  const set: ChaletTextureSet = {
    timberMap,
    slateMap,
    stoneMap,
    dispose: () => {
      timberMap.dispose();
      slateMap.dispose();
      stoneMap.dispose();
      cachedChaletTextures = null;
    },
  };
  cachedChaletTextures = set;
  return set;
}
