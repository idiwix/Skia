import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import {
  BUILDING_CATALOG,
  computeBuildingFootprintElevations,
} from '../data/buildings';
import { useUiStore } from '../store/uiStore';
import type { BuildingType } from '../types';
import {
  type BuildingAssetType,
  type VillageBuildingResources,
  createVillageBuildingResources,
} from './assets/buildVillageAssets';

export interface ChaletModelProps {
  type: BuildingType;
  x: number;
  z: number;
  rotationY: number;
  ghostState?: 'valid' | 'invalid';
  isSelected?: boolean;
  isEraseHover?: boolean;
  entityId?: string;
}

const VILLAGE_LOD_SQ = 380 * 380;
const CAM_MOVE_SQ = 15 * 15;

const ROOF_PITCH_BY_TYPE: Record<BuildingAssetType, number> = {
  cafe: 3.4,
  rental: 3.3,
  lodging: 4.5,
  esf_school: 3.3,
  depot: 2.9,
  patrol_hut: 3.1,
};

interface FarChaletShellResources {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  dispose: () => void;
}

interface CachedBuildingEntry {
  resources: VillageBuildingResources;
  farShell: FarChaletShellResources;
  refs: number;
  disposeTimer: ReturnType<typeof setTimeout> | null;
}

/**
 * Lightweight 46-triangle vertex-colored Savoyard chalet shell for >380m distances:
 * timber walls (12) + front/back gables (2) + pitched slate roof (12) + snow cap (8) + accent fascia (12).
 */
function buildFarChaletShell(type: BuildingAssetType): FarChaletShellResources {
  const spec = BUILDING_CATALOG[type];
  const w = spec.width;
  const d = spec.depth;
  const wallH = spec.wallHeight;
  const pitchH = ROOF_PITCH_BY_TYPE[type];
  const isDepot = type === 'depot';

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const tmpColor = new THREE.Color();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const faceNorm = new THREE.Vector3();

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
    colorHex: string,
  ) => {
    tmpColor.set(colorHex);
    ab.set(bx - ax, by - ay, bz - az);
    ac.set(cx - ax, cy - ay, cz - az);
    faceNorm.crossVectors(ab, ac).normalize();

    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(
      faceNorm.x,
      faceNorm.y,
      faceNorm.z,
      faceNorm.x,
      faceNorm.y,
      faceNorm.z,
      faceNorm.x,
      faceNorm.y,
      faceNorm.z,
    );
    colors.push(
      tmpColor.r,
      tmpColor.g,
      tmpColor.b,
      tmpColor.r,
      tmpColor.g,
      tmpColor.b,
      tmpColor.r,
      tmpColor.g,
      tmpColor.b,
    );
  };

  const pushQuad = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
    colorHex: string,
  ) => {
    pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, colorHex);
    pushTri(ax, ay, az, cx, cy, cz, dx, dy, dz, colorHex);
  };

  const pushBox = (
    bw: number,
    bh: number,
    bd: number,
    ox: number,
    oy: number,
    oz: number,
    colorHex: string,
  ) => {
    const raw = new THREE.BoxGeometry(bw, bh, bd);
    raw.translate(ox, oy, oz);
    const nonIdx = raw.toNonIndexed();
    raw.dispose();
    const pos = nonIdx.getAttribute('position');
    const norm = nonIdx.getAttribute('normal');
    tmpColor.set(colorHex);
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
    nonIdx.dispose();
  };

  const wallCol = isDepot ? '#64748b' : '#855836';
  const gableCol = isDepot ? '#475569' : '#734b2c';
  const slateCol = '#3b4859';
  const snowCol = '#eef5fb';

  // 1. Timber/stone walls box (12 tris)
  pushBox(w, wallH, d, 0, wallH * 0.5, 0, wallCol);

  // 2. Front (+Z) & back (-Z) triangular gables (2 tris)
  const hw = w * 0.5;
  const hd = d * 0.5;
  pushTri(-hw, wallH, hd, hw, wallH, hd, 0, wallH + pitchH, hd, gableCol);
  pushTri(hw, wallH, -hd, -hw, wallH, -hd, 0, wallH + pitchH, -hd, gableCol);

  // 3. Pitched dark-slate gable roof (12 tris: 2 top slopes + 2 soffit undersides + 2 eave lips)
  const overX = 1.35;
  const overZ = 1.25;
  const rx = hw + overX;
  const rz = hd + overZ;
  const slopeDrop = (overX / hw) * pitchH;
  const eaveY = wallH - slopeDrop;
  const ridgeY = wallH + pitchH + 0.16;
  const slateThick = 0.28;

  // Left top slope (-X to ridge)
  pushQuad(-rx, eaveY + slateThick, rz, 0, ridgeY + slateThick, rz, 0, ridgeY + slateThick, -rz, -rx, eaveY + slateThick, -rz, slateCol);
  // Right top slope (ridge to +X)
  pushQuad(0, ridgeY + slateThick, rz, rx, eaveY + slateThick, rz, rx, eaveY + slateThick, -rz, 0, ridgeY + slateThick, -rz, slateCol);
  // Left underside soffit
  pushQuad(-rx, eaveY, -rz, 0, ridgeY, -rz, 0, ridgeY, rz, -rx, eaveY, rz, slateCol);
  // Right underside soffit
  pushQuad(0, ridgeY, -rz, rx, eaveY, -rz, rx, eaveY, rz, 0, ridgeY, rz, slateCol);
  // Left & right eave lips
  pushQuad(-rx, eaveY, rz, -rx, eaveY + slateThick, rz, -rx, eaveY + slateThick, -rz, -rx, eaveY, -rz, slateCol);
  pushQuad(rx, eaveY, -rz, rx, eaveY + slateThick, -rz, rx, eaveY + slateThick, rz, rx, eaveY, rz, slateCol);

  // 4. Snow roof cap (8 tris: 2 top snow slopes + 2 snow eave edges)
  const snowRx = rx * 0.96;
  const snowRz = rz * 0.96;
  const snowBaseY = eaveY + slateThick;
  const snowRidgeY = ridgeY + slateThick;
  const snowThick = 0.24;

  pushQuad(-snowRx, snowBaseY + snowThick, snowRz, 0, snowRidgeY + snowThick, snowRz, 0, snowRidgeY + snowThick, -snowRz, -snowRx, snowBaseY + snowThick, -snowRz, snowCol);
  pushQuad(0, snowRidgeY + snowThick, snowRz, snowRx, snowBaseY + snowThick, snowRz, snowRx, snowBaseY + snowThick, -snowRz, 0, snowRidgeY + snowThick, -snowRz, snowCol);
  pushQuad(-snowRx, snowBaseY, snowRz, -snowRx, snowBaseY + snowThick, snowRz, -snowRx, snowBaseY + snowThick, -snowRz, -snowRx, snowBaseY, -snowRz, snowCol);
  pushQuad(snowRx, snowBaseY, -snowRz, snowRx, snowBaseY + snowThick, -snowRz, snowRx, snowBaseY + snowThick, snowRz, snowRx, snowBaseY, snowRz, snowCol);

  // 5. Accent fascia strip on +Z facade (12 tris)
  pushBox(
    w * 0.56,
    Math.min(1.05, wallH * 0.16),
    0.34,
    0,
    wallH * 0.62,
    hd + 0.18,
    spec.accentColor,
  );

  const geometry = new THREE.BufferGeometry();
  geometry.name = `far-chalet-${type}`;
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const material = new THREE.MeshStandardMaterial({
    name: `far-chalet-mat-${type}`,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02,
  });

  let disposed = false;
  return {
    geometry,
    material,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      geometry.dispose();
      material.dispose();
    },
  };
}

