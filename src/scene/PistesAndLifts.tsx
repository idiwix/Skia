import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import {
  LIFT_CATALOG,
  type LiftTowerNode,
  getLiftLoopLength,
  getLiftTowerNodes,
  sampleLiftCableY,
  sampleLiftLoop,
} from '../data/lifts';
import { GRADE_META } from '../sim/grading';
import { getHeight } from '../sim/terrain';
import { useUiStore } from '../store/uiStore';
import type { Lift, Piste, SelectedEntity, Vec3 } from '../types';
import { createChaletTextureSet, createCorduroyTexture } from './textures';

const MAX_JALONS = 4096;
const MAX_BARRIERS = 512;
const MAX_PYLONS = 512;
const MAX_CHAIRS = 1024;
const MAX_CABINS = 512;

/**
 * Builds a terrain-conforming piste ribbon with 5 cross-section vertices per sample
 * so curved trails hug convex & concave slopes tightly without z-fighting.
 */
export function buildPisteRibbonGeometry(
  samples: Vec3[],
  width: number,
  yBiasCenter = 0.28,
): THREE.BufferGeometry {
  const n = samples.length;
  const cols = 5;
  const uFracs = [-1, -0.78, 0, 0.78, 1];
  const uTex = [0, 0.11, 0.5, 0.89, 1];
  const halfW = width * 0.5;

  const positions = new Float32Array(n * cols * 3);
  const uvs = new Float32Array(n * cols * 2);
  const indices: number[] = [];

  let runDist = 0;

  for (let i = 0; i < n; i++) {
    const p = samples[i];
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(n - 1, i + 1)];
    if (i > 0) {
      runDist += Math.hypot(p.x - prev.x, p.z - prev.z);
    }

    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const tLen = Math.hypot(tx, tz) || 1;
    tx /= tLen;
    tz /= tLen;
    // Right perpendicular vector in XZ plane.
    const rx = -tz;
    const rz = tx;

    const vCoord = runDist / 16;

    for (let c = 0; c < cols; c++) {
      const f = uFracs[c];
      const vx = p.x + rx * (f * halfW);
      const vz = p.z + rz * (f * halfW);
      const edgeTaper = 1 - Math.abs(f) * 0.64;
      const vy = getHeight(vx, vz) + yBiasCenter * edgeTaper;

      const idx = i * cols + c;
      positions[idx * 3] = vx;
      positions[idx * 3 + 1] = vy;
      positions[idx * 3 + 2] = vz;
      uvs[idx * 2] = uTex[c];
      uvs[idx * 2 + 1] = vCoord;
    }

    if (i < n - 1) {
      const rowA = i * cols;
      const rowB = (i + 1) * cols;
      for (let c = 0; c < cols - 1; c++) {
        const a = rowA + c;
        const b = rowA + c + 1;
        const d = rowB + c;
        const e = rowB + c + 1;
        // CCW upward-facing (+Y) winding.
        indices.push(a, d, b);
        indices.push(b, d, e);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Merges multiple indexed/non-indexed BufferGeometries with optional vertex colors. */
function mergeSimpleGeometries(
  parts: { geo: THREE.BufferGeometry; color: string }[],
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const col = new THREE.Color();

  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    col.set(part.color);

    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      colors.push(col.r, col.g, col.b);
    }
    if (g !== part.geo) g.dispose();
    part.geo.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return merged;
}

/** Builds a thin 3D triangular-prism haul cable loop geometry along exact catenary spans. */
function buildLiftCableGeometry(lift: Lift): THREE.BufferGeometry {
  const spec = LIFT_CATALOG[lift.type];
  const nodes = getLiftTowerNodes(lift);
  const dx = lift.topPos.x - lift.basePos.x;
  const dz = lift.topPos.z - lift.basePos.z;
  const horizLen = Math.hypot(dx, dz) || 1;
  const fx = dx / horizLen;
  const fz = dz / horizLen;
  const rx = -fz;
  const rz = fx;
  const halfGauge = spec.trackGaugeM * 0.5;
  const radius = 0.095;

  const positions: number[] = [];
  const indices: number[] = [];
  let vertBase = 0;

  const pushPolylineTube = (pts: THREE.Vector3[]) => {
    const sides = 3;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const oy = Math.sin(a) * radius;
        const ox = Math.cos(a) * radius;
        positions.push(p.x + rx * ox, p.y + oy, p.z + rz * ox);
      }
      if (i > 0) {
        const a0 = vertBase + (i - 1) * sides;
        const b0 = vertBase + i * sides;
        for (let s = 0; s < sides; s++) {
          const s1 = (s + 1) % sides;
          indices.push(a0 + s, b0 + s, a0 + s1);
          indices.push(a0 + s1, b0 + s, b0 + s1);
        }
      }
    }
    vertBase += pts.length * sides;
  };

  const samplesPerSpan = 8;
  const sampleCount = Math.max(12, (nodes.length - 1) * samplesPerSpan);
  const uphillPts: THREE.Vector3[] = [];
  const downhillPts: THREE.Vector3[] = [];

  for (let i = 0; i <= sampleCount; i++) {
    const u = i / sampleCount;
    const cx = lift.basePos.x + dx * u;
    const cz = lift.basePos.z + dz * u;
    const cy = sampleLiftCableY(nodes, horizLen, u);
    uphillPts.push(new THREE.Vector3(cx + rx * halfGauge, cy, cz + rz * halfGauge));
    downhillPts.push(new THREE.Vector3(cx - rx * halfGauge, cy, cz - rz * halfGauge));
  }

  pushPolylineTube(uphillPts);
  pushPolylineTube(downhillPts);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Distinct open chairlift silhouette: grip, hanger arm, seat bench, backrest, safety bar. */
function buildChairGeometry(): THREE.BufferGeometry {
  const grip = new THREE.BoxGeometry(0.32, 0.24, 0.65);
  grip.translate(0, 0, 0);

  const hanger = new THREE.BoxGeometry(0.14, 2.35, 0.14);
  hanger.translate(0, -1.18, -0.45);

  const crossArm = new THREE.BoxGeometry(0.14, 0.14, 0.52);
  crossArm.translate(0, -0.18, -0.22);

  const bench = new THREE.BoxGeometry(2.35, 0.18, 0.68);
  bench.translate(0, -2.35, -0.05);

  const backrest = new THREE.BoxGeometry(2.35, 0.72, 0.16);
  backrest.translate(0, -1.96, -0.36);

  const safetyBar = new THREE.BoxGeometry(2.25, 0.08, 0.08);
  safetyBar.translate(0, -1.85, 0.28);

  const footrest = new THREE.BoxGeometry(2.0, 0.08, 0.18);
  footrest.translate(0, -2.92, 0.24);

  const postL = new THREE.BoxGeometry(0.08, 0.72, 0.08);
  postL.translate(-1.05, -2.4, 0.28);
  const postR = new THREE.BoxGeometry(0.08, 0.72, 0.08);
  postR.translate(1.05, -2.4, 0.28);

  return mergeSimpleGeometries([
    { geo: grip, color: '#334155' },
    { geo: crossArm, color: '#475569' },
    { geo: hanger, color: '#64748b' },
    { geo: bench, color: '#1e3a8a' },
    { geo: backrest, color: '#2563eb' },
    { geo: safetyBar, color: '#e2e8f0' },
    { geo: footrest, color: '#94a3b8' },
    { geo: postL, color: '#cbd5e1' },
    { geo: postR, color: '#cbd5e1' },
  ]);
}

/** Distinct enclosed gondola cabin silhouette: grip, hanger, rounded body, tinted glass band, trim. */
function buildCabinGeometry(): THREE.BufferGeometry {
  const grip = new THREE.BoxGeometry(0.38, 0.28, 0.85);
  grip.translate(0, 0, 0);

  const hanger = new THREE.BoxGeometry(0.18, 1.55, 0.2);
  hanger.translate(0, -0.78, 0);

  const roof = new THREE.CylinderGeometry(1.12, 1.24, 0.36, 8);
  roof.scale(1.0, 1.0, 1.18);
  roof.translate(0, -1.68, 0);

  const glassBand = new THREE.CylinderGeometry(1.16, 1.22, 1.15, 8);
  glassBand.scale(1.0, 1.0, 1.18);
  glassBand.translate(0, -2.42, 0);

  const lowerShell = new THREE.CylinderGeometry(1.22, 1.04, 0.88, 8);
  lowerShell.scale(1.0, 1.0, 1.18);
  lowerShell.translate(0, -3.42, 0);

  const stripe = new THREE.CylinderGeometry(1.24, 1.24, 0.16, 8);
  stripe.scale(1.0, 1.0, 1.19);
  stripe.translate(0, -3.02, 0);

  return mergeSimpleGeometries([
    { geo: grip, color: '#334155' },
    { geo: hanger, color: '#64748b' },
    { geo: roof, color: '#f1f5f9' },
    { geo: glassBand, color: '#1e293b' },
    { geo: stripe, color: '#f8fafc' },
    { geo: lowerShell, color: '#dc2626' },
  ]);
}

function buildBarrierGeometry(): THREE.BufferGeometry {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ea580c';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#ffffff';
  for (let x = -64; x < 192; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 12, 0);
    ctx.lineTo(x - 12, 64);
    ctx.lineTo(x - 24, 64);
    ctx.closePath();
    ctx.fill();
  }
  const geo = new THREE.BoxGeometry(3.8, 0.9, 0.18);
  geo.translate(0, 0.85, 0);
  // Store texture factory separately; here geometry is plain box.
  return geo;
}

function createBarrierTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f97316';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#f8fafc';
  for (let x = -64; x < 192; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 12, 0);
    ctx.lineTo(x - 10, 64);
    ctx.lineTo(x - 22, 64);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function isEntityMatch(
  a: SelectedEntity | null,
  kind: SelectedEntity['kind'],
  id: string,
): boolean {
  return !!a && a.kind === kind && a.id === id;
}

interface PisteMeshProps {
  piste: Piste;
  corduroyTex: THREE.CanvasTexture;
  isSelected: boolean;
  isEraseHover: boolean;
}

function PisteRibbonMesh({
  piste,
  corduroyTex,
  isSelected,
  isEraseHover,
}: PisteMeshProps) {
  const geometry = useMemo(
    () => buildPisteRibbonGeometry(piste.samples, piste.width, 0.28),
    [piste.samples, piste.width],
  );

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  const gradeColor = GRADE_META[piste.grade].color;
  const tintColor = isEraseHover
    ? '#fca5a5'
    : isSelected
      ? '#bae6fd'
      : piste.isOpen
        ? '#f8fbff'
        : '#dbeafe';

  return (
    <group>
      <mesh
        geometry={geometry}
        receiveShadow
        renderOrder={2}
        userData={{ entityKind: 'piste', entityId: piste.id }}
      >
        <meshStandardMaterial
          map={corduroyTex}
          color={tintColor}
          transparent
          opacity={piste.isOpen ? 0.94 : 0.7}
          roughness={0.62}
          metalness={0.02}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>
      {(isSelected || isEraseHover) && (
        <mesh geometry={geometry} renderOrder={3}>
          <meshBasicMaterial
            color={isEraseHover ? '#ef4444' : gradeColor}
            transparent
            opacity={0.34}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-3}
            polygonOffsetUnits={-3}
          />
        </mesh>
      )}
    </group>
  );
}

