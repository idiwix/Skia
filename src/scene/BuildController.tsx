import { OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  BUILDING_CATALOG,
  createBuilding,
  pickNextBuildingName,
  validateBuildingPlacement,
} from '../data/buildings';
import {
  LIFT_CATALOG,
  type LiftPlan,
  createLiftFromPlan,
  pickNextLiftName,
  planLift,
  sampleLiftCableY,
} from '../data/lifts';
import {
  GRADE_META,
  type PisteEvaluation,
  createPisteFromEvaluation,
  evaluatePiste,
  isPointInBuildingPad,
  isPointInLiftClearing,
  isPointInPisteCorridor,
  pickNextPisteName,
  simplifyControlPoints,
} from '../sim/grading';
import {
  MID_STATION_X,
  MID_STATION_Z,
  SUMMIT_PEAK_X,
  SUMMIT_PEAK_Z,
  TERRAIN_HALF,
  VILLAGE_CENTER_X,
  VILLAGE_CENTER_Z,
  getHeight,
} from '../sim/terrain';
import { useUiStore } from '../store/uiStore';
import type {
  CameraPreset,
  EntityKind,
  LiftType,
  SelectedEntity,
  Vec2,
} from '../types';
import { buildPisteRibbonGeometry } from './PistesAndLifts';
import { ChaletModel } from './VillageBuildings';

interface PresetPose {
  pos: THREE.Vector3;
  target: THREE.Vector3;
}

function getPresetPose(preset: CameraPreset): PresetPose {
  switch (preset) {
    case 'village': {
      const ty = getHeight(VILLAGE_CENTER_X, VILLAGE_CENTER_Z) + 6;
      return {
        target: new THREE.Vector3(VILLAGE_CENTER_X, ty, VILLAGE_CENTER_Z),
        pos: new THREE.Vector3(240, ty + 135, VILLAGE_CENTER_Z + 290),
      };
    }
    case 'mid_station': {
      const ty = getHeight(MID_STATION_X, MID_STATION_Z) + 10;
      return {
        target: new THREE.Vector3(MID_STATION_X, ty, MID_STATION_Z),
        pos: new THREE.Vector3(360, ty + 205, MID_STATION_Z + 430),
      };
    }
    case 'summit': {
      const ty = getHeight(SUMMIT_PEAK_X, SUMMIT_PEAK_Z);
      return {
        target: new THREE.Vector3(SUMMIT_PEAK_X, ty - 25, SUMMIT_PEAK_Z),
        pos: new THREE.Vector3(SUMMIT_PEAK_X + 340, ty + 150, SUMMIT_PEAK_Z + 420),
      };
    }
    case 'overview':
    default: {
      return {
        target: new THREE.Vector3(0, 145, 40),
        pos: new THREE.Vector3(560, 560, 1080),
      };
    }
  }
}

const PAN_BOUNDS = TERRAIN_HALF - 70;
const TAP_SLOP_PX = 8;
const PREVIEW_THROTTLE_MS = 65;

interface PointerRecord {
  id: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  type: string;
  button: number;
}

function makeEntityId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function extractEntityFromObject(obj: THREE.Object3D | null): SelectedEntity | null {
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    const kind = curr.userData?.entityKind as EntityKind | undefined;
    const id = curr.userData?.entityId as string | undefined;
    if (kind && id) {
      return { kind, id };
    }
    curr = curr.parent;
  }
  return null;
}

/** Live conforming spline ribbon preview shown during CARVE_PISTE drag. */
function PistePreviewMesh({
  evaluation,
  width,
}: {
  evaluation: PisteEvaluation;
  width: number;
}) {
  const geo = useMemo(() => {
    if (evaluation.samples.length < 2) return null;
    return buildPisteRibbonGeometry(evaluation.samples, width, 0.42);
  }, [evaluation.samples, width]);

  useEffect(() => {
    return () => {
      geo?.dispose();
    };
  }, [geo]);

  if (!geo || evaluation.samples.length < 2) return null;

  const gradeColor = GRADE_META[evaluation.grade].color;
  const displayColor = evaluation.valid ? gradeColor : '#ef4444';
  const start = evaluation.samples[0];
  const end = evaluation.samples[evaluation.samples.length - 1];

  return (
    <group name="piste-preview">
      <mesh geometry={geo} renderOrder={5}>
        <meshBasicMaterial
          color={displayColor}
          transparent
          opacity={evaluation.valid ? 0.56 : 0.44}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Top start marker (white/gold) */}
      <mesh position={[start.x, start.y + 1.8, start.z]}>
        <cylinderGeometry args={[1.6, 2.2, 3.6, 12]} />
        <meshBasicMaterial color="#fef08a" transparent opacity={0.9} />
      </mesh>
      {/* Bottom finish marker (grade color) */}
      <mesh position={[end.x, end.y + 1.4, end.z]}>
        <sphereGeometry args={[2.0, 12, 10]} />
        <meshBasicMaterial color={displayColor} transparent opacity={0.9} />
      </mesh>
    </group>
  );
}

