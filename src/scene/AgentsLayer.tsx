import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getHeight } from '../sim/terrain';
import { useUiStore } from '../store/uiStore';
import type { PisteGrade, Vec3 } from '../types';
import {
  createDameuseResources,
  createPisteurResources,
  createSkierResources,
} from './assets/buildAgents';

const MAX_SKIERS = 160;
const MAX_DAMEUSES = 16;
const MAX_PISTEURS = 24;

const SKIER_CULL_SQ = 380 * 380;
const PISTEUR_CULL_SQ = 380 * 380;
const DAMEUSE_DETAIL_CULL_SQ = 360 * 360;
const DAMEUSE_BODY_CULL_SQ = 950 * 950;

interface PistePath {
  samples: Vec3[];
  cumDist: Float32Array;
  totalLen: number;
  width: number;
  grade: PisteGrade;
}

interface SkierPlan {
  pathIndex: number;
  phaseOffset: number;
  speedMps: number;
  turnFreq: number;
  turnPhase: number;
  turnAmpFrac: number;
  colorHex: string;
}

interface GroomerPlan {
  kind: 'parked' | 'piste';
  x: number;
  z: number;
  yaw: number;
  pathIndex: number;
  phaseOffset: number;
  speedMps: number;
}

interface PisteurPlan {
  kind: 'station' | 'piste';
  x: number;
  z: number;
  yaw: number;
  pathIndex: number;
  phaseOffset: number;
  speedMps: number;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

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

function buildPistePath(
  samples: Vec3[],
  width: number,
  grade: PisteGrade,
): PistePath | null {
  if (samples.length < 2) return null;
  const cumDist = new Float32Array(samples.length);
  let total = 0;
  cumDist[0] = 0;
  for (let i = 1; i < samples.length; i++) {
    const dx = samples[i].x - samples[i - 1].x;
    const dz = samples[i].z - samples[i - 1].z;
    total += Math.hypot(dx, dz);
    cumDist[i] = total;
  }
  if (total < 10) return null;
  return { samples, cumDist, totalLen: total, width, grade };
}

function samplePistePath(
  path: PistePath,
  dist: number,
): { x: number; z: number; tx: number; tz: number } {
  const d = ((dist % path.totalLen) + path.totalLen) % path.totalLen;
  const cum = path.cumDist;
  const pts = path.samples;

  let lo = 0;
  let hi = pts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid - 1;
  }

  const a = pts[lo];
  const b = pts[lo + 1];
  const segLen = Math.max(1e-4, cum[lo + 1] - cum[lo]);
  const t = (d - cum[lo]) / segLen;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz) || 1;

  return {
    x: a.x + dx * t,
    z: a.z + dz * t,
    tx: dx / len,
    tz: dz / len,
  };
}

function pickSkierJacketColor(grade: PisteGrade, rng: () => number): string {
  const r = rng();
  switch (grade) {
    case 'verte':
      return r < 0.72 ? '#22c55e' : '#38bdf8';
    case 'bleue':
      return r < 0.7 ? '#2563eb' : '#22c55e';
    case 'rouge':
      return r < 0.72 ? '#dc2626' : '#2563eb';
    case 'noire':
      return r < 0.55 ? '#1e293b' : r < 0.85 ? '#f59e0b' : '#dc2626';
  }
}

function orientAgentOnSlope(
  dummy: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  tx: number,
  tz: number,
  roll = 0,
): void {
  const probe = 0.75;
  const yBack = getHeight(x - tx * probe, z - tz * probe);
  const yFwd = getHeight(x + tx * probe, z + tz * probe);
  const pitch = Math.atan2(yBack - yFwd, probe * 2);
  const yaw = Math.atan2(tx, tz);

  dummy.position.set(x, y, z);
  dummy.rotation.order = 'YXZ';
  dummy.rotation.set(pitch, yaw, roll);
  dummy.scale.set(1, 1, 1);
  dummy.updateMatrix();
}