interface LiftAssemblyProps {
  lift: Lift;
  isSelected: boolean;
  isEraseHover: boolean;
  stoneMap: THREE.CanvasTexture;
  timberMap: THREE.CanvasTexture;
  slateMap: THREE.CanvasTexture;
}

function LiftStationAndCable({
  lift,
  isSelected,
  isEraseHover,
  stoneMap,
  timberMap,
  slateMap,
}: LiftAssemblyProps) {
  const spec = LIFT_CATALOG[lift.type];
  const isCabin = spec.carrierKind === 'cabin';

  const cableGeo = useMemo(() => buildLiftCableGeometry(lift), [lift]);

  useEffect(() => {
    return () => cableGeo.dispose();
  }, [cableGeo]);

  const yaw = Math.atan2(
    lift.topPos.x - lift.basePos.x,
    lift.topPos.z - lift.basePos.z,
  );
  const accent = isEraseHover
    ? '#ef4444'
    : isSelected
      ? '#38bdf8'
      : spec.accentColor;

  const renderStation = (pos: Vec3, isTop: boolean) => {
    const w = spec.stationWidthM;
    const l = spec.stationLengthM;
    const foundationH = 7.5;
    const deckY = 0.2;
    const canopyY = spec.cableHeightM + (isCabin ? 2.4 : 1.15);
    const roofColor = isEraseHover ? '#991b1b' : '#334155';

    return (
      <group
        position={[pos.x, pos.y, pos.z]}
        rotation={[0, yaw + (isTop ? Math.PI : 0), 0]}
        userData={{ entityKind: 'lift', entityId: lift.id }}
      >
        {/* Sunk concrete foundation skirt so stations never float on steep ridges */}
        <mesh position={[0, deckY - foundationH * 0.5, 0]} castShadow receiveShadow>
          <boxGeometry args={[w + 1.2, foundationH, l + 1.2]} />
          <meshStandardMaterial map={stoneMap} roughness={0.92} color="#cbd5e1" />
        </mesh>

        {/* Boarding platform */}
        <mesh position={[0, deckY + 0.15, 0]} receiveShadow>
          <boxGeometry args={[w + 0.6, 0.3, l + 0.6]} />
          <meshStandardMaterial color="#475569" roughness={0.82} />
        </mesh>

        {/* Timber operator hut / portal cabin */}
        {!isTop && (
          <group position={[-w * 0.36 - 1.2, deckY + 1.75, -l * 0.12]}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[3.1, 3.2, 4.4]} />
              <meshStandardMaterial map={timberMap} roughness={0.85} />
            </mesh>
            <mesh position={[0, 1.85, 0]} castShadow>
              <boxGeometry args={[3.6, 0.5, 5.0]} />
              <meshStandardMaterial map={slateMap} roughness={0.82} color={roofColor} />
            </mesh>
            <mesh position={[1.56, 0.3, 0]}>
              <planeGeometry args={[2.6, 1.4]} />
              <meshStandardMaterial
                color="#fef3c7"
                emissive="#fbbf24"
                emissiveIntensity={0.8}
                roughness={0.3}
              />
            </mesh>
          </group>
        )}

        {/* Two steel support columns holding the bullwheel drive head */}
        <mesh position={[0, canopyY * 0.5, -l * 0.25]} castShadow>
          <boxGeometry args={[1.15, canopyY, 1.15]} />
          <meshStandardMaterial color="#475569" roughness={0.55} metalness={0.55} />
        </mesh>
        <mesh position={[0, canopyY * 0.5, l * 0.22]} castShadow>
          <boxGeometry args={[0.85, canopyY, 0.85]} />
          <meshStandardMaterial color="#475569" roughness={0.55} metalness={0.55} />
        </mesh>

        {/* Drive bullwheel disc */}
        <mesh position={[0, spec.cableHeightM + 0.1, 0]}>
          <cylinderGeometry args={[spec.trackGaugeM * 0.52, spec.trackGaugeM * 0.52, 0.45, 20]} />
          <meshStandardMaterial color="#1e293b" metalness={0.7} roughness={0.4} />
        </mesh>

        {/* Station roof: enclosed rounded terminal for gondolas, sleek canopy for chairlifts */}
        <mesh position={[0, canopyY, 0]} castShadow receiveShadow>
          <boxGeometry args={[w + (isCabin ? 0.6 : -0.6), isCabin ? 2.4 : 0.9, l + (isCabin ? 0.8 : -0.8)]} />
          <meshStandardMaterial
            color={accent}
            roughness={0.42}
            metalness={0.22}
          />
        </mesh>
        {/* Snow-capped upper terminal trim */}
        <mesh position={[0, canopyY + (isCabin ? 1.38 : 0.6), 0]} receiveShadow>
          <boxGeometry args={[w + (isCabin ? 0.9 : -0.3), 0.35, l + (isCabin ? 1.1 : -0.5)]} />
          <meshStandardMaterial color="#eef6ff" roughness={0.68} />
        </mesh>

        {/* Gondola side glass skirt */}
        {isCabin && (
          <mesh position={[0, spec.cableHeightM - 0.6, -l * 0.08]}>
            <boxGeometry args={[w - 0.2, 4.2, l * 0.68]} />
            <meshStandardMaterial
              color="#0f172a"
              transparent
              opacity={0.48}
              roughness={0.2}
              metalness={0.5}
            />
          </mesh>
        )}

        {/* Selection / Erase highlight ring */}
        {(isSelected || isEraseHover) && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.7, 0]}>
            <ringGeometry args={[Math.max(w, l) * 0.58, Math.max(w, l) * 0.68, 32]} />
            <meshBasicMaterial
              color={isEraseHover ? '#ef4444' : '#38bdf8'}
              side={THREE.DoubleSide}
              transparent
              opacity={0.9}
            />
          </mesh>
        )}
      </group>
    );
  };

  return (
    <group>
      {renderStation(lift.basePos, false)}
      {renderStation(lift.topPos, true)}
      <mesh
        geometry={cableGeo}
        userData={{ entityKind: 'lift', entityId: lift.id }}
      >
        <meshStandardMaterial
          color={isEraseHover ? '#ef4444' : isSelected ? '#38bdf8' : '#1e293b'}
          roughness={0.5}
          metalness={0.6}
        />
      </mesh>
    </group>
  );
}