const buildingResourceCache = new Map<BuildingAssetType, CachedBuildingEntry>();

function getOrCreateBuildingEntry(
  type: BuildingAssetType,
): CachedBuildingEntry {
  let entry = buildingResourceCache.get(type);
  if (!entry) {
    entry = {
      resources: createVillageBuildingResources(type),
      farShell: buildFarChaletShell(type),
      refs: 0,
      disposeTimer: null,
    };
    buildingResourceCache.set(type, entry);
  }
  return entry;
}

function acquireBuildingResources(
  type: BuildingAssetType,
): CachedBuildingEntry {
  const entry = getOrCreateBuildingEntry(type);
  if (entry.disposeTimer !== null) {
    clearTimeout(entry.disposeTimer);
    entry.disposeTimer = null;
  }
  entry.refs += 1;
  return entry;
}

function releaseBuildingResources(type: BuildingAssetType): void {
  const entry = buildingResourceCache.get(type);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs === 0 && entry.disposeTimer === null) {
    entry.disposeTimer = setTimeout(() => {
      const current = buildingResourceCache.get(type);
      if (current && current.refs <= 0) {
        current.resources.dispose();
        current.farShell.dispose();
        buildingResourceCache.delete(type);
      }
    }, 0);
  }
}

/**
 * Procedural Savoyard Alpine chalet renderer supporting all 6 building types
 * with an auto-leveled stone foundation skirt computed from rotated footprint corners.
 */
