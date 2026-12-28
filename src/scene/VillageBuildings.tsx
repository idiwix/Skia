import { useEffect, useMemo } from 'react';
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

interface CachedBuildingEntry {
  resources: VillageBuildingResources;
  refs: number;
  disposeTimer: ReturnType<typeof setTimeout> | null;
}

const buildingResourceCache = new Map<BuildingAssetType, CachedBuildingEntry>();

function getOrCreateBuildingResources(
  type: BuildingAssetType,
): VillageBuildingResources {
  let entry = buildingResourceCache.get(type);
  if (!entry) {
    entry = {
      resources: createVillageBuildingResources(type),
      refs: 0,
      disposeTimer: null,
    };
    buildingResourceCache.set(type, entry);
  }
  return entry.resources;
}

function acquireBuildingResources(
  type: BuildingAssetType,
): VillageBuildingResources {
  let entry = buildingResourceCache.get(type);
  if (!entry) {
    entry = {
      resources: createVillageBuildingResources(type),
      refs: 0,
      disposeTimer: null,
    };
    buildingResourceCache.set(type, entry);
  }
  if (entry.disposeTimer !== null) {
    clearTimeout(entry.disposeTimer);
    entry.disposeTimer = null;
  }
  entry.refs += 1;
  return entry.resources;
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

  const resources = useMemo(() => getOrCreateBuildingResources(type), [type]);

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