/** Live 3D ghost stations, pylons, and catenary haul cables shown during BUILD_LIFT. */
function LiftPreviewMesh({
  plan,
  firstPoint,
}: {
  plan: LiftPlan | null;
  firstPoint: Vec2 | null;
}) {
  const cableObj = useMemo(() => {
    if (!plan) return null;
    const spec = LIFT_CATALOG[plan.type];
    const nodes = [
      { t: 0, x: plan.basePos.x, z: plan.basePos.z, topY: plan.basePos.y + spec.cableHeightM },
      ...plan.pylons.map((p) => ({ t: p.t, x: p.x, z: p.z, topY: p.y + p.height })),
      { t: 1, x: plan.topPos.x, z: plan.topPos.z, topY: plan.topPos.y + spec.cableHeightM },
    ];
    const dx = plan.topPos.x - plan.basePos.x;
    const dz = plan.topPos.z - plan.basePos.z;
    const horizLen = Math.hypot(dx, dz) || 1;
    const pts: THREE.Vector3[] = [];
    const steps = Math.max(16, nodes.length * 8);
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      pts.push(
        new THREE.Vector3(
          plan.basePos.x + dx * u,
          sampleLiftCableY(nodes, horizLen, u),
          plan.basePos.z + dz * u,
        ),
      );
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: plan.valid ? '#38bdf8' : '#ef4444',
      transparent: true,
      opacity: 0.95,
    });
    return new THREE.Line(geo, mat);
  }, [plan]);

  useEffect(() => {
    return () => {
      if (cableObj) {
        cableObj.geometry.dispose();
        (cableObj.material as THREE.Material).dispose();
      }
    };
  }, [cableObj]);

  if (firstPoint && !plan) {
    const y = getHeight(firstPoint.x, firstPoint.z);
    return (
      <group name="lift-anchor-preview" position={[firstPoint.x, y, firstPoint.z]}>
        <mesh position={[0, 4, 0]}>
          <boxGeometry args={[8, 8, 10]} />
          <meshBasicMaterial color="#38bdf8" transparent opacity={0.48} wireframe />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.8, 0]}>
          <ringGeometry args={[7, 8.6, 28]} />
          <meshBasicMaterial color="#38bdf8" side={THREE.DoubleSide} />
        </mesh>
      </group>
    );
  }

  if (!plan) return null;

  const spec = LIFT_CATALOG[plan.type];
  const color = plan.valid ? '#38bdf8' : '#ef4444';
  const yaw = Math.atan2(
    plan.topPos.x - plan.basePos.x,
    plan.topPos.z - plan.basePos.z,
  );

  return (
    <group name="lift-preview">
      {[plan.basePos, plan.topPos].map((pos, idx) => (
        <group key={idx} position={[pos.x, pos.y, pos.z]} rotation={[0, yaw, 0]}>
          <mesh position={[0, spec.cableHeightM * 0.5, 0]}>
            <boxGeometry args={[spec.stationWidthM, spec.cableHeightM, spec.stationLengthM]} />
            <meshBasicMaterial color={color} transparent opacity={0.45} depthWrite={false} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.7, 0]}>
            <ringGeometry args={[spec.stationLengthM * 0.56, spec.stationLengthM * 0.68, 28]} />
            <meshBasicMaterial color={color} side={THREE.DoubleSide} />
          </mesh>
        </group>
      ))}
      {plan.pylons.map((p, i) => (
        <group key={i} position={[p.x, p.y, p.z]} rotation={[0, yaw, 0]}>
          <mesh position={[0, p.height * 0.5, 0]}>
            <cylinderGeometry args={[0.35, 0.55, p.height, 8]} />
            <meshBasicMaterial color={color} transparent opacity={0.75} />
          </mesh>
          <mesh position={[0, p.height, 0]}>
            <boxGeometry args={[spec.trackGaugeM + 1.4, 0.6, 0.8]} />
            <meshBasicMaterial color={color} transparent opacity={0.85} />
          </mesh>
        </group>
      ))}
      {cableObj && <primitive object={cableObj} />}
    </group>
  );
}

