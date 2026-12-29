import { useFrame, useThree } from '@react-three/fiber';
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
import { getHeight, getNormal, getSlopePct } from '../sim/terrain';
import { useUiStore } from '../store/uiStore';
import type { Lift, Piste, SelectedEntity, Vec3 } from '../types';
import {
  type CorduroySnowTextureSet,
  clampAnisotropy,
  createCorduroySnowTextures,
} from './textures/snowTextures';
import {
  type StationDimensions,
  createLiftCarrierResources,
  createLiftPylonResources,
  createLiftStationResources,
} from './assets/buildLiftAssets';

const MAX_JALONS = 4096;
const MAX_NETS = 1024;
const MAX_BARRIERS = 512;
const MAX_PYLONS = 512;
const MAX_CHAIRS = 1024;
const MAX_CABINS = 512;

const JALON_CULL_SQ = 2400 * 2400;
const NET_CULL_SQ = 2400 * 2400;
const BARRIER_CULL_SQ = 400 * 400;
const SHEAVE_CULL_SQ = 360 * 360;
const DETAIL_CULL_SQ = 380 * 380;
const CAM_MOVE_SQ = 15 * 15;

/**
 * Builds a terrain-conforming piste ribbon with 7 cross-section vertices per sample:
 * - U in [0, 1] spans across piste width
 * - V increments by 3D arc length downhill so corduroy stripes flow strictly down-slope
 * - Lifted along terrain normal (+0.08 to +0.12 m for real pistes) with vertex-colored edge berms
 */
