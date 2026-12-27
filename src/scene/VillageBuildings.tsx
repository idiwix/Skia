import { useMemo } from 'react';
import * as THREE from 'three';
import {
  BUILDING_CATALOG,
  computeBuildingFootprintElevations,
} from '../data/buildings';
import { useUiStore } from '../store/uiStore';
import type { BuildingType } from '../types';
import { createChaletTextureSet } from './textures';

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
  const textures = useMemo(() => createChaletTextureSet(), []);

  const elev = useMemo(
    () => computeBuildingFootprintElevations(type, x, z, rotationY),
    [type, x, z, rotationY],
  );

  const isGhost = ghostState !== undefined;
  const ghostColor = ghostState === 'invalid' ? '#ef4444' : '#38bdf8';

  const w = spec.width;
  const d = spec.depth;
  const wallH = spec.wallHeight;
  const foundationTopY = 0;
  const foundationBottomY = Math.min(-2.2, elev.minCornerY - elev.padY - 2.2);
  const foundationH = foundationTopY - foundationBottomY;
  const foundationCenterY = foundationBottomY + foundationH * 0.5;

  const roofPitchH = type === 'lodging' ? 4.4 : type === 'depot' ? 2.8 : 3.4;
  const roofOverhangX = 1.25;
  const roofOverhangZ = 1.1;
  const slopeRun = w * 0.5 + roofOverhangX;
  const slopeLen = Math.hypot(slopeRun, roofPitchH);
  const slopeAngle = Math.atan2(roofPitchH, slopeRun);

  const userData = entityId
    ? { entityKind: 'building', entityId }
    : undefined;

  const ghostMatProps = isGhost
    ? {
        color: ghostColor,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      }
    : {};

  return (
    <group
      position={[x, elev.padY, z]}
      rotation={[0, rotationY, 0]}
      userData={userData}
    >
      {/* Auto-leveled granite foundation skirt sunk below lowest terrain corner */}
      <mesh
        position={[0, foundationCenterY, 0]}
        castShadow={!isGhost}
        receiveShadow={!isGhost}
      >
        <boxGeometry args={[w + 0.8, foundationH, d + 0.8]} />
        {isGhost ? (
          <meshStandardMaterial {...ghostMatProps} roughness={0.6} />
        ) : (
          <meshStandardMaterial
            map={textures.stoneMap}
            color="#d8dee6"
            roughness={0.92}
          />
        )}
      </mesh>

      {/* Main timber body */}
      <mesh
        position={[0, wallH * 0.5, 0]}
        castShadow={!isGhost}
        receiveShadow={!isGhost}
      >
        <boxGeometry args={[w, wallH, d]} />
        {isGhost ? (
          <meshStandardMaterial {...ghostMatProps} roughness={0.5} />
        ) : (
          <meshStandardMaterial
            map={textures.timberMap}
            color={type === 'depot' ? '#cbd5e1' : '#f5ece1'}
            roughness={0.86}
          />
        )}
      </mesh>

      {/* Pitched slate roof slopes with crisp snow caps */}
      {[-1, 1].map((side) => (
        <group
          key={side}
          position={[side * (slopeRun * 0.5 - 0.08), wallH + roofPitchH * 0.5, 0]}
          rotation={[0, 0, -side * slopeAngle]}
        >
          <mesh castShadow={!isGhost} receiveShadow={!isGhost}>
            <boxGeometry args={[slopeLen, 0.34, d + roofOverhangZ * 2]} />
            {isGhost ? (
              <meshStandardMaterial {...ghostMatProps} roughness={0.5} />
            ) : (
              <meshStandardMaterial
                map={textures.slateMap}
                color="#94a3b8"
                roughness={0.8}
              />
            )}
          </mesh>
          {/* Snow blanket cap */}
          {!isGhost && (
            <mesh position={[0, 0.25, 0]} receiveShadow>
              <boxGeometry args={[slopeLen * 0.98, 0.22, d + roofOverhangZ * 1.9]} />
              <meshStandardMaterial color="#f1f7fd" roughness={0.68} />
            </mesh>
          )}
        </group>
      ))}

      {/* Gable end attic fill triangles (approx ridge beam) */}
      <mesh position={[0, wallH + roofPitchH * 0.36, 0]} castShadow={!isGhost}>
        <boxGeometry args={[w * 0.52, roofPitchH * 0.68, d - 0.1]} />
        {isGhost ? (
          <meshStandardMaterial {...ghostMatProps} />
        ) : (
          <meshStandardMaterial
            map={textures.timberMap}
            color={type === 'depot' ? '#94a3b8' : '#e7d7c5'}
            roughness={0.86}
          />
        )}
      </mesh>

      {/* Warm emissive windows along front/back walls */}
      {!isGhost && (
        <>
          {[-1, 1].map((dirZ) =>
            [-0.28, 0.28].map((fx) => (
              <mesh
                key={`w-${dirZ}-${fx}`}
                position={[
                  fx * w,
                  type === 'lodging' ? 4.2 : 3.2,
                  dirZ * (d * 0.5 + 0.06),
                ]}
                rotation={[0, dirZ > 0 ? 0 : Math.PI, 0]}
              >
                <planeGeometry args={[2.1, 1.5]} />
                <meshStandardMaterial
                  color="#fef3c7"
                  emissive="#fbbf24"
                  emissiveIntensity={0.85}
                  roughness={0.25}
                />
              </mesh>
            )),
          )}
          {type === 'lodging' &&
            [-1, 1].map((dirZ) =>
              [-0.32, 0, 0.32].map((fx) => (
                <mesh
                  key={`wu-${dirZ}-${fx}`}
                  position={[fx * w, 8.2, dirZ * (d * 0.5 + 0.06)]}
                  rotation={[0, dirZ > 0 ? 0 : Math.PI, 0]}
                >
                  <planeGeometry args={[2.0, 1.5]} />
                  <meshStandardMaterial
                    color="#fef3c7"
                    emissive="#f59e0b"
                    emissiveIntensity={0.85}
                    roughness={0.25}
                  />
                </mesh>
              )),
            )}
        </>
      )}

      {/* === Distinct architectural silhouettes per building type === */}

      {/* Altitude Café: sunny timber terrace + amber striped awning + stone chimney */}
      {type === 'cafe' && !isGhost && (
        <group>
          <mesh position={[0, 0.28, d * 0.5 + 3.2]} castShadow receiveShadow>
            <boxGeometry args={[w + 1.2, 0.56, 6.2]} />
            <meshStandardMaterial map={textures.timberMap} color="#c69c6d" roughness={0.82} />
          </mesh>
          <mesh position={[0, 3.8, d * 0.5 + 1.8]} rotation={[0.28, 0, 0]} castShadow>
            <boxGeometry args={[w - 1.2, 0.2, 3.8]} />
            <meshStandardMaterial color="#d97706" roughness={0.62} />
          </mesh>
          <mesh position={[w * 0.28, wallH + 2.8, -d * 0.18]} castShadow>
            <boxGeometry args={[1.4, 4.4, 1.4]} />
            <meshStandardMaterial map={textures.stoneMap} roughness={0.9} />
          </mesh>
        </group>
      )}

      {/* Ski Rental: sky-blue fascia sign + exterior ski rack */}
      {type === 'rental' && !isGhost && (
        <group>
          <mesh position={[0, 4.4, d * 0.5 + 0.22]}>
            <boxGeometry args={[w * 0.72, 1.1, 0.35]} />
            <meshStandardMaterial color="#0284c7" roughness={0.42} />
          </mesh>
          <mesh position={[0, 1.4, d * 0.5 + 2.2]} castShadow>
            <boxGeometry args={[6.4, 0.25, 0.7]} />
            <meshStandardMaterial color="#334155" metalness={0.5} roughness={0.5} />
          </mesh>
          {[-2.2, -1.3, -0.4, 0.5, 1.4, 2.3].map((ox, i) => (
            <mesh
              key={ox}
              position={[ox, 1.9, d * 0.5 + 2.25]}
              rotation={[-0.22, 0, 0]}
            >
              <boxGeometry args={[0.18, 2.0, 0.08]} />
              <meshStandardMaterial
                color={i % 2 === 0 ? '#ef4444' : '#38bdf8'}
                roughness={0.38}
              />
            </mesh>
          ))}
        </group>
      )}

      {/* Chalet Hotel: wrap-around timber balconies + welcoming portico */}
      {type === 'lodging' && !isGhost && (
        <group>
          <mesh position={[0, 6.2, d * 0.5 + 0.85]} castShadow>
            <boxGeometry args={[w + 0.6, 0.4, 1.8]} />
            <meshStandardMaterial map={textures.timberMap} roughness={0.85} />
          </mesh>
          <mesh position={[0, 6.85, d * 0.5 + 1.65]}>
            <boxGeometry args={[w + 0.6, 0.85, 0.16]} />
            <meshStandardMaterial color="#6b4423" roughness={0.88} />
          </mesh>
          <mesh position={[0, 0.25, d * 0.5 + 2.4]} receiveShadow>
            <boxGeometry args={[6.8, 0.5, 4.6]} />
            <meshStandardMaterial map={textures.stoneMap} roughness={0.9} />
          </mesh>
          <mesh position={[0, 3.6, d * 0.5 + 2.6]} castShadow>
            <boxGeometry args={[6.4, 0.35, 3.8]} />
            <meshStandardMaterial color="#b45309" roughness={0.6} />
          </mesh>
        </group>
      )}

      {/* ESF Ski School: iconic red banner + white disc emblem + twin slalom flags */}
      {type === 'esf_school' && !isGhost && (
        <group>
          <mesh position={[0, 3.8, d * 0.5 + 1.4]} rotation={[0.25, 0, 0]} castShadow>
            <boxGeometry args={[w - 1.4, 0.24, 3.0]} />
            <meshStandardMaterial color="#dc2626" roughness={0.5} />
          </mesh>
          <mesh position={[0, wallH + 1.2, d * 0.5 + 0.18]}>
            <boxGeometry args={[5.4, 1.5, 0.32]} />
            <meshStandardMaterial color="#dc2626" roughness={0.42} />
          </mesh>
          {[-w * 0.45, w * 0.45].map((fx) => (
            <group key={fx} position={[fx, 0, d * 0.5 + 2.8]}>
              <mesh position={[0, 2.2, 0]} castShadow>
                <cylinderGeometry args={[0.08, 0.1, 4.4, 6]} />
                <meshStandardMaterial color="#e2e8f0" roughness={0.5} />
              </mesh>
              <mesh position={[0.45, 3.9, 0]}>
                <boxGeometry args={[0.9, 0.65, 0.08]} />
                <meshStandardMaterial color="#dc2626" roughness={0.5} />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* Dameuse Garage: wide ribbed bay door + yellow/black safety lintel + beacon */}
      {type === 'depot' && !isGhost && (
        <group>
          <mesh position={[0, 2.6, d * 0.5 + 0.09]}>
            <planeGeometry args={[w * 0.68, 5.0]} />
            <meshStandardMaterial color="#334155" roughness={0.62} metalness={0.45} />
          </mesh>
          <mesh position={[0, 5.35, d * 0.5 + 0.22]}>
            <boxGeometry args={[w * 0.74, 0.55, 0.4]} />
            <meshStandardMaterial color="#eab308" roughness={0.42} />
          </mesh>
          <mesh position={[-w * 0.3, wallH + 2.2, 0]}>
            <cylinderGeometry args={[0.25, 0.25, 0.5, 10]} />
            <meshStandardMaterial
              color="#facc15"
              emissive="#f59e0b"
              emissiveIntensity={1.1}
            />
          </mesh>
        </group>
      )}

      {/* Pisteur Poste de Secours: red/white cross emblem + radio mast with beacon */}
      {type === 'patrol_hut' && !isGhost && (
        <group>
          <mesh position={[0, 4.4, d * 0.5 + 0.16]}>
            <boxGeometry args={[2.8, 2.8, 0.28]} />
            <meshStandardMaterial color="#ef4444" roughness={0.45} />
          </mesh>
          <mesh position={[0, 4.4, d * 0.5 + 0.32]}>
            <boxGeometry args={[1.8, 0.55, 0.12]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.45} />
          </mesh>
          <mesh position={[0, 4.4, d * 0.5 + 0.32]}>
            <boxGeometry args={[0.55, 1.8, 0.12]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.45} />
          </mesh>
          <mesh position={[w * 0.32, wallH + 4.4, -d * 0.2]} castShadow>
            <cylinderGeometry args={[0.07, 0.14, 7.6, 6]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.65} roughness={0.4} />
          </mesh>
          <mesh position={[w * 0.32, wallH + 8.3, -d * 0.2]}>
            <sphereGeometry args={[0.28, 10, 10]} />
            <meshStandardMaterial
              color="#ef4444"
              emissive="#ef4444"
              emissiveIntensity={1.4}
            />
          </mesh>
        </group>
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