export function PistesAndLifts() {
  const pistes = useUiStore((s) => s.snapshot.pistes);
  const lifts = useUiStore((s) => s.snapshot.lifts);
  const selectedEntity = useUiStore((s) => s.selectedEntity);
  const hoveredEraseEntity = useUiStore((s) => s.hoveredEraseEntity);

  const corduroyTex = useMemo(() => createCorduroyTexture(), []);
  const chaletTextures = useMemo(() => createChaletTextureSet(), []);
  const barrierTex = useMemo(() => createBarrierTexture(), []);

  const jalonShaftRef = useRef<THREE.InstancedMesh>(null);
  const jalonCapRef = useRef<THREE.InstancedMesh>(null);
  const barrierRef = useRef<THREE.InstancedMesh>(null);
  const pylonFootingRef = useRef<THREE.InstancedMesh>(null);
  const pylonMastRef = useRef<THREE.InstancedMesh>(null);
  const pylonArmRef = useRef<THREE.InstancedMesh>(null);
  const chairRef = useRef<THREE.InstancedMesh>(null);
  const cabinRef = useRef<THREE.InstancedMesh>(null);

  const chairGeo = useMemo(() => buildChairGeometry(), []);
  const cabinGeo = useMemo(() => buildCabinGeometry(), []);
  const barrierGeo = useMemo(() => buildBarrierGeometry(), []);

  useEffect(() => {
    return () => {
      chairGeo.dispose();
      cabinGeo.dispose();
      barrierGeo.dispose();
      barrierTex.dispose();
    };
  }, [chairGeo, cabinGeo, barrierGeo, barrierTex]);

  // Precompute tower nodes and loop lengths per lift outside useFrame.
  const liftRuntimeMeta = useMemo(() => {
    return lifts.map((lift) => {
      const spec = LIFT_CATALOG[lift.type];
      const nodes: LiftTowerNode[] = getLiftTowerNodes(lift);
      const loopLength = getLiftLoopLength(lift);
      const scaleFactor =
        lift.type === 'chair_detach'
          ? 1.18
          : lift.type === 'gondola_express'
            ? 1.15
            : 1.0;
      return { lift, spec, nodes, loopLength, scaleFactor };
    });
  }, [lifts]);

  // Mutable animation phases strictly outside React state.
  const liftPhasesRef = useRef<Map<string, number>>(new Map());
  const dummyRef = useRef(new THREE.Object3D());

  // Update jalon poles and closed-run barriers only when pistes change.
  useEffect(() => {
    const shaftMesh = jalonShaftRef.current;
    const capMesh = jalonCapRef.current;
    const barrierMesh = barrierRef.current;
    if (!shaftMesh || !capMesh || !barrierMesh) return;

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let jalonCount = 0;
    let barrierCount = 0;

    for (let pi = 0; pi < pistes.length; pi++) {
      const piste = pistes[pi];
      const samples = piste.samples;
      if (samples.length < 2) continue;

      const gradeCol = GRADE_META[piste.grade].color;
      col.set(gradeCol);
      const halfOffset = piste.width * 0.48;
      let accDist = 0;
      let nextJalonDist = 14;

      for (let i = 1; i < samples.length && jalonCount < MAX_JALONS - 2; i++) {
        const prev = samples[i - 1];
        const curr = samples[i];
        const seg = Math.hypot(curr.x - prev.x, curr.z - prev.z);
        accDist += seg;

        if (accDist >= nextJalonDist || i === samples.length - 1) {
          nextJalonDist = accDist + 32;
          let tx = curr.x - prev.x;
          let tz = curr.z - prev.z;
          const len = Math.hypot(tx, tz) || 1;
          tx /= len;
          tz /= len;
          const rx = -tz;
          const rz = tx;

          for (const side of [-1, 1]) {
            if (jalonCount >= MAX_JALONS) break;
            const jx = curr.x + rx * (side * halfOffset);
            const jz = curr.z + rz * (side * halfOffset);
            const jy = getHeight(jx, jz);

            dummy.position.set(jx, jy + 1.05, jz);
            dummy.rotation.set(0, 0, side * 0.04);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            shaftMesh.setMatrixAt(jalonCount, dummy.matrix);

            dummy.position.set(jx, jy + 2.22, jz);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            capMesh.setMatrixAt(jalonCount, dummy.matrix);
            capMesh.setColorAt(jalonCount, col);
            jalonCount++;
          }
        }
      }

      // Place orange ski-patrol barriers across top entry and bottom merge when closed.
      if (!piste.isOpen) {
        const gateIndices = [0, samples.length - 1];
        for (const gi of gateIndices) {
          const p = samples[gi];
          const pNext = samples[Math.min(samples.length - 1, gi === 0 ? 1 : gi)];
          const pPrev = samples[Math.max(0, gi === 0 ? 0 : gi - 1)];
          const tx = pNext.x - pPrev.x;
          const tz = pNext.z - pPrev.z;
          const len = Math.hypot(tx, tz) || 1;
          const rx = -tz / len;
          const rz = tx / len;
          const yaw = Math.atan2(tx / len, tz / len);
          const countAcross = Math.max(2, Math.round(piste.width / 4.8));

          for (let b = 0; b < countAcross && barrierCount < MAX_BARRIERS; b++) {
            const frac = countAcross === 1 ? 0 : b / (countAcross - 1) - 0.5;
            const bx = p.x + rx * (frac * (piste.width - 3.6));
            const bz = p.z + rz * (frac * (piste.width - 3.6));
            const by = getHeight(bx, bz);
            dummy.position.set(bx, by, bz);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            barrierMesh.setMatrixAt(barrierCount, dummy.matrix);
            barrierCount++;
          }
        }
      }
    }

    shaftMesh.count = jalonCount;
    capMesh.count = jalonCount;
    barrierMesh.count = barrierCount;
    shaftMesh.instanceMatrix.needsUpdate = true;
    capMesh.instanceMatrix.needsUpdate = true;
    if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;
    barrierMesh.instanceMatrix.needsUpdate = true;
  }, [pistes]);

  // Update intermediate steel lift pylons only when lifts change.
  useEffect(() => {
    const footingMesh = pylonFootingRef.current;
    const mastMesh = pylonMastRef.current;
    const armMesh = pylonArmRef.current;
    if (!footingMesh || !mastMesh || !armMesh) return;

    const dummy = new THREE.Object3D();
    let count = 0;

    for (let li = 0; li < lifts.length; li++) {
      const lift = lifts[li];
      const spec = LIFT_CATALOG[lift.type];
      const yaw = Math.atan2(
        lift.topPos.x - lift.basePos.x,
        lift.topPos.z - lift.basePos.z,
      );

      for (let pi = 0; pi < lift.pylons.length && count < MAX_PYLONS; pi++) {
        const p = lift.pylons[pi];

        // Concrete footing sunk into sloped terrain
        dummy.position.set(p.x, p.y - 1.2, p.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        footingMesh.setMatrixAt(count, dummy.matrix);

        // Tapered steel mast
        dummy.position.set(p.x, p.y + p.height * 0.5, p.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, p.height, 1);
        dummy.updateMatrix();
        mastMesh.setMatrixAt(count, dummy.matrix);

        // Sheave cross-arm perpendicular to haul cable
        dummy.position.set(p.x, p.y + p.height + 0.15, p.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(spec.trackGaugeM + 1.4, 1, 1);
        dummy.updateMatrix();
        armMesh.setMatrixAt(count, dummy.matrix);

        count++;
      }
    }

    footingMesh.count = count;
    mastMesh.count = count;
    armMesh.count = count;
    footingMesh.instanceMatrix.needsUpdate = true;
    mastMesh.instanceMatrix.needsUpdate = true;
    armMesh.instanceMatrix.needsUpdate = true;
  }, [lifts]);

  // Animate open chairs and enclosed gondola cabins strictly inside useFrame (zero setState).
  useFrame((_, rawDelta) => {
    const chairMesh = chairRef.current;
    const cabinMesh = cabinRef.current;
    if (!chairMesh || !cabinMesh) return;

    const dt = Math.min(rawDelta, 0.05);
    const speedMult = useUiStore.getState().snapshot.speed;
    const phases = liftPhasesRef.current;
    const dummy = dummyRef.current;

    let chairCount = 0;
    let cabinCount = 0;

    for (let li = 0; li < liftRuntimeMeta.length; li++) {
      const meta = liftRuntimeMeta[li];
      const { lift, spec, nodes, loopLength, scaleFactor } = meta;

      let phase = phases.get(lift.id) ?? 0;
      if (lift.isOpen && speedMult > 0) {
        phase = (phase + lift.speedMps * dt * speedMult) % loopLength;
        phases.set(lift.id, phase);
      }

      const spacing = loopLength / lift.carrierCount;
      const isCabin = spec.carrierKind === 'cabin';

      for (let ci = 0; ci < lift.carrierCount; ci++) {
        const sample = sampleLiftLoop(lift, phase + ci * spacing, nodes);
        dummy.position.set(sample.x, sample.y, sample.z);
        dummy.rotation.set(0, sample.yaw, 0);
        dummy.scale.setScalar(scaleFactor);
        dummy.updateMatrix();

        if (isCabin) {
          if (cabinCount < MAX_CABINS) {
            cabinMesh.setMatrixAt(cabinCount++, dummy.matrix);
          }
        } else if (chairCount < MAX_CHAIRS) {
          chairMesh.setMatrixAt(chairCount++, dummy.matrix);
        }
      }
    }

    chairMesh.count = chairCount;
    cabinMesh.count = cabinCount;
    chairMesh.instanceMatrix.needsUpdate = true;
    cabinMesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <group name="pistes-and-lifts">
      {/* Terrain-conforming groomed piste ribbons */}
      {pistes.map((piste) => (
        <PisteRibbonMesh
          key={piste.id}
          piste={piste}
          corduroyTex={corduroyTex}
          isSelected={isEntityMatch(selectedEntity, 'piste', piste.id)}
          isEraseHover={isEntityMatch(hoveredEraseEntity, 'piste', piste.id)}
        />
      ))}

      {/* Unified lift stations & catenary haul cables */}
      {lifts.map((lift) => (
        <LiftStationAndCable
          key={lift.id}
          lift={lift}
          isSelected={isEntityMatch(selectedEntity, 'lift', lift.id)}
          isEraseHover={isEntityMatch(hoveredEraseEntity, 'lift', lift.id)}
          stoneMap={chaletTextures.stoneMap}
          timberMap={chaletTextures.timberMap}
          slateMap={chaletTextures.slateMap}
        />
      ))}

      {/* Edge jalon poles (instanced) */}
      <instancedMesh
        ref={jalonShaftRef}
        args={[undefined, undefined, MAX_JALONS]}
        castShadow
        frustumCulled={false}
      >
        <cylinderGeometry args={[0.09, 0.11, 2.2, 6]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.65} />
      </instancedMesh>
      <instancedMesh
        ref={jalonCapRef}
        args={[undefined, undefined, MAX_JALONS]}
        frustumCulled={false}
      >
        <cylinderGeometry args={[0.16, 0.16, 0.42, 8]} />
        <meshStandardMaterial roughness={0.45} metalness={0.05} />
      </instancedMesh>

      {/* Closed-run orange ski patrol barriers (instanced) */}
      <instancedMesh
        ref={barrierRef}
        args={[barrierGeo, undefined, MAX_BARRIERS]}
        castShadow
        frustumCulled={false}
      >
        <meshStandardMaterial map={barrierTex} roughness={0.55} />
      </instancedMesh>

      {/* Lift intermediate steel pylons (instanced) */}
      <instancedMesh
        ref={pylonFootingRef}
        args={[undefined, undefined, MAX_PYLONS]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[2.3, 4.2, 2.3]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.9} />
      </instancedMesh>
      <instancedMesh
        ref={pylonMastRef}
        args={[undefined, undefined, MAX_PYLONS]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <cylinderGeometry args={[0.32, 0.56, 1, 8]} />
        <meshStandardMaterial color="#64748b" roughness={0.48} metalness={0.6} />
      </instancedMesh>
      <instancedMesh
        ref={pylonArmRef}
        args={[undefined, undefined, MAX_PYLONS]}
        castShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 0.46, 0.65]} />
        <meshStandardMaterial color="#475569" roughness={0.48} metalness={0.65} />
      </instancedMesh>

      {/* Animated carriers: open chairs & enclosed gondola cabins */}
      <instancedMesh
        ref={chairRef}
        args={[chairGeo, undefined, MAX_CHAIRS]}
        castShadow
        frustumCulled={false}
      >
        <meshStandardMaterial vertexColors roughness={0.42} metalness={0.28} />
      </instancedMesh>
      <instancedMesh
        ref={cabinRef}
        args={[cabinGeo, undefined, MAX_CABINS]}
        castShadow
        frustumCulled={false}
      >
        <meshStandardMaterial vertexColors roughness={0.34} metalness={0.35} />
      </instancedMesh>
    </group>
  );
}