export function buildPisteRibbonGeometry(
  samples: Vec3[],
  width: number,
  normalLift = 0.11,
): THREE.BufferGeometry {
  const n = samples.length;
  const cols = 7;
  const uFracs = [-1, -0.84, -0.45, 0, 0.45, 0.84, 1];
  const uTex = [0, 0.08, 0.275, 0.5, 0.725, 0.92, 1];
  const halfW = width * 0.5;

  const positions = new Float32Array(n * cols * 3);
  const uvs = new Float32Array(n * cols * 2);
  const colors = new Float32Array(n * cols * 3);
  const indices: number[] = [];

  let runDist = 0;

  for (let i = 0; i < n; i++) {
    const p = samples[i];
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(n - 1, i + 1)];
    if (i > 0) {
      runDist += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
    }

    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const tLen = Math.hypot(tx, tz) || 1;
    tx /= tLen;
    tz /= tLen;
    // Right perpendicular vector in XZ plane.
    const rx = -tz;
    const rz = tx;

    const vCoord = runDist / 14;

    for (let c = 0; c < cols; c++) {
      const f = uFracs[c];
      const absF = Math.abs(f);
      const vx = p.x + rx * (f * halfW);
      const vz = p.z + rz * (f * halfW);
      const h = getHeight(vx, vz);
      const nrm = getNormal(vx, vz);

      let lift: number;
      if (normalLift <= 0.15) {
        if (absF <= 0.45) lift = 0.12;
        else if (absF < 0.99) lift = 0.105;
        else lift = 0.08;
      } else {
        lift = normalLift * (1 - absF * 0.28);
      }

      const idx = i * cols + c;
      positions[idx * 3] = vx + nrm.x * lift;
      positions[idx * 3 + 1] = h + nrm.y * lift;
      positions[idx * 3 + 2] = vz + nrm.z * lift;
      uvs[idx * 2] = uTex[c];
      uvs[idx * 2 + 1] = vCoord;

      // Subtle shaded snow-berm darkening along left/right edges (U ≈ 0 and U ≈ 1).
      if (absF >= 0.99) {
        colors[idx * 3] = 0.74;
        colors[idx * 3 + 1] = 0.8;
        colors[idx * 3 + 2] = 0.88;
      } else if (absF >= 0.8) {
        colors[idx * 3] = 0.86;
        colors[idx * 3 + 1] = 0.9;
        colors[idx * 3 + 2] = 0.95;
      } else {
        colors[idx * 3] = 1.0;
        colors[idx * 3 + 1] = 1.0;
        colors[idx * 3 + 2] = 1.0;
      }
    }

    if (i < n - 1) {
      const rowA = i * cols;
      const rowB = (i + 1) * cols;
      for (let c = 0; c < cols - 1; c++) {
        const a = rowA + c;
        const b = rowA + c + 1;
        const d = rowB + c;
        const e = rowB + c + 1;
        // CCW upward-facing (+Y) winding: (b - a) x (d - a) = r x t = +Y.
        indices.push(a, b, d);
        indices.push(b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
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

function buildSafetyNetGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(5.6, 1.55, 0.22);
  geo.translate(0, 0.8, 0);
  return geo;
}

function createSafetyNetTexture(maxAnisotropy?: number): THREE.CanvasTexture {
  const w = 128;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Solid bright safety-orange top and bottom bands for crisp overhead readability.
  ctx.fillStyle = '#ff5a14';
  ctx.fillRect(0, 0, w, 12);
  ctx.fillRect(0, h - 10, w, 10);

  // Orange diamond/mesh lattice across the middle with transparent cutouts.
  ctx.strokeStyle = '#ff5a14';
  ctx.lineWidth = 3;
  for (let x = -h; x < w + h; x += 14) {
    ctx.beginPath();
    ctx.moveTo(x, 10);
    ctx.lineTo(x + h - 20, h - 10);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x + h - 20, 10);
    ctx.lineTo(x, h - 10);
    ctx.stroke();
  }

  // Dark vertical support stakes at edges and center.
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 6, h);
  ctx.fillRect(Math.floor(w * 0.5) - 3, 0, 6, h);
  ctx.fillRect(w - 6, 0, 6, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = clampAnisotropy(maxAnisotropy);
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
  corduroyTex: CorduroySnowTextureSet;
  resortSnowConditionPct: number;
  isSelected: boolean;
  isEraseHover: boolean;
}

function PisteRibbonMesh({
  piste,
  corduroyTex,
  resortSnowConditionPct,
  isSelected,
  isEraseHover,
}: PisteMeshProps) {
  const geometry = useMemo(
    () => buildPisteRibbonGeometry(piste.samples, piste.width, 0.11),
    [piste.samples, piste.width],
  );

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  const pisteQuality =
    (piste as Piste & { condition?: number }).condition ??
    piste.avgSnowQuality ??
    100;
  const resortFactor = THREE.MathUtils.lerp(
    0.75,
    1.0,
    THREE.MathUtils.clamp(resortSnowConditionPct / 100, 0, 1),
  );
  const condition = THREE.MathUtils.clamp(
    (pisteQuality / 100) * resortFactor,
    0,
    1,
  );

  const gradeColor = GRADE_META[piste.grade].color;
  const tintColor = useMemo(() => {
    if (isEraseHover) return '#fca5a5';
    if (isSelected) return '#bae6fd';
    if (!piste.isOpen) return '#dbeafe';
    const col = new THREE.Color('#eef3f7').lerp(
      new THREE.Color('#ffffff'),
      condition,
    );
    return `#${col.getHexString()}`;
  }, [isEraseHover, isSelected, piste.isOpen, condition]);

  return (
    <group>
      <mesh
        geometry={geometry}
        receiveShadow
        renderOrder={2}
        userData={{ entityKind: 'piste', entityId: piste.id }}
      >
        <meshStandardMaterial
          map={corduroyTex.map}
          bumpMap={
            condition < 0.65 ? corduroyTex.wornBumpMap : corduroyTex.bumpMap
          }
          bumpScale={THREE.MathUtils.lerp(1.25, 1.05, condition)}
          roughnessMap={corduroyTex.roughnessMap}
          roughness={THREE.MathUtils.lerp(1.14, 1.0, condition)}
          color={tintColor}
          vertexColors
          transparent
          opacity={piste.isOpen ? 0.98 : 0.74}
          metalness={0.02}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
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
}

function LiftStationAndCable({
  lift,
  isSelected,
  isEraseHover,
}: LiftAssemblyProps) {
  const spec = LIFT_CATALOG[lift.type];

  const baseGlassRef = useRef<THREE.Mesh>(null);
  const baseEmissiveRef = useRef<THREE.Mesh>(null);
  const topGlassRef = useRef<THREE.Mesh>(null);
  const topEmissiveRef = useRef<THREE.Mesh>(null);
  const lastCamRef = useRef(new THREE.Vector3(Infinity, Infinity, Infinity));

  const cableGeo = useMemo(() => buildLiftCableGeometry(lift), [lift]);

  useEffect(() => {
    return () => cableGeo.dispose();
  }, [cableGeo]);

  useEffect(() => {
    lastCamRef.current.set(Infinity, Infinity, Infinity);
  }, [lift.basePos, lift.topPos]);

  const dims = useMemo<StationDimensions>(
    () => ({
      width: spec.stationWidthM,
      length: spec.stationLengthM,
      cableHeight: spec.cableHeightM,
      trackGauge: spec.trackGaugeM,
      accentColor: spec.accentColor,
    }),
    [spec],
  );

  const baseStationRes = useMemo(
    () => createLiftStationResources(lift.type, dims, false),
    [lift.type, dims],
  );
  const topStationRes = useMemo(
    () => createLiftStationResources(lift.type, dims, true),
    [lift.type, dims],
  );

  useEffect(() => {
    return () => {
      baseStationRes.dispose();
      topStationRes.dispose();
    };
  }, [baseStationRes, topStationRes]);

  useFrame(({ camera }) => {
    if (camera.position.distanceToSquared(lastCamRef.current) <= CAM_MOVE_SQ) {
      return;
    }
    lastCamRef.current.copy(camera.position);

    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;

    const bdx = lift.basePos.x - camX;
    const bdy = lift.basePos.y - camY;
    const bdz = lift.basePos.z - camZ;
    const baseVis = bdx * bdx + bdy * bdy + bdz * bdz < DETAIL_CULL_SQ;
    if (baseGlassRef.current) baseGlassRef.current.visible = baseVis;
    if (baseEmissiveRef.current) baseEmissiveRef.current.visible = baseVis;

    const tdx = lift.topPos.x - camX;
    const tdy = lift.topPos.y - camY;
    const tdz = lift.topPos.z - camZ;
    const topVis = tdx * tdx + tdy * tdy + tdz * tdz < DETAIL_CULL_SQ;
    if (topGlassRef.current) topGlassRef.current.visible = topVis;
    if (topEmissiveRef.current) topEmissiveRef.current.visible = topVis;
  });

  const yaw = Math.atan2(
    lift.topPos.x - lift.basePos.x,
    lift.topPos.z - lift.basePos.z,
  );

  const renderStation = (pos: Vec3, isTop: boolean) => {
    const res = isTop ? topStationRes : baseStationRes;
    const w = spec.stationWidthM;
    const l = spec.stationLengthM;
    const hasGlass = res.glassGeometry.attributes.position.count > 0;
    const hasEmissive = res.emissiveGeometry.attributes.position.count > 0;

    return (
      <group
        position={[pos.x, pos.y, pos.z]}
        rotation={[0, yaw + (isTop ? Math.PI : 0), 0]}
        userData={{ entityKind: 'lift', entityId: lift.id }}
      >
        <mesh
          geometry={res.structureGeometry}
          material={res.structureMaterial}
          castShadow
          receiveShadow
        />
        {hasGlass && (
          <mesh
            ref={isTop ? topGlassRef : baseGlassRef}
            geometry={res.glassGeometry}
            material={res.glassMaterial}
          />
        )}
        {hasEmissive && (
          <mesh
            ref={isTop ? topEmissiveRef : baseEmissiveRef}
            geometry={res.emissiveGeometry}
            material={res.emissiveMaterial}
          />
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

interface JalonRecord {
  x: number;
  y: number;
  z: number;
  shaftMatrix: Float32Array;
  capMatrix: Float32Array;
  r: number;
  g: number;
  b: number;
}

interface BarrierRecord {
  x: number;
  y: number;
  z: number;
  matrix: Float32Array;
}

interface SheaveRecord {
  x: number;
  y: number;
  z: number;
  matrix: Float32Array;
}

export function PistesAndLifts() {
  const gl = useThree((s) => s.gl);
  const pistes = useUiStore((s) => s.snapshot.pistes);
  const lifts = useUiStore((s) => s.snapshot.lifts);
  const snowConditionPct = useUiStore((s) => s.snapshot.snowConditionPct);
  const selectedEntity = useUiStore((s) => s.selectedEntity);
  const hoveredEraseEntity = useUiStore((s) => s.hoveredEraseEntity);

  const corduroyTex = useMemo(
    () =>
      createCorduroySnowTextures({
        maxAnisotropy: gl.capabilities.getMaxAnisotropy(),
      }),
    [gl],
  );
  const barrierTex = useMemo(() => createBarrierTexture(), []);
  const safetyNetTex = useMemo(
    () => createSafetyNetTexture(gl.capabilities.getMaxAnisotropy()),
    [gl],
  );

  const jalonShaftRef = useRef<THREE.InstancedMesh>(null);
  const jalonCapRef = useRef<THREE.InstancedMesh>(null);
  const netRef = useRef<THREE.InstancedMesh>(null);
  const barrierRef = useRef<THREE.InstancedMesh>(null);

  const pylonFootingRef = useRef<THREE.InstancedMesh>(null);
  const pylonMastRef = useRef<THREE.InstancedMesh>(null);
  const pylonArmRef = useRef<THREE.InstancedMesh>(null);
  const pylonSheaveRef = useRef<THREE.InstancedMesh>(null);

  const chairFixedRef = useRef<THREE.InstancedMesh>(null);
  const chairDetachRef = useRef<THREE.InstancedMesh>(null);
  const gondolaBodyRef = useRef<THREE.InstancedMesh>(null);
  const gondolaGlassRef = useRef<THREE.InstancedMesh>(null);
  const gondolaExpressBodyRef = useRef<THREE.InstancedMesh>(null);
  const gondolaExpressGlassRef = useRef<THREE.InstancedMesh>(null);

  const barrierGeo = useMemo(() => buildBarrierGeometry(), []);
  const safetyNetGeo = useMemo(() => buildSafetyNetGeometry(), []);
  const pylonRes = useMemo(() => createLiftPylonResources(), []);
  const chairFixedRes = useMemo(() => createLiftCarrierResources('chair_fixed'), []);
  const chairDetachRes = useMemo(() => createLiftCarrierResources('chair_detach'), []);
  const gondolaRes = useMemo(() => createLiftCarrierResources('gondola'), []);
  const gondolaExpressRes = useMemo(
    () => createLiftCarrierResources('gondola_express'),
    [],
  );

  useEffect(() => {
    return () => {
      corduroyTex.dispose();
      barrierGeo.dispose();
      barrierTex.dispose();
      safetyNetGeo.dispose();
      safetyNetTex.dispose();
      pylonRes.dispose();
      chairFixedRes.dispose();
      chairDetachRes.dispose();
      gondolaRes.dispose();
      gondolaExpressRes.dispose();
    };
  }, [
    corduroyTex,
    barrierGeo,
    barrierTex,
    safetyNetGeo,
    safetyNetTex,
    pylonRes,
    chairFixedRes,
    chairDetachRes,
    gondolaRes,
    gondolaExpressRes,
  ]);

  // Precompute tower nodes and loop lengths per lift outside useFrame.
  const liftRuntimeMeta = useMemo(() => {
    return lifts.map((lift) => {
      const nodes: LiftTowerNode[] = getLiftTowerNodes(lift);
      const loopLength = getLiftLoopLength(lift);
      const scaleFactor = 1.0;
      return { lift, nodes, loopLength, scaleFactor };
    });
  }, [lifts]);

  // Mutable animation & culling buffers strictly outside React state.
  const liftPhasesRef = useRef<Map<string, number>>(new Map());
  const dummyRef = useRef(new THREE.Object3D());
  const jalonRecordsRef = useRef<JalonRecord[]>([]);
  const netRecordsRef = useRef<BarrierRecord[]>([]);
  const barrierRecordsRef = useRef<BarrierRecord[]>([]);
  const sheaveRecordsRef = useRef<SheaveRecord[]>([]);
  const pisteDetailDirtyRef = useRef(true);
  const sheaveDirtyRef = useRef(true);
  const lastDetailCamRef = useRef(new THREE.Vector3(Infinity, Infinity, Infinity));
  const tmpMatRef = useRef(new THREE.Matrix4());
  const tmpColRef = useRef(new THREE.Color());

  // Precompute jalon poles, safety netting strips, and closed-run barriers when pistes change.
  useEffect(() => {
    const shaftMesh = jalonShaftRef.current;
    const capMesh = jalonCapRef.current;
    const netMesh = netRef.current;
    const barrierMesh = barrierRef.current;
    if (!shaftMesh || !capMesh || !netMesh || !barrierMesh) return;

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const upVec = new THREE.Vector3(0, 1, 0);
    const xAxis = new THREE.Vector3();
    const yAxis = new THREE.Vector3();
    const zAxis = new THREE.Vector3();
    const basisMat = new THREE.Matrix4();

    const jalonRecords: JalonRecord[] = [];
    const netRecords: BarrierRecord[] = [];
    const barrierRecords: BarrierRecord[] = [];

    for (let pi = 0; pi < pistes.length; pi++) {
      const piste = pistes[pi];
      const samples = piste.samples;
      if (samples.length < 2) continue;

      const gradeCol = GRADE_META[piste.grade].color;
      col.set(gradeCol);
      const halfOffset = piste.width * 0.5;
      const netHalfOffset = piste.width * 0.515;
      const isSteepGrade = piste.grade === 'rouge' || piste.grade === 'noire';

      const cumDist = new Float32Array(samples.length);
      for (let i = 1; i < samples.length; i++) {
        const prev = samples[i - 1];
        const curr = samples[i];
        cumDist[i] = cumDist[i - 1] + Math.hypot(curr.x - prev.x, curr.z - prev.z);
      }
      const totalDist = cumDist[samples.length - 1];

      const sampleAtDist = (dist: number) => {
        const d = Math.max(0, Math.min(totalDist, dist));
        let lo = 0;
        let hi = samples.length - 2;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (cumDist[mid + 1] < d) lo = mid + 1;
          else hi = mid;
        }
        const a = samples[lo];
        const b = samples[lo + 1];
        const span = Math.max(1e-4, cumDist[lo + 1] - cumDist[lo]);
        const t = (d - cumDist[lo]) / span;
        const tx = b.x - a.x;
        const tz = b.z - a.z;
        const len = Math.hypot(tx, tz) || 1;
        return {
          x: a.x + tx * t,
          z: a.z + tz * t,
          tx: tx / len,
          tz: tz / len,
        };
      };

      let nextJalonDist = 12;
      let sideCooldownNeg = 0;
      let sideCooldownPos = 0;
      let steepCooldown = 0;

      for (let i = 1; i < samples.length; i++) {
        const prev = samples[i - 1];
        const curr = samples[i];
        const seg = cumDist[i] - cumDist[i - 1];
        const accDist = cumDist[i];

        if (
          jalonRecords.length < MAX_JALONS - 2 &&
          (accDist >= nextJalonDist || i === samples.length - 1)
        ) {
          nextJalonDist = accDist + 26;
          let tx = curr.x - prev.x;
          let tz = curr.z - prev.z;
          const len = Math.hypot(tx, tz) || 1;
          tx /= len;
          tz /= len;
          const rx = -tz;
          const rz = tx;

          for (const side of [-1, 1]) {
            if (jalonRecords.length >= MAX_JALONS) break;
            const jx = curr.x + rx * (side * halfOffset);
            const jz = curr.z + rz * (side * halfOffset);
            const jy = getHeight(jx, jz);

            dummy.position.set(jx, jy + 1.12, jz);
            dummy.rotation.set(0, 0, side * 0.04);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            const shaftMatrix = new Float32Array(16);
            dummy.matrix.toArray(shaftMatrix);

            dummy.position.set(jx, jy + 2.35, jz);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            const capMatrix = new Float32Array(16);
            dummy.matrix.toArray(capMatrix);

            jalonRecords.push({
              x: jx,
              y: jy,
              z: jz,
              shaftMatrix,
              capMatrix,
              r: col.r,
              g: col.g,
              b: col.b,
            });
          }
        }

        // Occasional bright orange safety netting strips on outer turns & steep rouge/noire sections.
        sideCooldownNeg -= seg;
        sideCooldownPos -= seg;
        steepCooldown -= seg;

        if (
          i <= samples.length - 2 &&
          samples.length >= 4 &&
          netRecords.length < MAX_NETS
        ) {
          const pBack = samples[Math.max(0, i - 2)];
          const pFwd = samples[Math.min(samples.length - 1, i + 2)];
          let inX = curr.x - pBack.x;
          let inZ = curr.z - pBack.z;
          const inLen = Math.hypot(inX, inZ) || 1;
          inX /= inLen;
          inZ /= inLen;

          let outX = pFwd.x - curr.x;
          let outZ = pFwd.z - curr.z;
          const outLen = Math.hypot(outX, outZ) || 1;
          outX /= outLen;
          outZ /= outLen;

          const cross = inX * outZ - inZ * outX;
          const dot = inX * outX + inZ * outZ;
          const turnAngle = Math.atan2(cross, dot);
          const outerSide: -1 | 1 = cross < 0 ? 1 : -1;
          const cooldown = outerSide === -1 ? sideCooldownNeg : sideCooldownPos;

          const absTurn = Math.abs(turnAngle);
          const isHardTurn = absTurn >= 0.085;
          const isSteepTurn = isSteepGrade && absTurn >= 0.042;
          const isSteepStraight =
            isSteepGrade &&
            steepCooldown <= 0 &&
            getSlopePct(curr.x, curr.z) >= 30;

          if (
            (isHardTurn || isSteepTurn || isSteepStraight) &&
            cooldown <= 0
          ) {
            const panelCount = isHardTurn ? 5 : isSteepTurn ? 4 : 3;
            const centerDist = cumDist[i];

            for (let k = 0; k < panelCount && netRecords.length < MAX_NETS; k++) {
              const dPanel = centerDist + (k - (panelCount - 1) * 0.5) * 5.5;
              if (dPanel < 3 || dPanel > totalDist - 3) continue;

              const sp = sampleAtDist(dPanel);
              const rx = -sp.tz;
              const rz = sp.tx;
              const cx = sp.x + rx * (outerSide * netHalfOffset);
              const cz = sp.z + rz * (outerSide * netHalfOffset);
              const yMid = getHeight(cx, cz);

              const pAx = cx - sp.tx * 2.75;
              const pAz = cz - sp.tz * 2.75;
              const pBx = cx + sp.tx * 2.75;
              const pBz = cz + sp.tz * 2.75;
              const yA = getHeight(pAx, pAz);
              const yB = getHeight(pBx, pBz);

              xAxis.set(pBx - pAx, yB - yA, pBz - pAz).normalize();
              zAxis.crossVectors(xAxis, upVec).normalize();
              yAxis.crossVectors(zAxis, xAxis).normalize();
              basisMat.makeBasis(xAxis, yAxis, zAxis).setPosition(cx, yMid, cz);

              const matrix = new Float32Array(16);
              basisMat.toArray(matrix);
              netRecords.push({ x: cx, y: yMid, z: cz, matrix });
            }

            if (outerSide === -1) sideCooldownNeg = 65;
            else sideCooldownPos = 65;
            if (isSteepStraight) steepCooldown = 95;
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

          for (
            let b = 0;
            b < countAcross && barrierRecords.length < MAX_BARRIERS;
            b++
          ) {
            const frac = countAcross === 1 ? 0 : b / (countAcross - 1) - 0.5;
            const bx = p.x + rx * (frac * (piste.width - 3.6));
            const bz = p.z + rz * (frac * (piste.width - 3.6));
            const by = getHeight(bx, bz);
            dummy.position.set(bx, by, bz);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            const matrix = new Float32Array(16);
            dummy.matrix.toArray(matrix);
            barrierRecords.push({ x: bx, y: by, z: bz, matrix });
          }
        }
      }
    }

    jalonRecordsRef.current = jalonRecords;
    netRecordsRef.current = netRecords;
    barrierRecordsRef.current = barrierRecords;
    pisteDetailDirtyRef.current = true;

    col.set('#ffffff');
    shaftMesh.setColorAt(0, col);
    capMesh.setColorAt(0, col);
    if (shaftMesh.instanceColor) shaftMesh.instanceColor.needsUpdate = true;
    if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;

    shaftMesh.count = 0;
    capMesh.count = 0;
    netMesh.count = 0;
    barrierMesh.count = 0;
  }, [pistes]);

  // Update intermediate steel lift pylons at full range and precompute sheaves when lifts change.
  useEffect(() => {
    const footingMesh = pylonFootingRef.current;
    const mastMesh = pylonMastRef.current;
    const armMesh = pylonArmRef.current;
    const sheaveMesh = pylonSheaveRef.current;
    if (!footingMesh || !mastMesh || !armMesh || !sheaveMesh) return;

    const dummy = new THREE.Object3D();
    let count = 0;
    const sheaveRecords: SheaveRecord[] = [];

    for (let li = 0; li < lifts.length; li++) {
      const lift = lifts[li];
      const spec = LIFT_CATALOG[lift.type];
      const dx = lift.topPos.x - lift.basePos.x;
      const dz = lift.topPos.z - lift.basePos.z;
      const L = Math.hypot(dx, dz) || 1;
      const rx = -dz / L;
      const rz = dx / L;
      const halfGauge = spec.trackGaugeM * 0.5;
      const yaw = Math.atan2(dx, dz);

      for (let pi = 0; pi < lift.pylons.length && count < MAX_PYLONS; pi++) {
        const p = lift.pylons[pi];

        // Concrete footing anchored at (p.x, p.y, p.z)
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        footingMesh.setMatrixAt(count, dummy.matrix);

        // Tapered octagonal galvanized mast scaled to p.height / mastRefHeight
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, p.height / pylonRes.mastRefHeight, 1);
        dummy.updateMatrix();
        mastMesh.setMatrixAt(count, dummy.matrix);

        // Unit-width cross-arm & catwalk scaled to trackGaugeM + 1.2
        dummy.position.set(p.x, p.y + p.height, p.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(spec.trackGaugeM + 1.2, 1, 1);
        dummy.updateMatrix();
        armMesh.setMatrixAt(count, dummy.matrix);

        // Two 6-wheel sheave battery clusters per pylon at +/- halfGauge
        if (sheaveRecords.length + 2 <= MAX_PYLONS * 2) {
          const sx1 = p.x + rx * halfGauge;
          const sy1 = p.y + p.height;
          const sz1 = p.z + rz * halfGauge;
          dummy.position.set(sx1, sy1, sz1);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          const mat1 = new Float32Array(16);
          dummy.matrix.toArray(mat1);
          sheaveRecords.push({ x: sx1, y: sy1, z: sz1, matrix: mat1 });

          const sx2 = p.x - rx * halfGauge;
          const sy2 = p.y + p.height;
          const sz2 = p.z - rz * halfGauge;
          dummy.position.set(sx2, sy2, sz2);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          const mat2 = new Float32Array(16);
          dummy.matrix.toArray(mat2);
          sheaveRecords.push({ x: sx2, y: sy2, z: sz2, matrix: mat2 });
        }

        count++;
      }
    }

    footingMesh.count = count;
    mastMesh.count = count;
    armMesh.count = count;
    footingMesh.instanceMatrix.needsUpdate = true;
    mastMesh.instanceMatrix.needsUpdate = true;
    armMesh.instanceMatrix.needsUpdate = true;

    sheaveRecordsRef.current = sheaveRecords;
    sheaveDirtyRef.current = true;
    sheaveMesh.count = 0;
  }, [lifts, pylonRes]);

  // Animate carriers and compact micro-details strictly inside useFrame (zero setState, zero allocations).
  useFrame(({ camera }, rawDelta) => {
    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;

    if (
      pisteDetailDirtyRef.current ||
      sheaveDirtyRef.current ||
      camera.position.distanceToSquared(lastDetailCamRef.current) > CAM_MOVE_SQ
    ) {
      const mat = tmpMatRef.current;
      const col = tmpColRef.current;

      const shaftMesh = jalonShaftRef.current;
      const capMesh = jalonCapRef.current;
      const netMesh = netRef.current;
      const barrierMesh = barrierRef.current;
      if (shaftMesh && capMesh && netMesh && barrierMesh) {
        const jalons = jalonRecordsRef.current;
        let visJalons = 0;
        for (let i = 0; i < jalons.length && visJalons < MAX_JALONS; i++) {
          const j = jalons[i];
          const dx = j.x - camX;
          const dy = j.y - camY;
          const dz = j.z - camZ;
          if (dx * dx + dy * dy + dz * dz < JALON_CULL_SQ) {
            mat.fromArray(j.shaftMatrix);
            shaftMesh.setMatrixAt(visJalons, mat);
            mat.fromArray(j.capMatrix);
            capMesh.setMatrixAt(visJalons, mat);
            col.setRGB(j.r, j.g, j.b);
            shaftMesh.setColorAt(visJalons, col);
            capMesh.setColorAt(visJalons, col);
            visJalons++;
          }
        }
        shaftMesh.count = visJalons;
        capMesh.count = visJalons;
        shaftMesh.instanceMatrix.needsUpdate = true;
        capMesh.instanceMatrix.needsUpdate = true;
        if (shaftMesh.instanceColor) shaftMesh.instanceColor.needsUpdate = true;
        if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;

        const nets = netRecordsRef.current;
        let visNets = 0;
        for (let i = 0; i < nets.length && visNets < MAX_NETS; i++) {
          const n = nets[i];
          const dx = n.x - camX;
          const dy = n.y - camY;
          const dz = n.z - camZ;
          if (dx * dx + dy * dy + dz * dz < NET_CULL_SQ) {
            mat.fromArray(n.matrix);
            netMesh.setMatrixAt(visNets++, mat);
          }
        }
        netMesh.count = visNets;
        netMesh.instanceMatrix.needsUpdate = true;

        const barriers = barrierRecordsRef.current;
        let visBarriers = 0;
        for (let i = 0; i < barriers.length && visBarriers < MAX_BARRIERS; i++) {
          const b = barriers[i];
          const dx = b.x - camX;
          const dy = b.y - camY;
          const dz = b.z - camZ;
          if (dx * dx + dy * dy + dz * dz < BARRIER_CULL_SQ) {
            mat.fromArray(b.matrix);
            barrierMesh.setMatrixAt(visBarriers++, mat);
          }
        }
        barrierMesh.count = visBarriers;
        barrierMesh.instanceMatrix.needsUpdate = true;
        pisteDetailDirtyRef.current = false;
      }

      const sheaveMesh = pylonSheaveRef.current;
      if (sheaveMesh) {
        const sheaves = sheaveRecordsRef.current;
        let visSheaves = 0;
        for (let i = 0; i < sheaves.length && visSheaves < MAX_PYLONS * 2; i++) {
          const s = sheaves[i];
          const dx = s.x - camX;
          const dy = s.y - camY;
          const dz = s.z - camZ;
          if (dx * dx + dy * dy + dz * dz < SHEAVE_CULL_SQ) {
            mat.fromArray(s.matrix);
            sheaveMesh.setMatrixAt(visSheaves++, mat);
          }
        }
        sheaveMesh.count = visSheaves;
        sheaveMesh.instanceMatrix.needsUpdate = true;
        sheaveDirtyRef.current = false;
      }

      lastDetailCamRef.current.copy(camera.position);
    }

    const chairFixedMesh = chairFixedRef.current;
    const chairDetachMesh = chairDetachRef.current;
    const gondolaBodyMesh = gondolaBodyRef.current;
    const gondolaGlassMesh = gondolaGlassRef.current;
    const gondolaExpressBodyMesh = gondolaExpressBodyRef.current;
    const gondolaExpressGlassMesh = gondolaExpressGlassRef.current;
    if (
      !chairFixedMesh ||
      !chairDetachMesh ||
      !gondolaBodyMesh ||
      !gondolaGlassMesh ||
      !gondolaExpressBodyMesh ||
      !gondolaExpressGlassMesh
    ) {
      return;
    }

    const dt = Math.min(rawDelta, 0.05);
    const speedMult = useUiStore.getState().snapshot.speed;
    const phases = liftPhasesRef.current;
    const dummy = dummyRef.current;

    let fixedCount = 0;
    let detachCount = 0;
    let gondolaCount = 0;
    let gondolaGlassCount = 0;
    let expressCount = 0;
    let expressGlassCount = 0;

    for (let li = 0; li < liftRuntimeMeta.length; li++) {
      const meta = liftRuntimeMeta[li];
      const { lift, nodes, loopLength, scaleFactor } = meta;

      let phase = phases.get(lift.id) ?? 0;
      if (lift.isOpen && speedMult > 0) {
        phase = (phase + lift.speedMps * dt * speedMult) % loopLength;
        phases.set(lift.id, phase);
      }

      const spacing = loopLength / lift.carrierCount;

      for (let ci = 0; ci < lift.carrierCount; ci++) {
        const sample = sampleLiftLoop(lift, phase + ci * spacing, nodes);
        dummy.position.set(sample.x, sample.y, sample.z);
        dummy.rotation.set(0, sample.yaw, 0);
        dummy.scale.setScalar(scaleFactor);
        dummy.updateMatrix();

        switch (lift.type) {
          case 'chair_fixed':
            if (fixedCount < MAX_CHAIRS) {
              chairFixedMesh.setMatrixAt(fixedCount++, dummy.matrix);
            }
            break;
          case 'chair_detach':
            if (detachCount < MAX_CHAIRS) {
              chairDetachMesh.setMatrixAt(detachCount++, dummy.matrix);
            }
            break;
          case 'gondola':
            if (gondolaCount < MAX_CABINS) {
              gondolaBodyMesh.setMatrixAt(gondolaCount++, dummy.matrix);
              const dx = sample.x - camX;
              const dy = sample.y - camY;
              const dz = sample.z - camZ;
              if (
                gondolaGlassCount < MAX_CABINS &&
                dx * dx + dy * dy + dz * dz < DETAIL_CULL_SQ
              ) {
                gondolaGlassMesh.setMatrixAt(gondolaGlassCount++, dummy.matrix);
              }
            }
            break;
          case 'gondola_express':
            if (expressCount < MAX_CABINS) {
              gondolaExpressBodyMesh.setMatrixAt(expressCount++, dummy.matrix);
              const dx = sample.x - camX;
              const dy = sample.y - camY;
              const dz = sample.z - camZ;
              if (
                expressGlassCount < MAX_CABINS &&
                dx * dx + dy * dy + dz * dz < DETAIL_CULL_SQ
              ) {
                gondolaExpressGlassMesh.setMatrixAt(
                  expressGlassCount++,
                  dummy.matrix,
                );
              }
            }
            break;
        }
      }
    }

    chairFixedMesh.count = fixedCount;
    chairDetachMesh.count = detachCount;
    gondolaBodyMesh.count = gondolaCount;
    gondolaGlassMesh.count = gondolaGlassCount;
    gondolaExpressBodyMesh.count = expressCount;
    gondolaExpressGlassMesh.count = expressGlassCount;

    chairFixedMesh.instanceMatrix.needsUpdate = true;
    chairDetachMesh.instanceMatrix.needsUpdate = true;
    gondolaBodyMesh.instanceMatrix.needsUpdate = true;
    gondolaGlassMesh.instanceMatrix.needsUpdate = true;
    gondolaExpressBodyMesh.instanceMatrix.needsUpdate = true;
    gondolaExpressGlassMesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <group name="pistes-and-lifts">
      {/* Terrain-conforming groomed piste ribbons */}
      {pistes.map((piste) => (
        <PisteRibbonMesh
          key={piste.id}
          piste={piste}
          corduroyTex={corduroyTex}
          resortSnowConditionPct={snowConditionPct}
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
        />
      ))}

      {/* Edge jalon poles (instanced, colored by piste difficulty) */}
      <instancedMesh
        ref={jalonShaftRef}
        args={[undefined, undefined, MAX_JALONS]}
        castShadow
        frustumCulled={false}
      >
        <cylinderGeometry args={[0.1, 0.12, 2.35, 6]} />
        <meshStandardMaterial color="#ffffff" roughness={0.55} />
      </instancedMesh>
      <instancedMesh
        ref={jalonCapRef}
        args={[undefined, undefined, MAX_JALONS]}
        frustumCulled={false}
      >
        <cylinderGeometry args={[0.2, 0.16, 0.45, 6]} />
        <meshStandardMaterial roughness={0.45} metalness={0.05} />
      </instancedMesh>

      {/* Occasional bright orange safety netting (filets) on outer turns & steep runs */}
      <instancedMesh
        ref={netRef}
        args={[safetyNetGeo, undefined, MAX_NETS]}
        castShadow={false}
        frustumCulled={false}
      >
        <meshStandardMaterial
          map={safetyNetTex}
          alphaTest={0.4}
          side={THREE.DoubleSide}
          roughness={0.55}
          metalness={0.02}
          emissive="#ff5a14"
          emissiveIntensity={0.28}
        />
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

      {/* Lift intermediate steel pylons (4 instanced sub-parts) */}
      <instancedMesh
        ref={pylonFootingRef}
        args={[pylonRes.footingGeometry, pylonRes.footingMaterial, MAX_PYLONS]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={pylonMastRef}
        args={[pylonRes.mastGeometry, pylonRes.mastMaterial, MAX_PYLONS]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={pylonArmRef}
        args={[pylonRes.crossArmGeometry, pylonRes.crossArmMaterial, MAX_PYLONS]}
        castShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={pylonSheaveRef}
        args={[pylonRes.sheaveGeometry, pylonRes.sheaveMaterial, MAX_PYLONS * 2]}
        castShadow
        frustumCulled={false}
      />

      {/* Animated carriers: 4-seat fixed, 6-seat detach, 8-seat gondola, 10-seat express */}
      <instancedMesh
        ref={chairFixedRef}
        args={[chairFixedRes.bodyGeometry, chairFixedRes.bodyMaterial, MAX_CHAIRS]}
        castShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={chairDetachRef}
        args={[chairDetachRes.bodyGeometry, chairDetachRes.bodyMaterial, MAX_CHAIRS]}
        castShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={gondolaBodyRef}
        args={[gondolaRes.bodyGeometry, gondolaRes.bodyMaterial, MAX_CABINS]}
        castShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={gondolaGlassRef}
        args={[
          gondolaRes.glassGeometry!,
          gondolaRes.glassMaterial!,
          MAX_CABINS,
        ]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={gondolaExpressBodyRef}
        args={[
          gondolaExpressRes.bodyGeometry,
          gondolaExpressRes.bodyMaterial,
          MAX_CABINS,
        ]}
        castShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={gondolaExpressGlassRef}
        args={[
          gondolaExpressRes.glassGeometry!,
          gondolaExpressRes.glassMaterial!,
          MAX_CABINS,
        ]}
        frustumCulled={false}
      />
    </group>
  );
}
