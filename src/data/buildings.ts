import { createPisteFromEvaluation, evaluatePiste } from '../sim/grading';
import {
  TERRAIN_HALF,
  getHeight,
  getSlopePct,
  isInVillageZone,
} from '../sim/terrain';
import type { Building, BuildingType, Lift, Piste, Vec2 } from '../types';
import { createLiftFromPlan, planLift } from './lifts';

export interface BuildingSpec {
  id: BuildingType;
  label: string;
  shortLabel: string;
  description: string;
  buildCost: number;
  dailyUpkeep: number;
  footprintRadius: number;
  width: number;
  depth: number;
  wallHeight: number;
  maxSlopePct: number;
  villageOnly: boolean;
  accentColor: string;
  namePool: string[];
}

export const BUILDING_ORDER: BuildingType[] = [
  'cafe',
  'rental',
  'lodging',
  'esf_school',
  'depot',
  'patrol_hut',
];

export const BUILDING_CATALOG: Record<BuildingType, BuildingSpec> = {
  cafe: {
    id: 'cafe',
    label: 'Altitude Café',
    shortLabel: 'Café',
    description: 'Warm Savoyard terrace serving coffee, tartiflette & vin chaud.',
    buildCost: 12000,
    dailyUpkeep: 180,
    footprintRadius: 14,
    width: 16,
    depth: 13,
    wallHeight: 7.5,
    maxSlopePct: 24,
    villageOnly: false,
    accentColor: '#d97706',
    namePool: [
      'Le Refuge du Soleil',
      'Chalet Alpin Café',
      'La Terrasse des Cimes',
      'Le Vin Chaud',
    ],
  },
  rental: {
    id: 'rental',
    label: 'Ski Rental',
    shortLabel: 'Rental',
    description: 'Village gear shop fitting skis, boots & helmets for new arrivals.',
    buildCost: 15000,
    dailyUpkeep: 210,
    footprintRadius: 15,
    width: 18,
    depth: 13,
    wallHeight: 7.2,
    maxSlopePct: 16,
    villageOnly: true,
    accentColor: '#0284c7',
    namePool: [
      'Alpes Ski Location',
      'Sport 2000 Sommet',
      'Atelier du Skieur',
      'Glisse Express',
    ],
  },
  lodging: {
    id: 'lodging',
    label: 'Chalet Hotel',
    shortLabel: 'Lodging',
    description: 'Timber-and-slate village hotel boosting resort guest capacity.',
    buildCost: 28000,
    dailyUpkeep: 340,
    footprintRadius: 19,
    width: 22,
    depth: 16,
    wallHeight: 11.5,
    maxSlopePct: 14,
    villageOnly: true,
    accentColor: '#b45309',
    namePool: [
      'Hôtel des Neiges',
      'Grand Chalet d’Or',
      'Résidence Bellevue',
      'Le Mont Blanc Lodge',
    ],
  },
  esf_school: {
    id: 'esf_school',
    label: 'ESF Ski School',
    shortLabel: 'ESF School',
    description: 'École du Ski Français hub improving skier confidence on harder runs.',
    buildCost: 18000,
    dailyUpkeep: 240,
    footprintRadius: 15,
    width: 16,
    depth: 12,
    wallHeight: 7.0,
    maxSlopePct: 22,
    villageOnly: false,
    accentColor: '#dc2626',
    namePool: [
      'ESF Front de Neige',
      'Chalet Piou-Piou',
      'École des Guides',
      'ESF Village',
    ],
  },
  depot: {
    id: 'depot',
    label: 'Dameuse Garage',
    shortLabel: 'Depot',
    description: 'Snowcat maintenance bay housing overnight piste groomers.',
    buildCost: 22000,
    dailyUpkeep: 260,
    footprintRadius: 17,
    width: 20,
    depth: 15,
    wallHeight: 8.2,
    maxSlopePct: 20,
    villageOnly: false,
    accentColor: '#eab308',
    namePool: [
      'Garage des Dameuses',
      'Dépôt Alpin Nord',
      'Atelier Damage',
      'Hangar Technique',
    ],
  },
  patrol_hut: {
    id: 'patrol_hut',
    label: 'Pisteur Poste de Secours',
    shortLabel: 'Patrol Hut',
    description: 'Ski patrol rescue & avalanche safety outpost for steeper faces.',
    buildCost: 16000,
    dailyUpkeep: 200,
    footprintRadius: 12,
    width: 12,
    depth: 10,
    wallHeight: 6.4,
    maxSlopePct: 28,
    villageOnly: false,
    accentColor: '#ef4444',
    namePool: [
      'Poste de Secours Central',
      'Refuge des Pisteurs',
      'Vigie Sommet',
      'Secours Combe Est',
    ],
  },
};