export function AgentsLayer() {
  const pistes = useUiStore((s) => s.snapshot.pistes);
  const buildings = useUiStore((s) => s.snapshot.buildings);

  const skierBodyRef = useRef<THREE.InstancedMesh>(null);
  const skierJacketRef = useRef<THREE.InstancedMesh>(null);
  const dameuseBodyRef = useRef<THREE.InstancedMesh>(null);
  const dameuseGlassRef = useRef<THREE.InstancedMesh>(null);
  const dameuseEmissiveRef = useRef<THREE.InstancedMesh>(null);
  const pisteurRef = useRef<THREE.InstancedMesh>(null);

  const skierRes = useMemo(() => createSkierResources(), []);
  const dameuseRes = useMemo(() => createDameuseResources(), []);
  const pisteurRes = useMemo(() => createPisteurResources(), []);

  useEffect(() => {
    return () => {
      skierRes.dispose();
      dameuseRes.dispose();
      pisteurRes.dispose();
    };
  }, [skierRes, dameuseRes, pisteurRes]);

  const { openPaths, skierPlans, skierColors, groomerPlans, pisteurPlans } =
    useMemo(() => {
      const paths: PistePath[] = [];
      for (let i = 0; i < pistes.length; i++) {
        const p = pistes[i];
        if (!p.isOpen) continue;
        const path = buildPistePath(p.samples, p.width, p.grade);
        if (path) paths.push(path);
      }

      const skiers: SkierPlan[] = [];
      const colors: THREE.Color[] = [];
      if (paths.length > 0) {
        const perRun = Math.max(
          8,
          Math.min(12, Math.floor(MAX_SKIERS / paths.length)),
        );
        for (let pi = 0; pi < paths.length && skiers.length < MAX_SKIERS; pi++) {
          const path = paths[pi];
          const rng = mulberry32(
            hashSeed(`skier-${pi}-${Math.round(path.totalLen)}`),
          );
          const baseSpeed =
            path.grade === 'verte'
              ? 8.5
              : path.grade === 'bleue'
                ? 11.5
                : path.grade === 'rouge'
                  ? 14.5
                  : 17.5;

          for (let k = 0; k < perRun && skiers.length < MAX_SKIERS; k++) {
            const colorHex = pickSkierJacketColor(path.grade, rng);
            skiers.push({
              pathIndex: pi,
              phaseOffset: ((k + rng() * 0.6) / perRun) * path.totalLen,
              speedMps: baseSpeed * (0.85 + rng() * 0.32),
              turnFreq: 0.09 + rng() * 0.06,
              turnPhase: rng() * Math.PI * 2,
              turnAmpFrac: 0.2 + rng() * 0.16,
              colorHex,
            });
            colors.push(new THREE.Color(colorHex));
          }
        }
      }

      const groomers: GroomerPlan[] = [];
      const pisteurs: PisteurPlan[] = [];

      for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        const cosR = Math.cos(b.rotationY);
        const sinR = Math.sin(b.rotationY);
        if (b.type === 'depot' && groomers.length < MAX_DAMEUSES) {
          // Park on front-left apron of depot (right bay already holds static service snowcat)
          const lx = -4.6;
          const lz = 12.0;
          const wx = b.position.x + lx * cosR + lz * sinR;
          const wz = b.position.z - lx * sinR + lz * cosR;
          groomers.push({
            kind: 'parked',
            x: wx,
            z: wz,
            yaw: b.rotationY + 0.18,
            pathIndex: 0,
            phaseOffset: 0,
            speedMps: 0,
          });
        } else if (b.type === 'patrol_hut' && pisteurs.length < MAX_PISTEURS) {
          // Station a pisteur just outside the patrol hut porch
          const lx = 2.6;
          const lz = 7.4;
          const wx = b.position.x + lx * cosR + lz * sinR;
          const wz = b.position.z - lx * sinR + lz * cosR;
          pisteurs.push({
            kind: 'station',
            x: wx,
            z: wz,
            yaw: b.rotationY - 0.25,
            pathIndex: 0,
            phaseOffset: 0,
            speedMps: 0,
          });
        }
      }

      // 1-2 active Dameuses grooming open pistes
      const activeGroomerCount = Math.min(2, paths.length);
      for (
        let g = 0;
        g < activeGroomerCount && groomers.length < MAX_DAMEUSES;
        g++
      ) {
        const pathIndex = (g * 2) % paths.length;
        const path = paths[pathIndex];
        groomers.push({
          kind: 'piste',
          x: 0,
          z: 0,
          yaw: 0,
          pathIndex,
          phaseOffset: (g * 0.45 + 0.2) * path.totalLen,
          speedMps: 4.4,
        });
      }

      // 1-2 Pisteurs sweeping open pistes
      const activePisteurCount = Math.min(2, paths.length);
      for (
        let p = 0;
        p < activePisteurCount && pisteurs.length < MAX_PISTEURS;
        p++
      ) {
        const pathIndex = (p + (paths.length > 1 ? 1 : 0)) % paths.length;
        const path = paths[pathIndex];
        pisteurs.push({
          kind: 'piste',
          x: 0,
          z: 0,
          yaw: 0,
          pathIndex,
          phaseOffset: (p * 0.5 + 0.35) * path.totalLen,
          speedMps: 13.0,
        });
      }

      return {
        openPaths: paths,
        skierPlans: skiers,
        skierColors: colors,
        groomerPlans: groomers,
        pisteurPlans: pisteurs,
      };
    }, [pistes, buildings]);

  // Initialize counts to 0 and allocate instanceColor buffer before first frame.
  useEffect(() => {
    const skierBodyMesh = skierBodyRef.current;
    const jacketMesh = skierJacketRef.current;
    const dameuseBodyMesh = dameuseBodyRef.current;
    const dameuseGlassMesh = dameuseGlassRef.current;
    const dameuseEmissiveMesh = dameuseEmissiveRef.current;
    const pisteurMesh = pisteurRef.current;
    if (
      !skierBodyMesh ||
      !jacketMesh ||
      !dameuseBodyMesh ||
      !dameuseGlassMesh ||
      !dameuseEmissiveMesh ||
      !pisteurMesh
    ) {
      return;
    }

    if (skierColors.length > 0) {
      jacketMesh.setColorAt(0, skierColors[0]);
      if (jacketMesh.instanceColor) jacketMesh.instanceColor.needsUpdate = true;
    }

    skierBodyMesh.count = 0;
    jacketMesh.count = 0;
    dameuseBodyMesh.count = 0;
    dameuseGlassMesh.count = 0;
    dameuseEmissiveMesh.count = 0;
    pisteurMesh.count = 0;
  }, [skierColors]);

  const simClockRef = useRef(0);
  const dummyRef = useRef(new THREE.Object3D());

  useFrame(({ camera }, rawDelta) => {
    const skierBodyMesh = skierBodyRef.current;
    const skierJacketMesh = skierJacketRef.current;
    const dameuseBodyMesh = dameuseBodyRef.current;
    const dameuseGlassMesh = dameuseGlassRef.current;
    const dameuseEmissiveMesh = dameuseEmissiveRef.current;
    const pisteurMesh = pisteurRef.current;
    if (
      !skierBodyMesh ||
      !skierJacketMesh ||
      !dameuseBodyMesh ||
      !dameuseGlassMesh ||
      !dameuseEmissiveMesh ||
      !pisteurMesh
    ) {
      return;
    }

    const dt = Math.min(rawDelta, 0.05);
    const speedMult = useUiStore.getState().snapshot.speed;
    if (speedMult > 0) {
      simClockRef.current += dt * speedMult;
    }
    const t = simClockRef.current;
    const dummy = dummyRef.current;
    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;

    // 1. Skiers carving S-turns down open pistes (culled beyond 380m)
    let visibleSkiers = 0;
    for (let i = 0; i < skierPlans.length; i++) {
      const plan = skierPlans[i];
      const path = openPaths[plan.pathIndex];
      const dist = plan.phaseOffset + t * plan.speedMps;
      const sample = samplePistePath(path, dist);

      const rx = -sample.tz;
      const rz = sample.tx;
      const phase = dist * plan.turnFreq + plan.turnPhase;
      const lateralAmp = path.width * plan.turnAmpFrac;
      const latOffset = Math.sin(phase) * lateralAmp;
      const sx = sample.x + rx * latOffset;
      const sz = sample.z + rz * latOffset;

      const dx = sx - camX;
      const dz = sz - camZ;
      if (dx * dx + dz * dz >= SKIER_CULL_SQ) continue;
      const sy = getHeight(sx, sz);
      const dy = sy - camY;
      if (dx * dx + dy * dy + dz * dz >= SKIER_CULL_SQ) continue;

      const latSlope = Math.cos(phase) * lateralAmp * plan.turnFreq;

      // Combine forward travel tangent with lateral S-turn velocity
      const vx = sample.tx + rx * latSlope;
      const vz = sample.tz + rz * latSlope;
      const vLen = Math.hypot(vx, vz) || 1;
      const fx = vx / vLen;
      const fz = vz / vLen;
      const roll = -Math.cos(phase) * 0.22;

      orientAgentOnSlope(dummy, sx, sy, sz, fx, fz, roll);
      skierBodyMesh.setMatrixAt(visibleSkiers, dummy.matrix);
      skierJacketMesh.setMatrixAt(visibleSkiers, dummy.matrix);
      skierJacketMesh.setColorAt(visibleSkiers, skierColors[i]);
      visibleSkiers++;
    }
    skierBodyMesh.count = visibleSkiers;
    skierJacketMesh.count = visibleSkiers;
    skierBodyMesh.instanceMatrix.needsUpdate = true;
    skierJacketMesh.instanceMatrix.needsUpdate = true;
    if (skierJacketMesh.instanceColor) {
      skierJacketMesh.instanceColor.needsUpdate = true;
    }

    // 2. Dameuses (body up to 950m, cab glass & beacon/headlight details within 360m)
    let visibleDameuseBodies = 0;
    let visibleDameuseDetails = 0;
    for (let i = 0; i < groomerPlans.length; i++) {
      const g = groomerPlans[i];
      let gx: number;
      let gz: number;
      let fx: number;
      let fz: number;

      if (g.kind === 'parked') {
        gx = g.x;
        gz = g.z;
        fx = Math.sin(g.yaw);
        fz = Math.cos(g.yaw);
      } else {
        const path = openPaths[g.pathIndex];
        // Climb steadily uphill along piste (reverse direction of skier travel)
        const dist =
          path.totalLen - ((g.phaseOffset + t * g.speedMps) % path.totalLen);
        const sample = samplePistePath(path, dist);
        const rx = -sample.tz;
        const rz = sample.tx;
        const laneOffset = Math.sin(i * 1.7) * Math.min(3.5, path.width * 0.16);
        gx = sample.x + rx * laneOffset;
        gz = sample.z + rz * laneOffset;
        fx = -sample.tx;
        fz = -sample.tz;
      }

      const dx = gx - camX;
      const dz = gz - camZ;
      if (dx * dx + dz * dz >= DAMEUSE_BODY_CULL_SQ) continue;
      const gy = getHeight(gx, gz);
      const dy = gy - camY;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= DAMEUSE_BODY_CULL_SQ) continue;

      orientAgentOnSlope(dummy, gx, gy, gz, fx, fz, 0);
      dameuseBodyMesh.setMatrixAt(visibleDameuseBodies++, dummy.matrix);
      if (d2 < DAMEUSE_DETAIL_CULL_SQ) {
        dameuseGlassMesh.setMatrixAt(visibleDameuseDetails, dummy.matrix);
        dameuseEmissiveMesh.setMatrixAt(visibleDameuseDetails, dummy.matrix);
        visibleDameuseDetails++;
      }
    }
    dameuseBodyMesh.count = visibleDameuseBodies;
    dameuseGlassMesh.count = visibleDameuseDetails;
    dameuseEmissiveMesh.count = visibleDameuseDetails;
    dameuseBodyMesh.instanceMatrix.needsUpdate = true;
    dameuseGlassMesh.instanceMatrix.needsUpdate = true;
    dameuseEmissiveMesh.instanceMatrix.needsUpdate = true;

    // 3. Pisteurs (culled beyond 380m)
    let visiblePisteurs = 0;
    for (let i = 0; i < pisteurPlans.length; i++) {
      const p = pisteurPlans[i];
      let px: number;
      let pz: number;
      let fx: number;
      let fz: number;
      let roll = 0;

      if (p.kind === 'station') {
        const sway = Math.sin(t * 0.7 + i) * 0.18;
        px = p.x;
        pz = p.z;
        fx = Math.sin(p.yaw + sway);
        fz = Math.cos(p.yaw + sway);
      } else {
        const path = openPaths[p.pathIndex];
        const dist = p.phaseOffset + t * p.speedMps;
        const sample = samplePistePath(path, dist);
        const rx = -sample.tz;
        const rz = sample.tx;
        const edgeOffset = Math.sin(dist * 0.05 + i) * (path.width * 0.28);
        px = sample.x + rx * edgeOffset;
        pz = sample.z + rz * edgeOffset;
        fx = sample.tx;
        fz = sample.tz;
        roll = -Math.cos(dist * 0.05 + i) * 0.14;
      }

      const dx = px - camX;
      const dz = pz - camZ;
      if (dx * dx + dz * dz >= PISTEUR_CULL_SQ) continue;
      const py = getHeight(px, pz);
      const dy = py - camY;
      if (dx * dx + dy * dy + dz * dz >= PISTEUR_CULL_SQ) continue;

      orientAgentOnSlope(dummy, px, py, pz, fx, fz, roll);
      pisteurMesh.setMatrixAt(visiblePisteurs++, dummy.matrix);
    }
    pisteurMesh.count = visiblePisteurs;
    pisteurMesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <group name="alpine-agents">
      <instancedMesh
        ref={skierBodyRef}
        args={[skierRes.bodyGeometry, skierRes.bodyMaterial, MAX_SKIERS]}
        castShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={skierJacketRef}
        args={[skierRes.jacketGeometry, skierRes.jacketMaterial, MAX_SKIERS]}
        castShadow
        frustumCulled={false}
      />

      <instancedMesh
        ref={dameuseBodyRef}
        args={[dameuseRes.bodyGeometry, dameuseRes.bodyMaterial, MAX_DAMEUSES]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={dameuseGlassRef}
        args={[dameuseRes.glassGeometry, dameuseRes.glassMaterial, MAX_DAMEUSES]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={dameuseEmissiveRef}
        args={[
          dameuseRes.emissiveGeometry,
          dameuseRes.emissiveMaterial,
          MAX_DAMEUSES,
        ]}
        frustumCulled={false}
      />

      <instancedMesh
        ref={pisteurRef}
        args={[pisteurRes.geometry, pisteurRes.material, MAX_PISTEURS]}
        castShadow
        frustumCulled={false}
      />
    </group>
  );
}
