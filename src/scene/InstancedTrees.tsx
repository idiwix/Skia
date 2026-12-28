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
import { createFirTreeResources } from './assets/buildFirTree';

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
  const trunkMeshRef = useRef<THREE.InstancedMesh>(null);
  const foliageMeshRef = useRef<THREE.InstancedMesh>(null);

  const { predicate, version } = useTreeClearancePredicate(clearancePredicate);

  const fir = useMemo(() => createFirTreeResources(), []);

  useEffect(() => {
    return () => {
      fir.dispose();
    };
  }, [fir]);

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

  // Populate initial transforms and subtle per-instance brightness/hue jitter on foliage only.
  useEffect(() => {
    const trunkMesh = trunkMeshRef.current;
    const foliageMesh = foliageMeshRef.current;
    if (!trunkMesh || !foliageMesh) return;

    const mat = new THREE.Matrix4();
    const color = new THREE.Color();
    const count = placements.length;

    for (let i = 0; i < count; i++) {
      const p = placements[i];
      mat.fromArray(baseMatrices, i * 16);
      trunkMesh.setMatrixAt(i, mat);
      foliageMesh.setMatrixAt(i, mat);
      color.setRGB(
        clamp(p.shade - p.hueShift * 0.4, 0.78, 1.12),
        clamp(p.shade + p.hueShift * 0.5, 0.8, 1.14),
        clamp(p.shade + p.hueShift * 0.8, 0.8, 1.14),
      );
      foliageMesh.setColorAt(i, color);
    }

    trunkMesh.instanceMatrix.needsUpdate = true;
    foliageMesh.instanceMatrix.needsUpdate = true;
    if (foliageMesh.instanceColor) foliageMesh.instanceColor.needsUpdate = true;
  }, [placements, baseMatrices]);

  // Apply clearance predicate updates cleanly outside useFrame to both trunk and foliage.
  useEffect(() => {
    const trunkMesh = trunkMeshRef.current;
    const foliageMesh = foliageMeshRef.current;
    if (!trunkMesh || !foliageMesh) return;

    const mat = new THREE.Matrix4();
    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    const count = placements.length;
    let changed = false;

    for (let i = 0; i < count; i++) {
      const p = placements[i];
      if (predicate(p.x, p.z)) {
        trunkMesh.setMatrixAt(i, zeroMat);
        foliageMesh.setMatrixAt(i, zeroMat);
        changed = true;
      } else if (version > 0 || clearancePredicate) {
        mat.fromArray(baseMatrices, i * 16);
        trunkMesh.setMatrixAt(i, mat);
        foliageMesh.setMatrixAt(i, mat);
        changed = true;
      }
    }

    if (changed) {
      trunkMesh.instanceMatrix.needsUpdate = true;
      foliageMesh.instanceMatrix.needsUpdate = true;
    }
  }, [placements, baseMatrices, predicate, version, clearancePredicate]);

  return (
    <group name="instanced-epiceas">
      <instancedMesh
        ref={trunkMeshRef}
        args={[fir.trunkGeometry, fir.trunkMaterial, placements.length]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={foliageMeshRef}
        args={[fir.foliageGeometry, fir.foliageMaterial, placements.length]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
    </group>
  );
}