export interface FootprintElevations {
  centerY: number;
  padY: number;
  minCornerY: number;
  maxCornerY: number;
}

/**
 * Samples center, 4 edges, and 4 rotated corners matching Three.js right-handed
 * Y-axis rotation (`x' = x*cos + z*sin`, `z' = -x*sin + z*cos`) so foundation
 * skirts never float on sloped Alpine terrain.
 */
export function computeBuildingFootprintElevations(
  type: BuildingType,
  x: number,
  z: number,
  rotationY: number,
): FootprintElevations {
  const spec = BUILDING_CATALOG[type];
  const hw = spec.width * 0.52;
  const hd = spec.depth * 0.52;
  const cosR = Math.cos(rotationY);
  const sinR = Math.sin(rotationY);

  const offsets: [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
    [0, -hd],
    [0, hd],
    [-hw, 0],
    [hw, 0],
  ];

  const centerY = getHeight(x, z);
  let minY = centerY;
  let maxY = centerY;

  for (let i = 0; i < offsets.length; i++) {
    const [lx, lz] = offsets[i];
    const wx = x + lx * cosR + lz * sinR;
    const wz = z - lx * sinR + lz * cosR;
    const wy = getHeight(wx, wz);
    if (wy < minY) minY = wy;
    if (wy > maxY) maxY = wy;
  }

  return {
    centerY,
    padY: Math.max(centerY, maxY - 0.15),
    minCornerY: minY,
    maxCornerY: maxY,
  };
}

export interface BuildingValidation {
  valid: boolean;
  reason?: string;
  slopePct: number;
  padY: number;
  minCornerY: number;
}

export function validateBuildingPlacement(
  type: BuildingType,
  x: number,
  z: number,
  rotationY: number,
  existingBuildings: Building[],
  existingLifts: Lift[],
): BuildingValidation {
  const spec = BUILDING_CATALOG[type];
  const elev = computeBuildingFootprintElevations(type, x, z, rotationY);
  const slopePct = getSlopePct(x, z);
  const bound = TERRAIN_HALF - 45;

  let valid = true;
  let reason: string | undefined;

  if (Math.abs(x) > bound || Math.abs(z) > bound) {
    valid = false;
    reason = 'Stay inside the resort boundary.';
  } else if (spec.villageOnly && !isInVillageZone(x, z)) {
    valid = false;
    reason = 'Place inside the leveled front de neige village plateau.';
  } else if (slopePct > spec.maxSlopePct) {
    valid = false;
    reason = `Too steep (${Math.round(slopePct)}% / max ${spec.maxSlopePct}%).`;
  } else {
    for (let i = 0; i < existingBuildings.length; i++) {
      const other = existingBuildings[i];
      const minDist = spec.footprintRadius + other.footprintRadius - 1.5;
      if (Math.hypot(x - other.position.x, z - other.position.z) < minDist) {
        valid = false;
        reason = `Too close to ${other.name}.`;
        break;
      }
    }
  }

  if (valid) {
    for (let i = 0; i < existingLifts.length; i++) {
      const lift = existingLifts[i];
      const stationClear = spec.footprintRadius + 13;
      if (
        Math.hypot(x - lift.basePos.x, z - lift.basePos.z) < stationClear ||
        Math.hypot(x - lift.topPos.x, z - lift.topPos.z) < stationClear
      ) {
        valid = false;
        reason = `Blocks ${lift.name} station access.`;
        break;
      }
    }
  }

  return {
    valid,
    reason,
    slopePct,
    padY: elev.padY,
    minCornerY: elev.minCornerY,
  };
}

