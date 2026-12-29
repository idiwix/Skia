import * as THREE from 'three';

export interface OffPisteSnowTileData {
  size: number;
  r: Uint8Array;
  g: Uint8Array;
  b: Uint8Array;
  bump: Uint8Array;
  rough: Uint8Array;
}

export interface SnowTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  dispose: () => void;
}

export interface CorduroySnowTextureSet extends SnowTextureSet {
  wornBumpMap: THREE.CanvasTexture;
}

const TAU = Math.PI * 2;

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

export function hash2D(ix: number, iy: number, seed: number): number {
  let n =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Seamless tileable value noise over integer period [0, period). */
export function tileNoise(
  x: number,
  y: number,
  period: number,
  seed: number,
): number {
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

export function tileFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
): number {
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

export function clampAnisotropy(maxAnisotropy?: number): number {
  return Math.max(1, Math.min(4, Math.floor(maxAnisotropy ?? 4)));
}

/**
 * Generates seamless tileable off-piste Alpine snow channels:
 * - Warped multi-octave wind-swept sastrugi drifts & hollows
 * - Cool blue-grey shadow variation (#b8cce0-#dde8f2) for clear contrast against groomed pistes
 * - Matte powder roughness (0.85-0.95)
 */
export function generateOffPisteSnowTile(
  size = 256,
  seed = 1786,
): OffPisteSnowTileData {
  const count = size * size;
  const r = new Uint8Array(count);
  const g = new Uint8Array(count);
  const b = new Uint8Array(count);
  const bump = new Uint8Array(count);
  const rough = new Uint8Array(count);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;

      // Seamless periodic domain warp for organic wind-sculpted drifts.
      const warpU = (tileFbm(u, v, 3, 3, seed + 17) - 0.5) * 0.16;
      const warpV = (tileFbm(u, v, 3, 3, seed + 53) - 0.5) * 0.16;

      // Integer-periodic diagonal drift alignment guarantees zero seam at wrap borders.
      const drift = tileFbm(u + warpU + v, v + warpV, 4, 4, seed + 11);
      const sastrugiPhase = TAU * (3 * (u + v) + warpU * 2.2 - warpV * 0.9);
      const sastrugi = Math.pow(Math.sin(sastrugiPhase) * 0.5 + 0.5, 1.35);
      const fine = tileFbm(u, v, 20, 3, seed + 71);

      const heightField = clamp(
        drift * 0.66 + sastrugi * 0.26 + (fine - 0.5) * 0.14,
        0,
        1,
      );
      const crestT = smoothstep(0.14, 0.88, heightField);

      // Cool blue-grey shadow troughs (#b8cce0) to soft sunlit drifts (#dde8f2).
      const fineTrough = (fine - 0.5) * 8;
      const fineCrest = (fine - 0.5) * 6;
      const troughR = 184 + fineTrough;
      const troughG = 204 + fineTrough;
      const troughB = 224 + fineTrough;

      const crestR = 221 + fineCrest;
      const crestG = 232 + fineCrest;
      const crestB = 242 + fineCrest;

      const rr = lerp(troughR, crestR, crestT);
      const gg = lerp(troughG, crestG, crestT);
      const bb = lerp(troughB, crestB, crestT);

      r[idx] = clamp(Math.round(rr), 180, 224);
      g[idx] = clamp(Math.round(gg), 200, 235);
      b[idx] = clamp(Math.round(bb), 220, 245);

      const bumpVal =
        128 + (heightField - 0.5) * 140 + (fine - 0.5) * 32;
      bump[idx] = clamp(Math.round(bumpVal), 12, 244);

      // Strictly matte untouched powder roughness in [0.85, 0.95].
      const roughVal = clamp(
        0.85 + (1 - crestT) * 0.08 + (0.5 - fine) * 0.04,
        0.85,
        0.95,
      );
      rough[idx] = clamp(Math.round(roughVal * 255), 217, 242);
    }
  }

  return { size, r, g, b, bump, rough };
}