/**
 * Phase 2 Camera Rig & Pointer/Touch Build State Machine (BuildController).
 * Explicitly tracks active pointer IDs so 2+ fingers ALWAYS orbit/zoom/pan
 * even while a build tool is active.
 */
export function BuildController() {
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const { camera, gl, scene } = useThree();

  const activeTool = useUiStore((s) => s.activeTool);
  const selectedBuildingType = useUiStore((s) => s.selectedBuildingType);
  const buildingRotationY = useUiStore((s) => s.buildingRotationY);
  const pisteWidth = useUiStore((s) => s.pisteWidth);
  const cameraPreset = useUiStore((s) => s.cameraPreset);
  const cameraTransitionNonce = useUiStore((s) => s.cameraTransitionNonce);
  const triggerCameraPreset = useUiStore((s) => s.triggerCameraPreset);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const rotateBuildingPreview = useUiStore((s) => s.rotateBuildingPreview);

  // Live 3D preview states (updated strictly from pointer handlers, never inside useFrame).
  const [pistePreview, setPistePreview] = useState<PisteEvaluation | null>(null);
  const [liftFirstPoint, setLiftFirstPoint] = useState<Vec2 | null>(null);
  const [liftPreview, setLiftPreview] = useState<LiftPlan | null>(null);
  const [villageGhost, setVillageGhost] = useState<{
    x: number;
    z: number;
    valid: boolean;
  } | null>(null);

  // Refs for camera rig & explicit pointer tracking.
  const transitionRef = useRef({
    active: false,
    pos: new THREE.Vector3(),
    target: new THREE.Vector3(),
  });
  const keysRef = useRef<Set<string>>(new Set());
  const tmpForward = useRef(new THREE.Vector3());
  const tmpRight = useRef(new THREE.Vector3());
  const tmpMove = useRef(new THREE.Vector3());
  const tmpOffset = useRef(new THREE.Vector3());
  const upVec = useRef(new THREE.Vector3(0, 1, 0));

  const raycasterRef = useRef(new THREE.Raycaster());
  const ndcRef = useRef(new THREE.Vector2());
  const activePointersRef = useRef<Map<number, PointerRecord>>(new Map());
  const wasMultiTouchRef = useRef(false);
  const isCarvingRef = useRef(false);
  const isDraggingLiftRef = useRef(false);
  const isDraggingVillageRef = useRef(false);
  const pisteRawRef = useRef<Vec2[]>([]);
  const liftAnchorRef = useRef<Vec2 | null>(null);
  const lastPreviewPushRef = useRef(0);

  // Clear local tool previews whenever active tool changes.
  useEffect(() => {
    setPistePreview(null);
    setLiftFirstPoint(null);
    setLiftPreview(null);
    setVillageGhost(null);
    isCarvingRef.current = false;
    isDraggingLiftRef.current = false;
    isDraggingVillageRef.current = false;
    pisteRawRef.current = [];
    liftAnchorRef.current = null;
    useUiStore.getState().setBuildPreview(null);
    useUiStore.getState().setHoveredEraseEntity(null);
  }, [activeTool]);

  // Configure OrbitControls so 2+ fingers ALWAYS dolly/pan/orbit while 1-finger
  // drag & left-drag belong to the active build tool in piste/lift/village modes.
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const isBuildMode =
      activeTool === 'piste' || activeTool === 'lift' || activeTool === 'village';

    controls.mouseButtons = {
      LEFT: isBuildMode ? undefined : THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    controls.touches = {
      ONE: isBuildMode ? undefined : THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    controls.update();
  }, [activeTool]);

  // Position initial overview target immediately on mount.
  useEffect(() => {
    const initial = getPresetPose('overview');
    camera.position.copy(initial.pos);
    const controls = controlsRef.current;
    if (controls) {
      controls.target.copy(initial.target);
      controls.update();
    }
  }, [camera]);

  // Smooth camera preset transitions.
  useEffect(() => {
    if (cameraTransitionNonce === 0) return;
    const pose = getPresetPose(cameraPreset);
    transitionRef.current.pos.copy(pose.pos);
    transitionRef.current.target.copy(pose.target);
    transitionRef.current.active = true;
  }, [cameraPreset, cameraTransitionNonce]);

  const setNdcFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const rect = gl.domElement.getBoundingClientRect();
      ndcRef.current.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndcRef.current.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    },
    [gl],
  );

  const raycastTerrain = useCallback(
    (clientX: number, clientY: number): Vec2 | null => {
      const terrain = scene.getObjectByName('main-terrain');
      if (!terrain) return null;
      setNdcFromClient(clientX, clientY);
      raycasterRef.current.setFromCamera(ndcRef.current, camera);
      const hits = raycasterRef.current.intersectObject(terrain, false);
      if (hits.length === 0) return null;
      return { x: hits[0].point.x, z: hits[0].point.z };
    },
    [camera, scene, setNdcFromClient],
  );

  const pickEntityAt = useCallback(
    (clientX: number, clientY: number): SelectedEntity | null => {
      setNdcFromClient(clientX, clientY);
      raycasterRef.current.setFromCamera(ndcRef.current, camera);

      const groupNames = ['village-buildings', 'pistes-and-lifts'];
      const targets: THREE.Object3D[] = [];
      for (const name of groupNames) {
        const g = scene.getObjectByName(name);
        if (g) targets.push(g);
      }

      if (targets.length > 0) {
        const hits = raycasterRef.current.intersectObjects(targets, true);
        for (let i = 0; i < hits.length; i++) {
          const found = extractEntityFromObject(hits[i].object);
          if (found) return found;
        }
      }

      // Proximity fallback for effortless touch picking on thin pistes/lifts.
      const pt = raycastTerrain(clientX, clientY);
      if (!pt) return null;
      const { buildings, lifts, pistes } = useUiStore.getState().snapshot;
      for (let i = 0; i < buildings.length; i++) {
        if (isPointInBuildingPad(pt.x, pt.z, buildings[i], 2.5)) {
          return { kind: 'building', id: buildings[i].id };
        }
      }
      for (let i = 0; i < lifts.length; i++) {
        if (isPointInLiftClearing(pt.x, pt.z, lifts[i], 10, 16)) {
          return { kind: 'lift', id: lifts[i].id };
        }
      }
      for (let i = 0; i < pistes.length; i++) {
        if (isPointInPisteCorridor(pt.x, pt.z, pistes[i], 4)) {
          return { kind: 'piste', id: pistes[i].id };
        }
      }
      return null;
    },
    [camera, scene, setNdcFromClient, raycastTerrain],
  );

  const pushPistePreview = useCallback(
    (evaluation: PisteEvaluation, force = false) => {
      const now = performance.now();
      if (!force && now - lastPreviewPushRef.current < PREVIEW_THROTTLE_MS) return;
      lastPreviewPushRef.current = now;
      setPistePreview(evaluation);
      useUiStore.getState().setBuildPreview({
        mode: 'piste',
        grade: evaluation.grade,
        lengthM: evaluation.lengthM,
        verticalDropM: evaluation.verticalDropM,
        avgSlopePct: evaluation.avgSlopePct,
        maxSlopePct: evaluation.maxSlopePct,
        cost: evaluation.buildCost,
        valid: evaluation.valid,
        reason: evaluation.reason,
        autoFlipped: evaluation.wasAutoFlipped,
      });
    },
    [],
  );

  const pushLiftPreview = useCallback((plan: LiftPlan, force = false) => {
    const now = performance.now();
    if (!force && now - lastPreviewPushRef.current < PREVIEW_THROTTLE_MS) return;
    lastPreviewPushRef.current = now;
    const spec = LIFT_CATALOG[plan.type];
    setLiftPreview(plan);
    useUiStore.getState().setBuildPreview({
      mode: 'lift',
      liftType: plan.type,
      carrierLabel: spec.carrierLabel,
      lengthM: plan.lengthM,
      verticalGainM: plan.verticalGainM,
      pylonCount: plan.pylons.length,
      capacityPerHour: plan.capacityPerHour,
      cost: plan.buildCost,
      valid: plan.valid,
      reason: plan.reason,
    });
  }, []);

  const pushVillagePreview = useCallback((x: number, z: number, force = false) => {
    const now = performance.now();
    if (!force && now - lastPreviewPushRef.current < PREVIEW_THROTTLE_MS) return;
    lastPreviewPushRef.current = now;
    const state = useUiStore.getState();
    const spec = BUILDING_CATALOG[state.selectedBuildingType];
    const check = validateBuildingPlacement(
      state.selectedBuildingType,
      x,
      z,
      state.buildingRotationY,
      state.snapshot.buildings,
      state.snapshot.lifts,
    );
    setVillageGhost({ x, z, valid: check.valid });
    state.setBuildPreview({
      mode: 'village',
      buildingType: state.selectedBuildingType,
      label: spec.label,
      cost: spec.buildCost,
      slopePct: check.slopePct,
      valid: check.valid,
      reason: check.reason,
    });
  }, []);

  const updateEraseHover = useCallback(
    (clientX: number, clientY: number) => {
      const entity = pickEntityAt(clientX, clientY);
      const state = useUiStore.getState();
      state.setHoveredEraseEntity(entity);
      if (!entity) {
        state.setBuildPreview(null);
        return;
      }
      if (entity.kind === 'piste') {
        const p = state.snapshot.pistes.find((it) => it.id === entity.id);
        if (p) {
          state.setBuildPreview({
            mode: 'erase',
            entityKind: 'piste',
            name: p.name,
            refund: Math.round(p.buildCost * 0.5),
          });
        }
      } else if (entity.kind === 'lift') {
        const l = state.snapshot.lifts.find((it) => it.id === entity.id);
        if (l) {
          state.setBuildPreview({
            mode: 'erase',
            entityKind: 'lift',
            name: l.name,
            refund: Math.round(l.buildCost * 0.5),
          });
        }
      } else {
        const b = state.snapshot.buildings.find((it) => it.id === entity.id);
        if (b) {
          state.setBuildPreview({
            mode: 'erase',
            entityKind: 'building',
            name: b.name,
            refund: Math.round(b.buildCost * 0.5),
          });
        }
      }
    },
    [pickEntityAt],
  );

  // Explicit multi-pointer state machine on the WebGL canvas element.
  useEffect(() => {
    const dom = gl.domElement;

    const cancelActiveGesture = () => {
      isCarvingRef.current = false;
      isDraggingLiftRef.current = false;
      isDraggingVillageRef.current = false;
      pisteRawRef.current = [];
      setPistePreview(null);
      setLiftPreview(null);
      setVillageGhost(null);
      useUiStore.getState().setBuildPreview(null);
    };

    const onPointerDown = (e: PointerEvent) => {
      transitionRef.current.active = false;
      activePointersRef.current.set(e.pointerId, {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        type: e.pointerType,
        button: e.button,
      });

      // 2+ fingers ALWAYS orbit/zoom/pan — immediately cancel any active 1-finger build gesture.
      if (activePointersRef.current.size >= 2) {
        wasMultiTouchRef.current = true;
        cancelActiveGesture();
        return;
      }

      // Desktop right/middle buttons always belong to OrbitControls.
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const state = useUiStore.getState();
      const tool = state.activeTool;

      if (tool === 'piste') {
        const pt = raycastTerrain(e.clientX, e.clientY);
        if (!pt) return;
        isCarvingRef.current = true;
        pisteRawRef.current = [pt];
        pushPistePreview(evaluatePiste([pt], state.pisteWidth), true);
      } else if (tool === 'lift') {
        const pt = raycastTerrain(e.clientX, e.clientY);
        if (!pt) return;
        if (!liftAnchorRef.current) {
          liftAnchorRef.current = pt;
          setLiftFirstPoint(pt);
          isDraggingLiftRef.current = true;
          const spec = LIFT_CATALOG[state.selectedLiftType];
          state.setBuildPreview({
            mode: 'lift',
            liftType: state.selectedLiftType,
            carrierLabel: spec.carrierLabel,
            lengthM: 0,
            verticalGainM: 0,
            pylonCount: 0,
            capacityPerHour: spec.capacityPerHour,
            cost: spec.baseCost,
            valid: false,
            awaitingSecondPoint: true,
            reason: 'Drag or tap the top station.',
          });
        } else {
          // Second tap completes the lift!
          const plan = planLift(
            state.selectedLiftType,
            liftAnchorRef.current,
            pt,
            state.snapshot.unlockedPerks,
          );
          if (plan.valid) {
            const name = pickNextLiftName(plan.type, state.snapshot.lifts);
            const lift = createLiftFromPlan(
              plan,
              makeEntityId('lift'),
              name,
              state.snapshot.day,
            );
            state.addLift(lift);
          } else {
            state.showToast(plan.reason ?? 'Invalid lift placement.', 'warn');
          }
          liftAnchorRef.current = null;
          setLiftFirstPoint(null);
          setLiftPreview(null);
          isDraggingLiftRef.current = false;
          state.setBuildPreview(null);
        }
      } else if (tool === 'village') {
        const pt = raycastTerrain(e.clientX, e.clientY);
        if (!pt) return;
        isDraggingVillageRef.current = true;
        pushVillagePreview(pt.x, pt.z, true);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const rec = activePointersRef.current.get(e.pointerId);
      if (rec) {
        rec.x = e.clientX;
        rec.y = e.clientY;
      }

      if (activePointersRef.current.size >= 2 || wasMultiTouchRef.current) {
        return;
      }

      const state = useUiStore.getState();
      const tool = state.activeTool;

      if (tool === 'piste' && isCarvingRef.current) {
        const pt = raycastTerrain(e.clientX, e.clientY);
        if (!pt) return;
        const pts = pisteRawRef.current;
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.z - last.z) >= 10) {
          pts.push(pt);
          const simplified = simplifyControlPoints(pts, 28);
          pushPistePreview(evaluatePiste(simplified, state.pisteWidth));
        }
      } else if (tool === 'lift' && liftAnchorRef.current) {
        const pt = raycastTerrain(e.clientX, e.clientY);
        if (!pt) return;
        if (Math.hypot(pt.x - liftAnchorRef.current.x, pt.z - liftAnchorRef.current.z) >= 12) {
          const plan = planLift(
            state.selectedLiftType,
            liftAnchorRef.current,
            pt,
            state.snapshot.unlockedPerks,
          );
          pushLiftPreview(plan);
        }
      } else if (tool === 'village') {
        if (e.pointerType === 'mouse' || isDraggingVillageRef.current) {
          const pt = raycastTerrain(e.clientX, e.clientY);
          if (pt) pushVillagePreview(pt.x, pt.z);
        }
      } else if (tool === 'erase' && e.pointerType === 'mouse' && activePointersRef.current.size === 0) {
        updateEraseHover(e.clientX, e.clientY);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const rec = activePointersRef.current.get(e.pointerId);
      activePointersRef.current.delete(e.pointerId);

      const moveDist = rec ? Math.hypot(e.clientX - rec.startX, e.clientY - rec.startY) : 999;

      if (wasMultiTouchRef.current) {
        if (activePointersRef.current.size === 0) {
          wasMultiTouchRef.current = false;
        }
        return;
      }

      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const state = useUiStore.getState();
      const tool = state.activeTool;

      if (tool === 'piste' && isCarvingRef.current) {
        isCarvingRef.current = false;
        const pts = pisteRawRef.current;
        pisteRawRef.current = [];
        const simplified = simplifyControlPoints(pts, 28);
        const evaluation = evaluatePiste(simplified, state.pisteWidth);
        setPistePreview(null);
        state.setBuildPreview(null);

        if (evaluation.valid) {
          const name = pickNextPisteName(evaluation.grade, state.snapshot.pistes);
          const piste = createPisteFromEvaluation(
            evaluation,
            makeEntityId('piste'),
            name,
            state.pisteWidth,
            state.snapshot.day,
          );
          state.addPiste(piste);
        } else if (moveDist >= TAP_SLOP_PX) {
          state.showToast(evaluation.reason ?? 'Invalid piste line.', 'warn');
        }
      } else if (tool === 'lift' && isDraggingLiftRef.current && liftAnchorRef.current) {
        isDraggingLiftRef.current = false;
        // If user dragged > 28m, commit immediately on release; otherwise keep anchor for 2-tap placement!
        const pt = raycastTerrain(e.clientX, e.clientY);
        if (pt) {
          const groundDrag = Math.hypot(
            pt.x - liftAnchorRef.current.x,
            pt.z - liftAnchorRef.current.z,
          );
          if (moveDist >= 24 && groundDrag >= 35) {
            const plan = planLift(
              state.selectedLiftType,
              liftAnchorRef.current,
              pt,
              state.snapshot.unlockedPerks,
            );
            liftAnchorRef.current = null;
            setLiftFirstPoint(null);
            setLiftPreview(null);
            state.setBuildPreview(null);
            if (plan.valid) {
              const name = pickNextLiftName(plan.type, state.snapshot.lifts);
              const lift = createLiftFromPlan(
                plan,
                makeEntityId('lift'),
                name,
                state.snapshot.day,
              );
              state.addLift(lift);
            } else {
              state.showToast(plan.reason ?? 'Invalid lift line.', 'warn');
            }
          }
        }
      } else if (tool === 'village' && isDraggingVillageRef.current) {
        isDraggingVillageRef.current = false;
        const pt = raycastTerrain(e.clientX, e.clientY);
        if (pt) {
          const check = validateBuildingPlacement(
            state.selectedBuildingType,
            pt.x,
            pt.z,
            state.buildingRotationY,
            state.snapshot.buildings,
            state.snapshot.lifts,
          );
          if (check.valid) {
            const name = pickNextBuildingName(
              state.selectedBuildingType,
              state.snapshot.buildings,
            );
            const bld = createBuilding(
              state.selectedBuildingType,
              makeEntityId('bld'),
              name,
              pt.x,
              pt.z,
              state.buildingRotationY,
              state.snapshot.day,
            );
            state.addBuilding(bld);
          } else {
            state.showToast(check.reason ?? 'Cannot place building here.', 'warn');
          }
        }
      } else if (tool === 'select' && moveDist < TAP_SLOP_PX) {
        const picked = pickEntityAt(e.clientX, e.clientY);
        state.setSelectedEntity(picked);
      } else if (tool === 'erase' && moveDist < TAP_SLOP_PX) {
        const picked = pickEntityAt(e.clientX, e.clientY);
        if (picked) {
          state.deleteEntity(picked);
          state.setHoveredEraseEntity(null);
          state.setBuildPreview(null);
        }
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      activePointersRef.current.delete(e.pointerId);
      if (activePointersRef.current.size === 0) {
        wasMultiTouchRef.current = false;
      }
      cancelActiveGesture();
    };

    const onWheel = () => {
      transitionRef.current.active = false;
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerCancel);
    dom.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerCancel);
      dom.removeEventListener('wheel', onWheel);
    };
  }, [
    gl,
    raycastTerrain,
    pickEntityAt,
    pushPistePreview,
    pushLiftPreview,
    pushVillagePreview,
    updateEraseHover,
  ]);

  // Desktop keyboard shortcuts (WASD/Arrows pan, Q/E yaw, R rotate building, 1-4 presets, Esc select/cancel).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      const key = e.key.toLowerCase();
      if (key === '1') {
        triggerCameraPreset('village');
        return;
      }
      if (key === '2') {
        triggerCameraPreset('mid_station');
        return;
      }
      if (key === '3') {
        triggerCameraPreset('summit');
        return;
      }
      if (key === '4') {
        triggerCameraPreset('overview');
        return;
      }
      if (key === 'r' && useUiStore.getState().activeTool === 'village') {
        rotateBuildingPreview(Math.PI / 4);
        return;
      }
      if (key === 'escape') {
        if (liftAnchorRef.current) {
          liftAnchorRef.current = null;
          setLiftFirstPoint(null);
          setLiftPreview(null);
          useUiStore.getState().setBuildPreview(null);
        } else if (useUiStore.getState().activeTool !== 'select') {
          setActiveTool('select');
        } else {
          useUiStore.getState().setSelectedEntity(null);
        }
        return;
      }

      if (
        key === 'w' ||
        key === 'a' ||
        key === 's' ||
        key === 'd' ||
        key === 'q' ||
        key === 'e' ||
        key === 'arrowup' ||
        key === 'arrowdown' ||
        key === 'arrowleft' ||
        key === 'arrowright'
      ) {
        transitionRef.current.active = false;
        keysRef.current.add(key);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.key.toLowerCase());
    };

    const onBlur = () => {
      keysRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [triggerCameraPreset, setActiveTool, rotateBuildingPreview]);

  useFrame((_, rawDelta) => {
    const controls = controlsRef.current;
    if (!controls) return;
    const dt = Math.min(rawDelta, 0.05);

    if (transitionRef.current.active) {
      const alpha = 1 - Math.exp(-dt * 5.2);
      camera.position.lerp(transitionRef.current.pos, alpha);
      controls.target.lerp(transitionRef.current.target, alpha);

      if (
        camera.position.distanceToSquared(transitionRef.current.pos) < 0.25 &&
        controls.target.distanceToSquared(transitionRef.current.target) < 0.25
      ) {
        camera.position.copy(transitionRef.current.pos);
        controls.target.copy(transitionRef.current.target);
        transitionRef.current.active = false;
      }
    }

    const keys = keysRef.current;
    if (keys.size > 0) {
      const dist = camera.position.distanceTo(controls.target);
      const panSpeed = Math.max(58, dist * 0.62) * dt;
      const move = tmpMove.current.set(0, 0, 0);

      camera.getWorldDirection(tmpForward.current);
      tmpForward.current.y = 0;
      if (tmpForward.current.lengthSq() > 1e-6) {
        tmpForward.current.normalize();
      } else {
        tmpForward.current.set(0, 0, -1);
      }
      tmpRight.current.crossVectors(tmpForward.current, upVec.current).normalize();

      if (keys.has('w') || keys.has('arrowup')) move.add(tmpForward.current);
      if (keys.has('s') || keys.has('arrowdown')) move.sub(tmpForward.current);
      if (keys.has('d') || keys.has('arrowright')) move.add(tmpRight.current);
      if (keys.has('a') || keys.has('arrowleft')) move.sub(tmpRight.current);

      if (move.lengthSq() > 0) {
        move.normalize().multiplyScalar(panSpeed);
        camera.position.add(move);
        controls.target.add(move);
      }

      const yawDir = (keys.has('q') ? 1 : 0) - (keys.has('e') ? 1 : 0);
      if (yawDir !== 0) {
        const angle = yawDir * 1.15 * dt;
        tmpOffset.current.copy(camera.position).sub(controls.target);
        tmpOffset.current.applyAxisAngle(upVec.current, angle);
        camera.position.copy(controls.target).add(tmpOffset.current);
      }
    }

    controls.target.x = THREE.MathUtils.clamp(controls.target.x, -PAN_BOUNDS, PAN_BOUNDS);
    controls.target.z = THREE.MathUtils.clamp(controls.target.z, -PAN_BOUNDS, PAN_BOUNDS);

    const minTargetY = getHeight(controls.target.x, controls.target.z) - 8;
    if (controls.target.y < minTargetY) {
      controls.target.y = minTargetY;
    }

    const cx = THREE.MathUtils.clamp(camera.position.x, -1500, 1500);
    const cz = THREE.MathUtils.clamp(camera.position.z, -1500, 1500);
    const terrainFloor = getHeight(
      THREE.MathUtils.clamp(cx, -(TERRAIN_HALF - 10), TERRAIN_HALF - 10),
      THREE.MathUtils.clamp(cz, -(TERRAIN_HALF - 10), TERRAIN_HALF - 10),
    );
    const minCamY = terrainFloor + 8;
    if (camera.position.y < minCamY) {
      camera.position.y = minCamY;
    }

    controls.update();
  });

  // Ensure LiftType stays referenced cleanly for TS.
  const _previewLiftType: LiftType | undefined = liftPreview?.type;
  void _previewLiftType;

  return (
    <>
      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableDamping
        dampingFactor={0.08}
        screenSpacePanning={false}
        minDistance={45}
        maxDistance={1850}
        minPolarAngle={0.18}
        maxPolarAngle={Math.PI * 0.47}
        mouseButtons={{
          LEFT: THREE.MOUSE.PAN,
          MIDDLE: THREE.MOUSE.DOLLY,
          RIGHT: THREE.MOUSE.ROTATE,
        }}
        touches={{
          ONE: THREE.TOUCH.ROTATE,
          TWO: THREE.TOUCH.DOLLY_PAN,
        }}
      />

      {pistePreview && (
        <PistePreviewMesh evaluation={pistePreview} width={pisteWidth} />
      )}

      {(liftPreview || liftFirstPoint) && (
        <LiftPreviewMesh plan={liftPreview} firstPoint={liftFirstPoint} />
      )}

      {activeTool === 'village' && villageGhost && (
        <ChaletModel
          type={selectedBuildingType}
          x={villageGhost.x}
          z={villageGhost.z}
          rotationY={buildingRotationY}
          ghostState={villageGhost.valid ? 'valid' : 'invalid'}
        />
      )}
    </>
  );
}
