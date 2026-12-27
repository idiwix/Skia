import { OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { type ComponentRef, useEffect, useRef } from 'react';
import * as THREE from 'three';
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
import type { CameraPreset } from '../types';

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

/**
 * Phase 1 Camera Rig (BuildController).
 * Handles desktop OrbitControls + WASD/Arrow/Q/E navigation, smooth preset transitions,
 * and responsive touch pinch-zoom / 2-finger pan / orbit.
 */
export function BuildController() {
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const { camera, gl } = useThree();

  const cameraPreset = useUiStore((s) => s.cameraPreset);
  const cameraTransitionNonce = useUiStore((s) => s.cameraTransitionNonce);
  const triggerCameraPreset = useUiStore((s) => s.triggerCameraPreset);
  const setActiveTool = useUiStore((s) => s.setActiveTool);

  const transitionRef = useRef<{
    active: boolean;
    pos: THREE.Vector3;
    target: THREE.Vector3;
  }>({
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

  // Start smooth transition whenever a preset button or hotkey is triggered.
  useEffect(() => {
    if (cameraTransitionNonce === 0) return;
    const pose = getPresetPose(cameraPreset);
    transitionRef.current.pos.copy(pose.pos);
    transitionRef.current.target.copy(pose.target);
    transitionRef.current.active = true;
  }, [cameraPreset, cameraTransitionNonce]);

  // Cancel active camera transition on direct user pointer or wheel input.
  useEffect(() => {
    const dom = gl.domElement;
    const cancel = () => {
      transitionRef.current.active = false;
    };
    dom.addEventListener('pointerdown', cancel, { passive: true });
    dom.addEventListener('wheel', cancel, { passive: true });
    return () => {
      dom.removeEventListener('pointerdown', cancel);
      dom.removeEventListener('wheel', cancel);
    };
  }, [gl]);

  // Desktop keyboard shortcuts (WASD/Arrows pan, Q/E yaw orbit, 1-4 presets, Esc select).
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
      if (key === 'escape') {
        setActiveTool('select');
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
  }, [triggerCameraPreset, setActiveTool]);

  useFrame((_, rawDelta) => {
    const controls = controlsRef.current;
    if (!controls) return;
    const dt = Math.min(rawDelta, 0.05);

    // 1. Smooth camera preset transition.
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

    // 2. Desktop keyboard pan & yaw orbit.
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

    // 3. Keep target inside mountain bounds and camera safely above terrain.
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

  return (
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
  );
}