export function ChaletModel({
  type,
  x,
  z,
  rotationY,
  ghostState,
  isSelected = false,
  isEraseHover = false,
  entityId,
}: ChaletModelProps) {
  const spec = BUILDING_CATALOG[type];

  const entry = useMemo(() => getOrCreateBuildingEntry(type), [type]);
  const { resources, farShell } = entry;

  useEffect(() => {
    acquireBuildingResources(type);
    return () => {
      releaseBuildingResources(type);
    };
  }, [type]);

  const elev = useMemo(
    () => computeBuildingFootprintElevations(type, x, z, rotationY),
    [type, x, z, rotationY],
  );

  const isGhost = ghostState !== undefined;
  const ghostColor = ghostState === 'invalid' ? '#ef4444' : '#38bdf8';

  const nearDetailRef = useRef<THREE.Group>(null);
  const farShellRef = useRef<THREE.Mesh>(null);
  const lastCamRef = useRef(new THREE.Vector3(Infinity, Infinity, Infinity));

  useEffect(() => {
    lastCamRef.current.set(Infinity, Infinity, Infinity);
  }, [x, z, isGhost]);

  useFrame(({ camera }) => {
    if (isGhost) return;
    const nearGroup = nearDetailRef.current;
    const farMesh = farShellRef.current;
    if (!nearGroup || !farMesh) return;

    if (camera.position.distanceToSquared(lastCamRef.current) <= CAM_MOVE_SQ) {
      return;
    }
    lastCamRef.current.copy(camera.position);

    const dx = x - camera.position.x;
    const dy = elev.padY - camera.position.y;
    const dz = z - camera.position.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    const isNear = distSq <= VILLAGE_LOD_SQ;
    nearGroup.visible = isNear;
    farMesh.visible = !isNear;
  });

  const ghostMaterial = useMemo(() => {
    if (!isGhost) return null;
    return new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      roughness: 0.55,
    });
  }, [isGhost]);

  useEffect(() => {
    if (ghostMaterial) {
      ghostMaterial.color.set(ghostColor);
    }
  }, [ghostMaterial, ghostColor]);

  useEffect(() => {
    return () => {
      ghostMaterial?.dispose();
    };
  }, [ghostMaterial]);

  const foundationTopY = 0;
  const foundationBottomY = Math.min(-2.2, elev.minCornerY - elev.padY - 2.2);
  const foundationH = foundationTopY - foundationBottomY;

  const userData = entityId
    ? { entityKind: 'building', entityId }
    : undefined;

  const hasGlass = resources.glassGeometry.attributes.position.count > 0;
  const hasEmissive = resources.emissiveGeometry.attributes.position.count > 0;

  return (
    <group
      position={[x, elev.padY, z]}
      rotation={[0, rotationY, 0]}
      userData={userData}
    >
      {isGhost && ghostMaterial ? (
        <>
          <mesh
            geometry={resources.plinthGeometry}
            material={ghostMaterial}
            scale={[1, foundationH, 1]}
          />
          <mesh
            geometry={resources.structureGeometry}
            material={ghostMaterial}
          />
        </>
      ) : (
        <>
          <mesh
            geometry={resources.plinthGeometry}
            material={resources.plinthMaterial}
            scale={[1, foundationH, 1]}
            castShadow
            receiveShadow
          />
          <group ref={nearDetailRef}>
            <mesh
              geometry={resources.structureGeometry}
              material={resources.structureMaterial}
              castShadow
              receiveShadow
            />
            {hasGlass && (
              <mesh
                geometry={resources.glassGeometry}
                material={resources.glassMaterial}
              />
            )}
            {hasEmissive && (
              <mesh
                geometry={resources.emissiveGeometry}
                material={resources.emissiveMaterial}
              />
            )}
          </group>
          <mesh
            ref={farShellRef}
            visible={false}
            geometry={farShell.geometry}
            material={farShell.material}
            castShadow
            receiveShadow
          />
        </>
      )}

      {/* Ground highlight ring for selection, erase hover, or ghost preview */}
      {(isSelected || isEraseHover || isGhost) && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.45, 0]}>
          <ringGeometry
            args={[spec.footprintRadius * 0.9, spec.footprintRadius * 1.03, 36]}
          />
          <meshBasicMaterial
            color={
              isEraseHover
                ? '#ef4444'
                : isGhost
                  ? ghostColor
                  : '#38bdf8'
            }
            side={THREE.DoubleSide}
            transparent
            opacity={0.85}
          />
        </mesh>
      )}
    </group>
  );
}

export function VillageBuildings() {
  const buildings = useUiStore((s) => s.snapshot.buildings);
  const selectedEntity = useUiStore((s) => s.selectedEntity);
  const hoveredEraseEntity = useUiStore((s) => s.hoveredEraseEntity);

  return (
    <group name="village-buildings">
      {buildings.map((b) => (
        <ChaletModel
          key={b.id}
          type={b.type}
          x={b.position.x}
          z={b.position.z}
          rotationY={b.rotationY}
          entityId={b.id}
          isSelected={
            selectedEntity?.kind === 'building' && selectedEntity.id === b.id
          }
          isEraseHover={
            hoveredEraseEntity?.kind === 'building' &&
            hoveredEraseEntity.id === b.id
          }
        />
      ))}
    </group>
  );
}