export function pickNextBuildingName(
  type: BuildingType,
  existingBuildings: Building[],
): string {
  const pool = BUILDING_CATALOG[type].namePool;
  const used = new Set(existingBuildings.map((b) => b.name));
  for (const candidate of pool) {
    if (!used.has(candidate)) return candidate;
  }
  const idx = existingBuildings.filter((b) => b.type === type).length + 1;
  return `${BUILDING_CATALOG[type].label} ${idx}`;
}

export function createBuilding(
  type: BuildingType,
  id: string,
  name: string,
  x: number,
  z: number,
  rotationY: number,
  createdDay: number,
): Building {
  const spec = BUILDING_CATALOG[type];
  const elev = computeBuildingFootprintElevations(type, x, z, rotationY);
  return {
    id,
    type,
    name,
    position: { x, y: elev.padY, z },
    rotationY,
    footprintRadius: spec.footprintRadius,
    level: 1,
    dailyUpkeep: spec.dailyUpkeep,
    buildCost: spec.buildCost,
    createdDay,
  };
}

export interface StarterResort {
  pistes: Piste[];
  lifts: Lift[];
  buildings: Building[];
}

/**
 * Deterministic starter resort pre-placed on boot:
 * - 1 Village Café ("Le Refuge du Soleil")
 * - 1 Ski Rental ("Alpes Ski Location")
 * - 1 Starter 4-Seat Chairlift ("Télésiège des Sapins")
 * - 1 Starter Verte run ("Les Épicéas") + 1 Starter Bleue run ("Combe des Chamois")
 */
export function createStarterResort(): StarterResort {
  const buildings: Building[] = [
    createBuilding('cafe', 'bld-starter-cafe', 'Le Refuge du Soleil', -72, 458, Math.PI, 1),
    createBuilding('rental', 'bld-starter-rental', 'Alpes Ski Location', 58, 458, Math.PI, 1),
  ];

  const starterChairPlan = planLift(
    'chair_fixed',
    { x: -35, z: 396 },
    { x: -145, z: 170 },
    [],
  );
  const starterLift = createLiftFromPlan(
    starterChairPlan,
    'lift-starter-sapins',
    'Télésiège des Sapins',
    1,
  );
  const lifts: Lift[] = [starterLift];

  const vertePoints: Vec2[] = [
    { x: -145, z: 170 },
    { x: -210, z: 200 },
    { x: -280, z: 232 },
    { x: -340, z: 268 },
    { x: -370, z: 310 },
    { x: -310, z: 352 },
    { x: -200, z: 380 },
    { x: -85, z: 394 },
  ];
  const verteEval = evaluatePiste(vertePoints, 24);
  const verteRun = createPisteFromEvaluation(
    verteEval,
    'piste-starter-verte',
    'Les Épicéas',
    24,
    1,
  );
  verteRun.connectedLiftIds = [starterLift.id];

  const bleuePoints: Vec2[] = [
    { x: -145, z: 170 },
    { x: -80, z: 204 },
    { x: -10, z: 245 },
    { x: 30, z: 295 },
    { x: 12, z: 348 },
    { x: -8, z: 394 },
  ];
  const bleueEval = evaluatePiste(bleuePoints, 22);
  const bleueRun = createPisteFromEvaluation(
    bleueEval,
    'piste-starter-bleue',
    'Combe des Chamois',
    22,
    1,
  );
  bleueRun.connectedLiftIds = [starterLift.id];

  return {
    buildings,
    lifts,
    pistes: [verteRun, bleueRun],
  };
}
