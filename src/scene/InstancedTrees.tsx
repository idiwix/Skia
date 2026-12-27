import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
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
  scale: number;
  heightScale: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  shade: number;
  snowMix: number;
}

const MAX_TREES = 3150;
const MIN_SPACING = 4.6;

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

/** Fast deterministic grove clustering function (pure math, no allocations). */
function groveDensity(x: number, z: number, seedOffset: number): number {
  const s = seedOffset * 0.0013;
  const a = Math.sin(x * 0.021 + s) * Math.cos(z * 0.019 - s * 0.7);
  const b = Math.sin((x * 0.014 - z * 0.017) + s * 1.4);
  const c = Math.cos((x * 0.043 + z * 0.039) - s * 0.5);
  return clamp(0.5 + a * 0.25 + b * 0.2 + c * 0.12, 0, 1);
}

function isNearVillagePlaza(x: number, z: number, margin: number): boolean {
  const dx = Math.abs(x - VILLAGE_CENTER_X);
  const dz = Math.abs(z - VILLAGE_CENTER_Z);
  if (dx <= VILLAGE_HALF_W + margin && dz <= VILLAGE_HALF_D + margin) {
    return true;
  }
  return isInVillageZone(x, z);
}

function buildConeWithSnowGradient(
  radius: number,
  height: number,
  radialSegments: number,
  baseHex: string,
  tipHex: string,
  snowStart: number,
): THREE.ConeGeometry {
  const geo = new THREE.ConeGeometry(radius, height, radialSegments, 2);
  geo.translate(0, height * 0.5, 0);

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  const baseColor = new THREE.Color(baseHex);
  const midColor = new THREE.Color(baseHex).lerp(new THREE.Color('#2d5a42'), 0.35);
  const snowColor = new THREE.Color(tipHex);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);
    const hRatio = clamp(y / height, 0, 1);

    // Subtle organic branch sag irregularity around the rim.
    if (hRatio < 0.15) {
      const jitter = Math.sin(x * 3.1 + z * 2.7) * 0.12;
      pos.setY(i, y + jitter);
    }

    // Snow accumulates mainly on upper half and upward-facing facets.
    const snowWeight =
      smoothstep(snowStart, 0.96, hRatio) *
      clamp(0.55 + ny * 0.75, 0, 1);

    tmp.copy(baseColor).lerp(midColor, hRatio * 0.65).lerp(snowColor, snowWeight * 0.88);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function generateTreePlacements(seed: number, targetCount: number): TreePlacement[] {
  const rng = mulberry32((seed ^ 0x5f3759df) >>> 0);
  const placements: TreePlacement[] = [];
  const cellSize = MIN_SPACING;
  const buckets = new Map<number, number[]>();

  const keyFor = (cx: number, cz: number) => (cx + 256) * 512 + (cz + 256);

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

  const margin = 15;
  const span = (TERRAIN_HALF - margin) * 2;
  const maxAttempts = targetCount * 11;
  const minDistSq = MIN_SPACING * MIN_SPACING;

  for (let attempt = 0; attempt < maxAttempts && placements.length < targetCount; attempt++) {
    const x = -(TERRAIN_HALF - margin) + rng() * span;
    const z = -(TERRAIN_HALF - margin) + rng() * span;

    // Keep the core front de neige plaza and an 8m apron clear for village buildings.
    if (isNearVillagePlaza(x, z, 8.5)) continue;

    const y = getHeight(x, z);
    if (y >= TREELINE_Y || y < 5) continue;

    const slope = getSlopePct(x, z);
    if (slope >= 40) continue;

    // Feather density naturally near treeline (132..165m) and steeper rocky slopes (28..40%).
    const treelineProb = 1 - smoothstep(132, TREELINE_Y, y);
    const slopeProb = 1 - smoothstep(28, 40, slope);
    const grove = groveDensity(x, z, seed & 0xffff);
    const keepProb = treelineProb * slopeProb * (0.28 + grove * 0.72);
    if (rng() > keepProb) continue;

    // Slight open sightline corridor right in front of the village for scenic alpine framing.
    if (z > 130 && z < 268 && Math.abs(x) < 24 && rng() < 0.72) continue;

    if (!canPlace(x, z, minDistSq)) continue;

    const treelineScale = 0.68 + 0.38 * treelineProb;
    const scale = (0.76 + rng() * 0.56) * treelineScale;
    const heightScale = 0.88 + rng() * 0.36;

    const idx = placements.length;
    placements.push({
      x,
      y: y - 0.35, // seat trunk firmly into slopes so trees never float
      z,
      scale,
      heightScale,
      rotY: rng() * Math.PI * 2,
      tiltX: (rng() - 0.5) * 0.055,
      tiltZ: (rng() - 0.5) * 0.055,
      shade: 0.84 + rng() * 0.24,
      snowMix: rng(),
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
  const clearanceZones = useUiStore((s) => s.clearanceZones);
  const clearanceVersion = useUiStore((s) => s.clearanceVersion);

  const predicate = useMemo<ClearancePredicate>(() => {
    const hasZones = clearanceZones.length > 0;
    return (x: number, z: number): boolean => {
      if (externalPredicate && externalPredicate(x, z)) return true;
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
  }, [externalPredicate, clearanceZones]);

  return { predicate, version: clearanceVersion };
}

export function InstancedTrees({
  clearancePredicate,
  targetCount = MAX_TREES,
}: InstancedTreesProps) {
  const seed = useUiStore((s) => s.snapshot.seed);
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const tier1Ref = useRef<THREE.InstancedMesh>(null);
  const tier2Ref = useRef<THREE.InstancedMesh>(null);
  const tier3Ref = useRef<THREE.InstancedMesh>(null);

  const { predicate, version } = useTreeClearancePredicate(clearancePredicate);

  const geometries = useMemo(() => {
    const trunk = new THREE.CylinderGeometry(0.18, 0.36, 2.8, 5);
    trunk.translate(0, 1.4, 0);

    const tier1 = buildConeWithSnowGradient(2.25, 3.8, 7, '#183324', '#d9e7f4', 0.48);
    const tier2 = buildConeWithSnowGradient(1.68, 3.4, 7, '#1f3f2d', '#e4eff9', 0.42);
    const tier3 = buildConeWithSnowGradient(1.08, 3.0, 6, '#264d37', '#f1f7fd', 0.35);

    return { trunk, tier1, tier2, tier3 };
  }, []);

  const materials = useMemo(() => {
    const trunk = new THREE.MeshStandardMaterial({
      color: '#3c2b21',
      roughness: 0.94,
      metalness: 0.0,
    });
    const foliage = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.0,
      flatShading: true,
    });
    return { trunk, foliage };
  }, []);

  useEffect(() => {
    return () => {
      geometries.trunk.dispose();
      geometries.tier1.dispose();
      geometries.tier2.dispose();
      geometries.tier3.dispose();
      materials.trunk.dispose();
      materials.foliage.dispose();
    };
  }, [geometries, materials]);

  const placements = useMemo(() => {
    // Keep terrain seed synchronized with snapshot seed without mutating outside render.
    const activeSeed = seed || getTerrainSeed();
    return generateTreePlacements(activeSeed, targetCount);
  }, [seed, targetCount]);

  // Precompute base matrices once per placement list so clearance updates are ultra-fast.
  const baseMatrices = useMemo(() => {
    const count = placements.length;
    const trunkMats = new Float32Array(count * 16);
    const tier1Mats = new Float32Array(count * 16);
    const tier2Mats = new Float32Array(count * 16);
    const tier3Mats = new Float32Array(count * 16);

    const dummy = new THREE.Object3D();
    const pos = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
      const p = placements[i];
      dummy.rotation.set(p.tiltX, p.rotY, p.tiltZ);

      // Trunk
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.set(p.scale, p.scale * p.heightScale, p.scale);
      dummy.updateMatrix();
      dummy.matrix.toArray(trunkMats, i * 16);

      // Tier 1 (lower skirt)
      pos.set(0, 1.85 * p.scale * p.heightScale, 0).applyEuler(dummy.rotation);
      dummy.position.set(p.x + pos.x, p.y + pos.y, p.z + pos.z);
      dummy.scale.set(p.scale * 1.03, p.scale * p.heightScale, p.scale * 1.03);
      dummy.updateMatrix();
      dummy.matrix.toArray(tier1Mats, i * 16);

      // Tier 2 (middle boughs)
      pos.set(0, 4.1 * p.scale * p.heightScale, 0).applyEuler(dummy.rotation);
      dummy.position.set(p.x + pos.x, p.y + pos.y, p.z + pos.z);
      dummy.scale.set(p.scale * 0.98, p.scale * p.heightScale, p.scale * 0.98);
      dummy.updateMatrix();
      dummy.matrix.toArray(tier2Mats, i * 16);

      // Tier 3 (upper crown)
      pos.set(0, 6.25 * p.scale * p.heightScale, 0).applyEuler(dummy.rotation);
      dummy.position.set(p.x + pos.x, p.y + pos.y, p.z + pos.z);
      dummy.scale.set(p.scale * 0.94, p.scale * p.heightScale, p.scale * 0.94);
      dummy.updateMatrix();
      dummy.matrix.toArray(tier3Mats, i * 16);
    }

    return { trunkMats, tier1Mats, tier2Mats, tier3Mats };
  }, [placements]);

  // Populate initial transforms and subtle per-instance color jitter.
  useEffect(() => {
    const trunkMesh = trunkRef.current;
    const t1Mesh = tier1Ref.current;
    const t2Mesh = tier2Ref.current;
    const t3Mesh = tier3Ref.current;
    if (!trunkMesh || !t1Mesh || !t2Mesh || !t3Mesh) return;

    const mat = new THREE.Matrix4();
    const color = new THREE.Color();
    const count = placements.length;

    for (let i = 0; i < count; i++) {
      const p = placements[i];

      mat.fromArray(baseMatrices.trunkMats, i * 16);
      trunkMesh.setMatrixAt(i, mat);
      color.setRGB(p.shade, p.shade * 0.96, p.shade * 0.92);
      trunkMesh.setColorAt(i, color);

      mat.fromArray(baseMatrices.tier1Mats, i * 16);
      t1Mesh.setMatrixAt(i, mat);
      color.setRGB(
        p.shade * (0.94 + p.snowMix * 0.08),
        p.shade * (0.98 + p.snowMix * 0.06),
        p.shade * (0.96 + p.snowMix * 0.1),
      );
      t1Mesh.setColorAt(i, color);

      mat.fromArray(baseMatrices.tier2Mats, i * 16);
      t2Mesh.setMatrixAt(i, mat);
      color.setRGB(
        p.shade * (0.96 + p.snowMix * 0.08),
        p.shade * (1.0 + p.snowMix * 0.05),
        p.shade * (0.98 + p.snowMix * 0.1),
      );
      t2Mesh.setColorAt(i, color);

      mat.fromArray(baseMatrices.tier3Mats, i * 16);
      t3Mesh.setMatrixAt(i, mat);
      color.setRGB(
        p.shade * (0.98 + p.snowMix * 0.08),
        p.shade * (1.0 + p.snowMix * 0.06),
        p.shade * (1.0 + p.snowMix * 0.1),
      );
      t3Mesh.setColorAt(i, color);
    }

    trunkMesh.instanceMatrix.needsUpdate = true;
    t1Mesh.instanceMatrix.needsUpdate = true;
    t2Mesh.instanceMatrix.needsUpdate = true;
    t3Mesh.instanceMatrix.needsUpdate = true;
    if (trunkMesh.instanceColor) trunkMesh.instanceColor.needsUpdate = true;
    if (t1Mesh.instanceColor) t1Mesh.instanceColor.needsUpdate = true;
    if (t2Mesh.instanceColor) t2Mesh.instanceColor.needsUpdate = true;
    if (t3Mesh.instanceColor) t3Mesh.instanceColor.needsUpdate = true;
  }, [placements, baseMatrices]);

  // Apply clearance predicate updates cleanly outside useFrame.
  useEffect(() => {
    const trunkMesh = trunkRef.current;
    const t1Mesh = tier1Ref.current;
    const t2Mesh = tier2Ref.current;
    const t3Mesh = tier3Ref.current;
    if (!trunkMesh || !t1Mesh || !t2Mesh || !t3Mesh) return;

    const mat = new THREE.Matrix4();
    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    const count = placements.length;
    let changed = false;

    for (let i = 0; i < count; i++) {
      const p = placements[i];
      if (predicate(p.x, p.z)) {
        trunkMesh.setMatrixAt(i, zeroMat);
        t1Mesh.setMatrixAt(i, zeroMat);
        t2Mesh.setMatrixAt(i, zeroMat);
        t3Mesh.setMatrixAt(i, zeroMat);
        changed = true;
      } else if (version > 0 || clearancePredicate) {
        mat.fromArray(baseMatrices.trunkMats, i * 16);
        trunkMesh.setMatrixAt(i, mat);
        mat.fromArray(baseMatrices.tier1Mats, i * 16);
        t1Mesh.setMatrixAt(i, mat);
        mat.fromArray(baseMatrices.tier2Mats, i * 16);
        t2Mesh.setMatrixAt(i, mat);
        mat.fromArray(baseMatrices.tier3Mats, i * 16);
        t3Mesh.setMatrixAt(i, mat);
        changed = true;
      }
    }

    if (changed) {
      trunkMesh.instanceMatrix.needsUpdate = true;
      t1Mesh.instanceMatrix.needsUpdate = true;
      t2Mesh.instanceMatrix.needsUpdate = true;
      t3Mesh.instanceMatrix.needsUpdate = true;
    }
  }, [placements, baseMatrices, predicate, version, clearancePredicate]);

  const count = placements.length;

  return (
    <group name="instanced-epiceas">
      <instancedMesh
        ref={trunkRef}
        args={[geometries.trunk, materials.trunk, count]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={tier1Ref}
        args={[geometries.tier1, materials.foliage, count]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={tier2Ref}
        args={[geometries.tier2, materials.foliage, count]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={tier3Ref}
        args={[geometries.tier3, materials.foliage, count]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
    </group>
  );
}