function writeChannelCanvas(
  size: number,
  fill: (data: Uint8ClampedArray) => void,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  fill(img.data);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function createOffPisteSnowTextures(options?: {
  size?: number;
  seed?: number;
  maxAnisotropy?: number;
  repeat?: number;
}): SnowTextureSet {
  const size = options?.size ?? 512;
  const seed = options?.seed ?? 1786;
  const repeat = options?.repeat ?? 32;
  const anisotropy = clampAnisotropy(options?.maxAnisotropy);

  const tile = generateOffPisteSnowTile(size, seed);

  const albedoCanvas = writeChannelCanvas(size, (d) => {
    for (let i = 0; i < size * size; i++) {
      const o = i * 4;
      d[o] = tile.r[i];
      d[o + 1] = tile.g[i];
      d[o + 2] = tile.b[i];
      d[o + 3] = 255;
    }
  });

  const bumpCanvas = writeChannelCanvas(size, (d) => {
    for (let i = 0; i < size * size; i++) {
      const o = i * 4;
      const v = tile.bump[i];
      d[o] = v;
      d[o + 1] = v;
      d[o + 2] = v;
      d[o + 3] = 255;
    }
  });

  const roughCanvas = writeChannelCanvas(size, (d) => {
    for (let i = 0; i < size * size; i++) {
      const o = i * 4;
      const v = tile.rough[i];
      d[o] = v;
      d[o + 1] = v;
      d[o + 2] = v;
      d[o + 3] = 255;
    }
  });

  const configure = (tex: THREE.CanvasTexture, srgb: boolean) => {
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.anisotropy = anisotropy;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  };

  const map = configure(new THREE.CanvasTexture(albedoCanvas), true);
  const bumpMap = configure(new THREE.CanvasTexture(bumpCanvas), false);
  const roughnessMap = configure(new THREE.CanvasTexture(roughCanvas), false);

  let disposed = false;

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Procedural dameuse corduroy snow textures for piste ribbons:
 * - U in [0, 1] spans cross-section width (tight feathered edges + cool shaded snow berms)
 * - V tiles seamlessly down the slope with 24 crisp parallel corduroy flutes and 5 groomer passes
 * - Bright neutral-white compacted snow (#e6edf2-#f5f8fa) with roughness 0.55-0.70
 */
export function createCorduroySnowTextures(options?: {
  size?: number;
  seed?: number;
  maxAnisotropy?: number;
}): CorduroySnowTextureSet {
  const size = options?.size ?? 512;
  const seed = options?.seed ?? 2309;
  const anisotropy = clampAnisotropy(options?.maxAnisotropy);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d')!;
  const albedoImg = albedoCtx.createImageData(size, size);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d')!;
  const bumpImg = bumpCtx.createImageData(size, size);

  const wornBumpCanvas = document.createElement('canvas');
  wornBumpCanvas.width = size;
  wornBumpCanvas.height = size;
  const wornBumpCtx = wornBumpCanvas.getContext('2d')!;
  const wornBumpImg = wornBumpCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  const ad = albedoImg.data;
  const bd = bumpImg.data;
  const wd = wornBumpImg.data;
  const rd = roughImg.data;

  const ridgeCount = 22;
  const passCount = 5;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const edgeDist = Math.min(u, 1 - u);

      // Tight outer alpha feathering with full interior opacity so off-piste snow does not bleed through.
      const alpha = smoothstep(0.0, 0.05, edgeDist);
      // Distinct cool shaded snow berm strip along both edges (edgeDist in [0.04, 0.145]).
      const berm =
        smoothstep(0.035, 0.08, edgeDist) *
        (1 - smoothstep(0.08, 0.145, edgeDist));

      // 22 crisp parallel dameuse corduroy flutes running strictly down V (survives overview mipmaps).
      const ridgeSin = Math.cos(TAU * ridgeCount * u);
      const ridge = Math.pow(ridgeSin * 0.5 + 0.5, 0.8);

      // 5 alternating snowcat passes across piste width with crisp lane seams.
      const passPos = u * passCount;
      const passIdx = Math.min(passCount - 1, Math.floor(passPos));
      const passLocal = passPos - passIdx;
      const passEdgeBlend =
        smoothstep(0.0, 0.07, passLocal) * smoothstep(1.0, 0.93, passLocal);
      const passContrast =
        (passIdx % 2 === 0 ? 1 : -1) * 0.13 * passEdgeBlend;
      const passSeam = (1 - passEdgeBlend) * 0.24;

      // Longitudinal comb chatter tiling seamlessly along V.
      const combGrain = tileFbm(u * 6, v, 24, 2, seed + 37);
      const fineGrain = tileNoise(u * 32, v * 32, 32, seed + 109);

      // Crisp neutral-white groomed snow palette (#dfe8f0 - #f7fafc) with clear stripe modulation.
      const snowT = clamp(
        0.5 +
          (ridge - 0.5) * 0.78 +
          passContrast -
          passSeam +
          (combGrain - 0.5) * 0.05 +
          (fineGrain - 0.5) * 0.03,
        0,
        1,
      );

      let rr = lerp(223, 247, snowT);
      let gg = lerp(232, 250, snowT);
      let bb = lerp(240, 252, snowT);

      // Recessed cool-shaded snow berm lip along both sides (~#b7c8d9).
      if (berm > 0) {
        rr = lerp(rr, 183, berm * 0.72);
        gg = lerp(gg, 200, berm * 0.72);
        bb = lerp(bb, 217, berm * 0.72);
      }

      const o = (y * size + x) * 4;
      ad[o] = clamp(Math.round(rr), 180, 250);
      ad[o + 1] = clamp(Math.round(gg), 196, 252);
      ad[o + 2] = clamp(Math.round(bb), 212, 254);
      ad[o + 3] = clamp(Math.round(alpha * 255), 0, 255);

      // Strong parallel groomed corduroy bump heightfield.
      const freshBump =
        128 +
        ridgeSin * 88 -
        passSeam * 125 +
        (combGrain - 0.5) * 14 +
        berm * 32;
      const bv = clamp(Math.round(freshBump), 12, 248);
      bd[o] = bv;
      bd[o + 1] = bv;
      bd[o + 2] = bv;
      bd[o + 3] = 255;

      // Worn afternoon bump heightfield: flattened corduroy + diagonal carved ski tracks + mogul ripples.
      const carveArcA = Math.sin(
        TAU * (v * 3 + Math.sin(TAU * (u * 2.5 + 0.1)) * 0.45 + u * 5),
      );
      const carveArcB = Math.sin(
        TAU * (v * 4 - Math.cos(TAU * (u * 2.2 - 0.2)) * 0.4 - u * 4),
      );
      const skiTracks =
        (smoothstep(0.62, 0.94, carveArcA) +
          smoothstep(0.68, 0.96, carveArcB)) *
        0.5;
      const moguls = tileFbm(u * 4 + 0.3, v, 8, 3, seed + 443);
      const chatter = tileFbm(u * 12, v, 24, 2, seed + 577);

      const wornBump =
        128 +
        ridgeSin * 24 +
        (moguls - 0.5) * 96 +
        (chatter - 0.5) * 42 -
        skiTracks * 54 +
        berm * 34;
      const wv = clamp(Math.round(wornBump), 10, 250);
      wd[o] = wv;
      wd[o + 1] = wv;
      wd[o + 2] = wv;
      wd[o + 3] = 255;

      // Roughness strictly in [0.55, 0.70] so sunlight catches groomer tracks vs matte off-piste.
      const roughVal = clamp(
        lerp(0.68, 0.55, ridge) + berm * 0.04 + (0.5 - fineGrain) * 0.03,
        0.55,
        0.70,
      );
      const rv = clamp(Math.round(roughVal * 255), 140, 179);
      rd[o] = rv;
      rd[o + 1] = rv;
      rd[o + 2] = rv;
      rd[o + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);
  wornBumpCtx.putImageData(wornBumpImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const configure = (tex: THREE.CanvasTexture, srgb: boolean) => {
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = anisotropy;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  };

  const map = configure(new THREE.CanvasTexture(albedoCanvas), true);
  const bumpMap = configure(new THREE.CanvasTexture(bumpCanvas), false);
  const wornBumpMap = configure(new THREE.CanvasTexture(wornBumpCanvas), false);
  const roughnessMap = configure(new THREE.CanvasTexture(roughCanvas), false);

  let disposed = false;

  return {
    map,
    bumpMap,
    wornBumpMap,
    roughnessMap,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      map.dispose();
      bumpMap.dispose();
      wornBumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}
