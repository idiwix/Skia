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
 * - Layered wind-swept drifts, medium billowy powder pillows, directional sastrugi, and powder grain
 * - Deeper cool blue-grey shadow troughs (#9cb6d1) vs sunlit crests (#d3e1ee) for strong ACES contrast
 * - Dead-matte untouched powder roughness (0.88-0.96)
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

      // Seamless periodic domain warp for organic wind-sculpted drifts & pillows.
      const warpU = (tileFbm(u, v, 3, 3, seed + 17) - 0.5) * 0.18;
      const warpV = (tileFbm(u, v, 3, 3, seed + 53) - 0.5) * 0.18;

      // Coarse wind-swept drifts, medium powder pillows, directional sastrugi, and fine powder grain.
      const drift = tileFbm(u + warpU + v, v + warpV, 4, 4, seed + 11);
      const pillows = tileFbm(u + warpV * 0.6, v + warpU * 0.6, 8, 3, seed + 101);
      const sastrugiPhase = TAU * (4 * (u + v) + warpU * 2.5 - warpV * 1.1);
      const sastrugi = Math.pow(Math.sin(sastrugiPhase) * 0.5 + 0.5, 1.3);
      const fine = tileFbm(u, v, 24, 3, seed + 71);

      const heightField = clamp(
        drift * 0.42 + pillows * 0.28 + sastrugi * 0.2 + (fine - 0.5) * 0.2,
        0,
        1,
      );
      const crestT = smoothstep(0.12, 0.88, heightField);

      // Deeper cool blue-grey shadow troughs (#9cb6d1) to soft sunlit powder crests (#d3e1ee).
      const fineTrough = (fine - 0.5) * 10;
      const fineCrest = (fine - 0.5) * 8;
      const troughR = 156 + fineTrough;
      const troughG = 182 + fineTrough;
      const troughB = 209 + fineTrough;

      const crestR = 211 + fineCrest;
      const crestG = 225 + fineCrest;
      const crestB = 238 + fineCrest;

      const rr = lerp(troughR, crestR, crestT);
      const gg = lerp(troughG, crestG, crestT);
      const bb = lerp(troughB, crestB, crestT);

      r[idx] = clamp(Math.round(rr), 150, 216);
      g[idx] = clamp(Math.round(gg), 176, 229);
      b[idx] = clamp(Math.round(bb), 202, 242);

      const bumpVal =
        128 + (heightField - 0.5) * 190 + (fine - 0.5) * 48;
      bump[idx] = clamp(Math.round(bumpVal), 6, 250);

      // Strictly dead-matte untouched powder roughness in [0.88, 0.96].
      const roughVal = clamp(
        0.88 + (1 - crestT) * 0.06 + (0.5 - fine) * 0.04,
        0.88,
        0.96,
      );
      rough[idx] = clamp(Math.round(roughVal * 255), 224, 245);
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
  const repeat = options?.repeat ?? 42;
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
 * - U in [0, 1] spans cross-section width (tight feathered edges + carved cool snow-berm borders)
 * - 5 alternating directional snowcat lanes with crisp overlap seams (readable from Overview)
 * - 18 asymmetric parallel corduroy flutes running strictly down V (razor sharp close-up & mid-range)
 * - Smooth satin roughness (0.48-0.68) alternating by pass & ridge vs matte off-piste powder (0.88-0.96)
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

  const ridgeCount = 18;
  const passCount = 5;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const edgeDist = Math.min(u, 1 - u);

      // Tight outer alpha feathering with full interior opacity.
      const alpha = smoothstep(0.0, 0.045, edgeDist);
      // Pronounced carved cool shaded snow-berm groove along both edges (edgeDist in [0.045, 0.11]).
      const berm =
        smoothstep(0.032, 0.068, edgeDist) *
        (1 - smoothstep(0.072, 0.115, edgeDist));

      // 18 crisp asymmetric parallel corduroy flutes aligned strictly along V.
      const ridgeAngle = TAU * ridgeCount * u;
      const ridgeSin = Math.cos(ridgeAngle);
      const ridgeShadow = Math.sin(ridgeAngle) * 0.25;
      const ridge = clamp(
        Math.pow(ridgeSin * 0.5 + 0.5, 0.85) + ridgeShadow,
        0,
        1,
      );

      // 5 alternating directional snowcat (dameuse) passes with crisp overlap seams.
      const passPos = u * passCount;
      const passIdx = Math.min(passCount - 1, Math.floor(passPos));
      const isEvenPass = passIdx % 2 === 0;
      const passLocal = passPos - passIdx;
      const passEdgeBlend =
        smoothstep(0.0, 0.065, passLocal) * smoothstep(1.0, 0.935, passLocal);
      const isOuterEdge =
        (passIdx === 0 && passLocal < 0.5) ||
        (passIdx === passCount - 1 && passLocal > 0.5);
      const passSeam = isOuterEdge ? 0 : 1 - passEdgeBlend;

      // Subtle longitudinal comb grain tiling seamlessly along V.
      const combGrain = tileFbm(u * 6, v, 24, 2, seed + 37);
      const fineGrain = tileNoise(u * 32, v * 32, 32, seed + 109);
      const grainDelta = (combGrain - 0.5) * 4 + (fineGrain - 0.5) * 3;

      // Even passes: bright crisp white crests (#f6f9fc-#ffffff) over lighter troughs (#d2e0ec).
      // Odd passes: slightly cooler combed sheen (#e6eff7) over deeper troughs (#c2d3e3).
      const troughR = isEvenPass ? 210 : 194;
      const troughG = isEvenPass ? 224 : 211;
      const troughB = isEvenPass ? 236 : 227;
      const crestR = isEvenPass ? 248 : 230;
      const crestG = isEvenPass ? 251 : 239;
      const crestB = isEvenPass ? 253 : 247;

      let rr = lerp(troughR, crestR, ridge) + grainDelta;
      let gg = lerp(troughG, crestG, ridge) + grainDelta;
      let bb = lerp(troughB, crestB, ridge) + grainDelta * 0.7;

      // Crisp longitudinal pass-overlap seam (~#b4c7da) so 5 lanes read from Overview.
      if (passSeam > 0.01) {
        const seamBlend = passSeam * 0.78;
        rr = lerp(rr, 180, seamBlend);
        gg = lerp(gg, 199, seamBlend);
        bb = lerp(bb, 218, seamBlend);
      }

      // Carved snow-bank berm border (~#9eb6ce) along both left and right edges.
      if (berm > 0.01) {
        const bermBlend = berm * 0.82;
        rr = lerp(rr, 158, bermBlend);
        gg = lerp(gg, 182, bermBlend);
        bb = lerp(bb, 206, bermBlend);
      }

      const o = (y * size + x) * 4;
      ad[o] = clamp(Math.round(rr), 152, 255);
      ad[o + 1] = clamp(Math.round(gg), 174, 255);
      ad[o + 2] = clamp(Math.round(bb), 198, 255);
      ad[o + 3] = clamp(Math.round(alpha * 255), 0, 255);

      // Deep crisp corduroy bump heightfield with lane seams and carved berm lip.
      const freshBump =
        128 +
        ridgeSin * 102 -
        passSeam * 135 +
        (combGrain - 0.5) * 14 +
        berm * 38;
      const bv = clamp(Math.round(freshBump), 6, 250);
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
        ridgeSin * 28 +
        (moguls - 0.5) * 96 +
        (chatter - 0.5) * 42 -
        skiTracks * 54 +
        berm * 38;
      const wv = clamp(Math.round(wornBump), 10, 250);
      wd[o] = wv;
      wd[o + 1] = wv;
      wd[o + 2] = wv;
      wd[o + 3] = 255;

      // Satin groomed finish in [0.48, 0.68] alternating by snowcat pass and ridge crest vs trough.
      const baseRough = isEvenPass
        ? lerp(0.58, 0.48, ridge)
        : lerp(0.68, 0.58, ridge);
      const roughVal = clamp(
        baseRough + passSeam * 0.04 + berm * 0.04 + (0.5 - fineGrain) * 0.02,
        0.48,
        0.68,
      );
      const rv = clamp(Math.round(roughVal * 255), 122, 174);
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
