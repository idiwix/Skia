import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { buildResortClearancePredicate } from '../sim/grading';
import {
  TERRAIN_HALF,
  TREELINE_Y,
  VILLAGE_CENTER_X,
  VILLAGE_CENTER_Z,
  VILLAGE_HALF_D,
  VILLAGE_HALF_W,
  getHeight,
  getSlopePct,
  getTerrainSeed,
  isInVillageZone,
} from '../sim/terrain';
import { useUiStore } from '../store/uiStore';
import type { ClearancePredicate } from '../types';

export interface InstancedTreesProps {
  clearancePredicate?: ClearancePredicate;
  targetCount?: number;
}

interface TreePlacement {
  x: number;
  y: number;
  z: number;
  widthScale: number;
  heightScale: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  shade: number;
  hueShift: number;
}

const MAX_TREES = 5200;
const MIN_SPACING = 6.2;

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

/** Multi-scale organic grove density tuned for the 1.8 km Alpine massif. */
function groveDensity(x: number, z: number, seedOffset: number): number {
  const s = seedOffset * 0.0011;
  const macro = Math.sin(x * 0.0085 + s) * Math.cos(z * 0.0078 - s * 0.65);
  const mid = Math.sin(x * 0.017 - z * 0.014 + s * 1.4);
  const fine = Math.cos(x * 0.036 + z * 0.031 - s * 0.5);
  return clamp(0.52 + macro * 0.28 + mid * 0.2 + fine * 0.12, 0, 1);
}

function isNearVillagePlaza(x: number, z: number, margin: number): boolean {
  const dx = Math.abs(x - VILLAGE_CENTER_X);
  const dz = Math.abs(z - VILLAGE_CENTER_Z);
  if (dx <= VILLAGE_HALF_W + margin && dz <= VILLAGE_HALF_D + margin) {
    return true;
  }
  return isInVillageZone(x, z);
}

/**
 * Builds ONE merged non-indexed BufferGeometry representing a semi-realistic French Alps épicéa:
 * - Tapered dark bark trunk
 * - 6 staggered, scalloped, drooping branch whorls (alternating outward bough tips & notches)
 * - Sharp snow-tipped Alpine crown spire
 * - Per-vertex colors blending deep spruce greens (#1c3326–#2f4d3a) with snow caps on upper slopes
 * Rendered in a single InstancedMesh draw call for crisp tablet FPS even at 5,200+ trees.
 */
function buildDetailedEpiceaGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];

  const barkBottom = new THREE.Color('#3b281d');
  const barkTop = new THREE.Color('#291b13');
  const deepGreen = new THREE.Color('#1c3326');
  const midGreen = new THREE.Color('#254231');
  const lightGreen = new THREE.Color('#2f4d3a');
  const snowShade = new THREE.Color('#dceaf6');
  const snowBright = new THREE.Color('#eff6fc');

  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const edge1 = new THREE.Vector3();
  const edge2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const cA = new THREE.Color();
  const cB = new THREE.Color();
  const cC = new THREE.Color();

  const pushTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    colA: THREE.Color,
    colB: THREE.Color,
    colC: THREE.Color,
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    colors.push(colA.r, colA.g, colA.b, colB.r, colB.g, colB.b, colC.r, colC.g, colC.b);
  };

  // 1. Tapered 5-sided bark trunk (y = 0..8.4 m)
  const trunkSides = 5;
  const trunkH = 8.4;
  const rBot = 0.34;
  const rTop = 0.08;
  for (let i = 0; i < trunkSides; i++) {
    const a0 = (i / trunkSides) * Math.PI * 2;
    const a1 = ((i + 1) / trunkSides) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);

    const b0x = c0 * rBot;
    const b0z = s0 * rBot;
    const b1x = c1 * rBot;
    const b1z = s1 * rBot;
    const t0x = c0 * rTop;
    const t0z = s0 * rTop;
    const t1x = c1 * rTop;
    const t1z = s1 * rTop;

    const shade0 = 0.88 + (i % 2) * 0.14;
    const shade1 = 0.88 + ((i + 1) % 2) * 0.14;
    cA.copy(barkBottom).multiplyScalar(shade0);
    cB.copy(barkBottom).multiplyScalar(shade1);
    cC.copy(barkTop).multiplyScalar(shade0);
    pushTri(b0x, 0, b0z, b1x, 0, b1z, t0x, trunkH, t0z, cA, cB, cC);

    cA.copy(barkBottom).multiplyScalar(shade1);
    cB.copy(barkTop).multiplyScalar(shade1);
    cC.copy(barkTop).multiplyScalar(shade0);
    pushTri(b1x, 0, b1z, t1x, trunkH, t1z, t0x, trunkH, t0z, cA, cB, cC);
  }

  // Helper to emit a snow-dusted spruce branch triangle using its actual face normal.
  const pushFoliageTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    tA: number,
    tB: number,
    tC: number,
    tierRatio: number,
    snowBias: number,
  ) => {
    tmpA.set(ax, ay, az);
    tmpB.set(bx, by, bz);
    tmpC.set(cx, cy, cz);
    edge1.subVectors(tmpB, tmpA);
    edge2.subVectors(tmpC, tmpA);
    faceN.crossVectors(edge1, edge2).normalize();

    const up = clamp(faceN.y, 0, 1);
    const computeColor = (out: THREE.Color, radialT: number) => {
      // Dark interior under/near trunk, richer green toward sunlit outer tips.
      out.copy(deepGreen).lerp(midGreen, clamp(radialT * 0.9, 0, 1));
      out.lerp(lightGreen, clamp(radialT * tierRatio * 0.72, 0, 0.7));

      // Snow settles organically on upward-facing branch surfaces and stronger higher up.
      const snowAmount =
        smoothstep(0.18, 0.78, up) *
        clamp(snowBias + radialT * 0.42 + tierRatio * 0.28, 0, 1);
      if (snowAmount > 0.02) {
        const snowMix = snowAmount * (0.58 + 0.36 * tierRatio);
        cB.copy(snowShade).lerp(snowBright, tierRatio * 0.75 + radialT * 0.25);
        out.lerp(cB, clamp(snowMix, 0, 0.92));
      }
    };

    const outA = new THREE.Color();
    const outB = new THREE.Color();
    const outC = new THREE.Color();
    computeColor(outA, tA);
    computeColor(outB, tB);
    computeColor(outC, tC);
    pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, outA, outB, outC);
  };

  // 2. Six layered drooping branch whorls with alternating outward bough tips & scalloped notches.
  const tiers = [
    { baseY: 1.65, apexY: 4.35, radius: 2.95, lobes: 5, droop: 0.56, midBand: true, snow: 0.08, twist: 0.0 },
    { baseY: 3.15, apexY: 5.75, radius: 2.52, lobes: 5, droop: 0.5, midBand: true, snow: 0.16, twist: 1.24 },
    { baseY: 4.7, apexY: 7.05, radius: 2.08, lobes: 5, droop: 0.43, midBand: false, snow: 0.24, twist: 2.48 },
    { baseY: 6.15, apexY: 8.25, radius: 1.62, lobes: 4, droop: 0.36, midBand: false, snow: 0.34, twist: 0.65 },
    { baseY: 7.55, apexY: 9.4, radius: 1.18, lobes: 4, droop: 0.28, midBand: false, snow: 0.46, twist: 1.85 },
    { baseY: 8.85, apexY: 10.45, radius: 0.76, lobes: 4, droop: 0.2, midBand: false, snow: 0.6, twist: 2.92 },
  ];

  const geomRng = mulberry32(88317);

  for (let ti = 0; ti < tiers.length; ti++) {
    const tier = tiers[ti];
    const tierRatio = ti / (tiers.length - 1);
    const segs = tier.lobes * 2;
    const outerX: number[] = [];
    const outerY: number[] = [];
    const outerZ: number[] = [];
    const midX: number[] = [];
    const midY: number[] = [];
    const midZ: number[] = [];

    for (let i = 0; i < segs; i++) {
      const isTip = i % 2 === 0;
      const angle =
        tier.twist +
        (i / segs) * Math.PI * 2 +
        (geomRng() - 0.5) * 0.14;
      const rFactor = isTip
        ? 0.94 + geomRng() * 0.16
        : 0.56 + geomRng() * 0.12;
      const r = tier.radius * rFactor;
      const yDroop = isTip
        ? -tier.droop * (0.82 + geomRng() * 0.36)
        : tier.droop * 0.18 + (geomRng() - 0.5) * 0.14;

      outerX.push(Math.cos(angle) * r);
      outerZ.push(Math.sin(angle) * r);
      outerY.push(tier.baseY + yDroop);

      if (tier.midBand) {
        const mr = r * 0.56;
        const my = lerp(tier.apexY, tier.baseY + yDroop, 0.52) + 0.16;
        midX.push(Math.cos(angle) * mr);
        midZ.push(Math.sin(angle) * mr);
        midY.push(my);
      }
    }

    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      const tOut0 = i % 2 === 0 ? 1.0 : 0.42;
      const tOut1 = j % 2 === 0 ? 1.0 : 0.42;

      if (tier.midBand) {
        // Upper shoulder cone (apex → mid bough ring)
        pushFoliageTri(
          0,
          tier.apexY,
          0,
          midX[j],
          midY[j],
          midZ[j],
          midX[i],
          midY[i],
          midZ[i],
          0.2,
          tOut1 * 0.65,
          tOut0 * 0.65,
          tierRatio,
          tier.snow + 0.08,
        );
        // Drooping scalloped skirt (mid ring → outer bough tips & notches)
        pushFoliageTri(
          midX[i],
          midY[i],
          midZ[i],
          midX[j],
          midY[j],
          midZ[j],
          outerX[i],
          outerY[i],
          outerZ[i],
          tOut0 * 0.65,
          tOut1 * 0.65,
          tOut0,
          tierRatio,
          tier.snow,
        );
        pushFoliageTri(
          midX[j],
          midY[j],
          midZ[j],
          outerX[j],
          outerY[j],
          outerZ[j],
          outerX[i],
          outerY[i],
          outerZ[i],
          tOut1 * 0.65,
          tOut1,
          tOut0,
          tierRatio,
          tier.snow,
        );
      } else {
        // Single sculpted scalloped tier for mid/upper whorls (saves triangles, sharp silhouette)
        pushFoliageTri(
          0,
          tier.apexY,
          0,
          outerX[j],
          outerY[j],
          outerZ[j],
          outerX[i],
          outerY[i],
          outerZ[i],
          0.25,
          tOut1,
          tOut0,
          tierRatio,
          tier.snow,
        );
      }
    }
  }

  // 3. Sharp snow-capped crown leader spire (y = 9.75..11.95 m)
  const spireSegs = 6;
  const spireBaseY = 9.75;
  const spireTipY = 11.95;
  const spireR = 0.48;
  for (let i = 0; i < spireSegs; i++) {
    const a0 = (i / spireSegs) * Math.PI * 2;
    const a1 = ((i + 1) / spireSegs) * Math.PI * 2;
    const r0 = spireR * (i % 2 === 0 ? 1.05 : 0.72);
    const r1 = spireR * ((i + 1) % 2 === 0 ? 1.05 : 0.72);
    pushFoliageTri(
      0,
      spireTipY,
      0,
      Math.cos(a1) * r1,
      spireBaseY,
      Math.sin(a1) * r1,
      Math.cos(a0) * r0,
      spireBaseY,
      Math.sin(a0) * r0,
      1.0,
      0.8,
      0.8,
      1.0,
      0.72,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function generateTreePlacements(seed: number, targetCount: number): TreePlacement[] {
  const rng = mulberry32((seed ^ 0x5f3759df) >>> 0);
  const placements: TreePlacement[] = [];
  const cellSize = MIN_SPACING;
  const buckets = new Map<number, number[]>();

  const keyFor = (cx: number, cz: number) => (cx + 512) * 1024 + (cz + 512);

  const canPlace = (x: number, z: number, minDistSq: number): boolean => {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const list = buckets.get(keyFor(cx + dx, cz + dz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const p = placements[list[i]];
          const ddx = p.x - x;
          const ddz = p.z - z;
          if (ddx * ddx + ddz * ddz < minDistSq) return false;
        }
      }
    }
    return true;
  };

  const margin = 25;
  const span = (TERRAIN_HALF - margin) * 2;
  const maxAttempts = targetCount * 16;
  const minDistSq = MIN_SPACING * MIN_SPACING;

  for (let attempt = 0; attempt < maxAttempts && placements.length < targetCount; attempt++) {
    const x = -(TERRAIN_HALF - margin) + rng() * span;
    const z = -(TERRAIN_HALF - margin) + rng() * span;

    // Keep the leveled front de neige plaza and a 14m apron clear for village buildings.
    if (isNearVillagePlaza(x, z, 14)) continue;

    const y = getHeight(x, z);
    if (y >= TREELINE_Y || y < 5) continue;

    const slope = getSlopePct(x, z);
    if (slope >= 42) continue;

    // Organic density tapering near treeline (185..230 m) and rocky steep flanks (28..42%).
    const treelineProb = 1 - smoothstep(185, TREELINE_Y, y);
    const slopeProb = 1 - smoothstep(28, 42, slope);
    const grove = groveDensity(x, z, seed & 0xffff);
    // Denser lower/mid forests, natural meadow clearings across the sunny west bowl.
    const westMeadow =
      x < -160 && x > -560 && z > -140 && z < 340
        ? 0.62
        : 1.0;
    const keepProb = treelineProb * slopeProb * (0.24 + grove * 0.76) * westMeadow;
    if (rng() > keepProb) continue;

    // Scenic open sightline apron right above the front de neige center.
    if (z > 210 && z < 395 && Math.abs(x) < 42 && rng() < 0.68) continue;

    if (!canPlace(x, z, minDistSq)) continue;

    // Non-uniform height/width silhouettes: tall narrow old-growth vs shorter fuller firs.
    const treelineStunt = 0.64 + 0.42 * treelineProb;
    const archetype = rng();
    let widthScale: number;
    let heightScale: number;
    if (archetype < 0.38) {
      // Tall narrow old-growth spruce
      widthScale = (0.8 + rng() * 0.25) * treelineStunt;
      heightScale = (1.25 + rng() * 0.6) * treelineStunt;
    } else {
      // Shorter fuller Alpine fir
      widthScale = (0.95 + rng() * 0.4) * treelineStunt;
      heightScale = (0.82 + rng() * 0.43) * treelineStunt;
    }

    const idx = placements.length;
    placements.push({
      x,
      y: y - 0.65, // seat trunk firmly into slopes so trees never float
      z,
      widthScale,
      heightScale,
      rotY: rng() * Math.PI * 2,
      tiltX: (rng() - 0.5) * 0.104, // ±3°
      tiltZ: (rng() - 0.5) * 0.104, // ±3°
      shade: 0.86 + rng() * 0.22,
      hueShift: (rng() - 0.5) * 0.06,
    });

    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    const k = keyFor(cx, cz);
    const list = buckets.get(k);
    if (list) {
      list.push(idx);
    } else {
      buckets.set(k, [idx]);
    }
  }

  return placements;
}

/**
 * Reusable clearance predicate hook for Phase 2 pistes, lifts, and buildings.
 * Combines explicit predicate callbacks with dynamic clearanceZones from uiStore.
 */
export function useTreeClearancePredicate(
  externalPredicate?: ClearancePredicate,
): { predicate: ClearancePredicate; version: number } {
  const pistes = useUiStore((s) => s.snapshot.pistes);
  const lifts = useUiStore((s) => s.snapshot.lifts);
  const buildings = useUiStore((s) => s.snapshot.buildings);
  const clearanceZones = useUiStore((s) => s.clearanceZones);
  const clearanceVersion = useUiStore((s) => s.clearanceVersion);

  const predicate = useMemo<ClearancePredicate>(() => {
    const resortPredicate = buildResortClearancePredicate(pistes, lifts, buildings);
    const hasZones = clearanceZones.length > 0;
    return (x: number, z: number): boolean => {
      if (externalPredicate && externalPredicate(x, z)) return true;
      if (resortPredicate(x, z)) return true;
      if (hasZones) {
        for (let i = 0; i < clearanceZones.length; i++) {
          const zObj = clearanceZones[i];
          const dx = x - zObj.x;
          const dz = z - zObj.z;
          if (dx * dx + dz * dz <= zObj.radius * zObj.radius) {
            return true;
          }
        }
      }
      return false;
    };
  }, [externalPredicate, pistes, lifts, buildings, clearanceZones]);

  return { predicate, version: clearanceVersion };
}

export function InstancedTrees({
  clearancePredicate,
  targetCount = MAX_TREES,
}: InstancedTreesProps) {
  const seed = useUiStore((s) => s.snapshot.seed);
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const { predicate, version } = useTreeClearancePredicate(clearancePredicate);

  const geometry = useMemo(() => buildDetailedEpiceaGeometry(), []);

  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.88,
        metalness: 0.0,
        flatShading: true,
        side: THREE.DoubleSide,
        shadowSide: THREE.FrontSide,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  const placements = useMemo(() => {
    const activeSeed = seed || getTerrainSeed();
    return generateTreePlacements(activeSeed, targetCount);
  }, [seed, targetCount]);

  // Precompute instance matrices once so clearance updates stay instantaneous.
  const baseMatrices = useMemo(() => {
    const count = placements.length;
    const mats = new Float32Array(count * 16);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < count; i++) {
      const p = placements[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.tiltX, p.rotY, p.tiltZ);
      dummy.scale.set(p.widthScale, p.heightScale, p.widthScale);
      dummy.updateMatrix();
      dummy.matrix.toArray(mats, i * 16);
    }

    return mats;
  }, [placements]);

  // Populate initial transforms and subtle per-instance brightness/hue jitter.
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const mat = new THREE.Matrix4();
    const color = new THREE.Color();
    const count = placements.length;

    for (let i = 0; i < count; i++) {
      const p = placements[i];
      mat.fromArray(baseMatrices, i * 16);
      mesh.setMatrixAt(i, mat);
      color.setRGB(
        clamp(p.shade - p.hueShift * 0.4, 0.78, 1.12),
        clamp(p.shade + p.hueShift * 0.5, 0.8, 1.14),
        clamp(p.shade + p.hueShift * 0.8, 0.8, 1.14),
      );
      mesh.setColorAt(i, color);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [placements, baseMatrices]);

  // Apply clearance predicate updates cleanly outside useFrame.
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const mat = new THREE.Matrix4();
    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    const count = placements.length;
    let changed = false;

    for (let i = 0; i < count; i++) {
      const p = placements[i];
      if (predicate(p.x, p.z)) {
        mesh.setMatrixAt(i, zeroMat);
        changed = true;
      } else if (version > 0 || clearancePredicate) {
        mat.fromArray(baseMatrices, i * 16);
        mesh.setMatrixAt(i, mat);
        changed = true;
      }
    }

    if (changed) {
      mesh.instanceMatrix.needsUpdate = true;
    }
  }, [placements, baseMatrices, predicate, version, clearancePredicate]);

  return (
    <instancedMesh
      name="instanced-epiceas"
      ref={meshRef}
      args={[geometry, material, placements.length]}
      castShadow
      receiveShadow
      frustumCulled={false}
    />
  );
}
