import { TERRAIN_HALF, getHeight } from '../sim/terrain';
import type { Lift, LiftPylon, LiftType, Vec2, Vec3 } from '../types';

export interface LiftSpec {
  id: LiftType;
  label: string;
  shortLabel: string;
  carrierKind: 'chair' | 'cabin';
  seatsPerCarrier: number;
  carrierLabel: string;
  availableDay1: boolean;
  requiredPerkId: string | null;
  speedMps: number;
  carrierSpacingM: number;
  capacityPerHour: number;
  baseCost: number;
  costPerMeter: number;
  dailyUpkeep: number;
  minLengthM: number;
  maxLengthM: number;
  minDropM: number;
  pylonSpacingM: number;
  cableHeightM: number;
  trackGaugeM: number;
  stationWidthM: number;
  stationLengthM: number;
  accentColor: string;
  namePool: string[];
}

export const LIFT_ORDER: LiftType[] = [
  'chair_fixed',
  'gondola',
  'chair_detach',
  'gondola_express',
];

export const LIFT_CATALOG: Record<LiftType, LiftSpec> = {
  chair_fixed: {
    id: 'chair_fixed',
    label: '4-Seat Fixed Chairlift',
    shortLabel: '4-Chair',
    carrierKind: 'chair',
    seatsPerCarrier: 4,
    carrierLabel: '4-Seat Chair',
    availableDay1: true,
    requiredPerkId: null,
    speedMps: 2.5,
    carrierSpacingM: 28,
    capacityPerHour: 1280,
    baseCost: 14000,
    costPerMeter: 55,
    dailyUpkeep: 320,
    minLengthM: 120,
    maxLengthM: 900,
    minDropM: 18,
    pylonSpacingM: 55,
    cableHeightM: 8.5,
    trackGaugeM: 4.2,
    stationWidthM: 8.6,
    stationLengthM: 12.5,
    accentColor: '#1d4ed8',
    namePool: [
      'Télésiège des Sapins',
      'Télésiège de l’Alpage',
      'Télésiège du Soleil',
      'Télésiège des Mélèzes',
    ],
  },
  gondola: {
    id: 'gondola',
    label: '8-Seat Gondola',
    shortLabel: '8-Gondola',
    carrierKind: 'cabin',
    seatsPerCarrier: 8,
    carrierLabel: '8-Seat Cabin',
    availableDay1: true,
    requiredPerkId: null,
    speedMps: 5.0,
    carrierSpacingM: 60,
    capacityPerHour: 2400,
    baseCost: 34000,
    costPerMeter: 95,
    dailyUpkeep: 680,
    minLengthM: 180,
    maxLengthM: 1350,
    minDropM: 30,
    pylonSpacingM: 60,
    cableHeightM: 10.5,
    trackGaugeM: 5.2,
    stationWidthM: 11.4,
    stationLengthM: 16.5,
    accentColor: '#dc2626',
    namePool: [
      'Télécabine du Roc',
      'Télécabine des Cimes',
      'Télécabine du Glacier',
      'Télécabine Panoramique',
    ],
  },
  chair_detach: {
    id: 'chair_detach',
    label: '6-Seat Detachable Chairlift',
    shortLabel: '6-Detach',
    carrierKind: 'chair',
    seatsPerCarrier: 6,
    carrierLabel: '6-Seat Express Chair',
    availableDay1: false,
    requiredPerkId: 'lifts_detachable',
    speedMps: 5.0,
    carrierSpacingM: 36,
    capacityPerHour: 3000,
    baseCost: 28000,
    costPerMeter: 85,
    dailyUpkeep: 540,
    minLengthM: 150,
    maxLengthM: 1150,
    minDropM: 25,
    pylonSpacingM: 58,
    cableHeightM: 9.2,
    trackGaugeM: 4.8,
    stationWidthM: 10.2,
    stationLengthM: 15.0,
    accentColor: '#ea580c',
    namePool: [
      'TSD du Grand Sommet',
      'TSD de la Combe',
      'TSD Express Ouest',
      'TSD des Crêtes',
    ],
  },
  gondola_express: {
    id: 'gondola_express',
    label: '10-Seat Express Gondola',
    shortLabel: '10-Express',
    carrierKind: 'cabin',
    seatsPerCarrier: 10,
    carrierLabel: '10-Seat Express Cabin',
    availableDay1: false,
    requiredPerkId: 'lifts_express_gondola',
    speedMps: 6.5,
    carrierSpacingM: 58,
    capacityPerHour: 4000,
    baseCost: 52000,
    costPerMeter: 130,
    dailyUpkeep: 980,
    minLengthM: 220,
    maxLengthM: 1600,
    minDropM: 40,
    pylonSpacingM: 62,
    cableHeightM: 11.5,
    trackGaugeM: 5.8,
    stationWidthM: 12.8,
    stationLengthM: 19.0,
    accentColor: '#7c3aed',
    namePool: [
      'Télécabine Express Est',
      'Aiguille Express',
      'Grand Sommet Express',
      'Glacier 3000',
    ],
  },
};

export interface LiftPlan {
  type: LiftType;
  basePos: Vec3;
  topPos: Vec3;
  pylons: LiftPylon[];
  horizLengthM: number;
  lengthM: number;
  verticalGainM: number;
  slopePct: number;
  capacityPerHour: number;
  speedMps: number;
  carrierCount: number;
  buildCost: number;
  dailyUpkeep: number;
  valid: boolean;
  reason?: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function isLiftUnlocked(type: LiftType, unlockedPerks: string[]): boolean {
  const spec = LIFT_CATALOG[type];
  if (spec.availableDay1 || !spec.requiredPerkId) return true;
  return unlockedPerks.includes(spec.requiredPerkId);
}

/**
 * Plans a lift between two XZ coordinates (auto-orienting base <= top),
 * placing evenly spaced intermediate steel pylons that smoothly clear terrain bumps.
 */
export function planLift(
  type: LiftType,
  startXZ: Vec2,
  endXZ: Vec2,
  unlockedPerks: string[],
): LiftPlan {
  const spec = LIFT_CATALOG[type];
  const yStart = getHeight(startXZ.x, startXZ.z);
  const yEnd = getHeight(endXZ.x, endXZ.z);

  const flip = yStart > yEnd;
  const baseXZ = flip ? endXZ : startXZ;
  const topXZ = flip ? startXZ : endXZ;

  const basePos: Vec3 = { x: baseXZ.x, y: getHeight(baseXZ.x, baseXZ.z), z: baseXZ.z };
  const topPos: Vec3 = { x: topXZ.x, y: getHeight(topXZ.x, topXZ.z), z: topXZ.z };

  const dx = topPos.x - basePos.x;
  const dz = topPos.z - basePos.z;
  const horizLengthM = Math.hypot(dx, dz);
  const verticalGainM = Math.max(0, topPos.y - basePos.y);
  const lengthM = Math.hypot(horizLengthM, verticalGainM);
  const slopePct = horizLengthM > 1e-3 ? (verticalGainM / horizLengthM) * 100 : 0;

  // Compute intermediate steel pylons spaced ~45-65m apart.
  const pylons: LiftPylon[] = [];
  if (horizLengthM >= 95) {
    const spanCount = Math.max(2, Math.round(horizLengthM / spec.pylonSpacingM));
    const baseCableY = basePos.y + spec.cableHeightM;
    const topCableY = topPos.y + spec.cableHeightM;

    for (let i = 1; i < spanCount; i++) {
      const t = i / spanCount;
      const px = basePos.x + dx * t;
      const pz = basePos.z + dz * t;
      const groundY = getHeight(px, pz);

      // Desired cable elevation interpolates linearly with extra terrain clearance
      // over local knolls along each adjacent half-span.
      const linearCableY = baseCableY + (topCableY - baseCableY) * t;
      let maxBump = groundY;
      const checkStep = 0.25 / spanCount;
      for (let k = -2; k <= 2; k++) {
        const kt = clamp(t + k * checkStep, 0.05, 0.95);
        const ky = getHeight(basePos.x + dx * kt, basePos.z + dz * kt);
        if (ky > maxBump) maxBump = ky;
      }

      const neededTopY = Math.max(linearCableY, maxBump + spec.cableHeightM * 0.92);
      const height = clamp(neededTopY - groundY, spec.cableHeightM, 26);
      pylons.push({ x: px, y: groundY, z: pz, height, t });
    }
  }

  const loopLen = 2 * lengthM + Math.PI * spec.trackGaugeM;
  const carrierCount = Math.max(
    6,
    Math.min(64, Math.floor(loopLen / spec.carrierSpacingM)),
  );
  const buildCost = Math.round((spec.baseCost + lengthM * spec.costPerMeter) / 100) * 100;

  let valid = true;
  let reason: string | undefined;
  const bound = TERRAIN_HALF - 45;

  if (!isLiftUnlocked(type, unlockedPerks)) {
    valid = false;
    reason = `Locked — requires perk "${spec.requiredPerkId}".`;
  } else if (
    Math.abs(basePos.x) > bound ||
    Math.abs(basePos.z) > bound ||
    Math.abs(topPos.x) > bound ||
    Math.abs(topPos.z) > bound
  ) {
    valid = false;
    reason = 'Stations must stay inside the resort boundary.';
  } else if (lengthM < spec.minLengthM) {
    valid = false;
    reason = `Too short (${Math.round(lengthM)} m / min ${spec.minLengthM} m).`;
  } else if (lengthM > spec.maxLengthM) {
    valid = false;
    reason = `Too long (${Math.round(lengthM)} m / max ${spec.maxLengthM} m).`;
  } else if (verticalGainM < spec.minDropM) {
    valid = false;
    reason = `Not enough vertical gain (${Math.round(verticalGainM)} m / min ${spec.minDropM} m).`;
  } else if (slopePct > 85) {
    valid = false;
    reason = `Too steep (${Math.round(slopePct)}% / max 85%).`;
  }

  return {
    type,
    basePos,
    topPos,
    pylons,
    horizLengthM,
    lengthM,
    verticalGainM,
    slopePct,
    capacityPerHour: spec.capacityPerHour,
    speedMps: spec.speedMps,
    carrierCount,
    buildCost,
    dailyUpkeep: spec.dailyUpkeep,
    valid,
    reason,
  };
}

export function pickNextLiftName(type: LiftType, existingLifts: Lift[]): string {
  const pool = LIFT_CATALOG[type].namePool;
  const used = new Set(existingLifts.map((l) => l.name));
  for (const candidate of pool) {
    if (!used.has(candidate)) return candidate;
  }
  const idx = existingLifts.filter((l) => l.type === type).length + 1;
  return `${LIFT_CATALOG[type].shortLabel} ${idx}`;
}

export function createLiftFromPlan(
  plan: LiftPlan,
  id: string,
  name: string,
  createdDay: number,
): Lift {
  return {
    id,
    name,
    type: plan.type,
    basePos: plan.basePos,
    topPos: plan.topPos,
    pylons: plan.pylons,
    lengthM: plan.lengthM,
    verticalGainM: plan.verticalGainM,
    capacityPerHour: plan.capacityPerHour,
    speedMps: plan.speedMps,
    carrierCount: plan.carrierCount,
    queueCount: 0,
    isOpen: true,
    dailyUpkeep: plan.dailyUpkeep,
    buildCost: plan.buildCost,
    isConnected: true,
    connectedPisteIds: [],
    createdDay,
  };
}

export interface LiftTowerNode {
  t: number;
  x: number;
  z: number;
  topY: number;
}

/** Returns ordered tower cable anchor nodes (base -> pylons -> top). */
export function getLiftTowerNodes(lift: Lift): LiftTowerNode[] {
  const spec = LIFT_CATALOG[lift.type];
  const nodes: LiftTowerNode[] = [
    {
      t: 0,
      x: lift.basePos.x,
      z: lift.basePos.z,
      topY: lift.basePos.y + spec.cableHeightM,
    },
  ];
  for (let i = 0; i < lift.pylons.length; i++) {
    const p = lift.pylons[i];
    nodes.push({
      t: p.t,
      x: p.x,
      z: p.z,
      topY: p.y + p.height,
    });
  }
  nodes.push({
    t: 1,
    x: lift.topPos.x,
    z: lift.topPos.z,
    topY: lift.topPos.y + spec.cableHeightM,
  });
  return nodes;
}

/** Evaluates catenary-sagged cable Y elevation along normalized lift progress u ∈ [0, 1]. */
export function sampleLiftCableY(nodes: LiftTowerNode[], horizLengthM: number, u: number): number {
  const t = clamp(u, 0, 1);
  let i = 0;
  while (i < nodes.length - 2 && t > nodes[i + 1].t) {
    i++;
  }
  const a = nodes[i];
  const b = nodes[i + 1];
  const spanT = Math.max(1e-5, b.t - a.t);
  const local = clamp((t - a.t) / spanT, 0, 1);
  const spanLen = spanT * horizLengthM;
  const sag = clamp(0.028 * spanLen, 0.8, 3.4);
  const linearY = a.topY + (b.topY - a.topY) * local;
  // Parabolic sag peaks at mid-span (4 * local * (1 - local) === 1).
  return linearY - sag * 4 * local * (1 - local);
}

/** Returns total closed-loop haul cable travel distance (uphill + top turn + downhill + base turn). */
export function getLiftLoopLength(lift: Lift): number {
  const spec = LIFT_CATALOG[lift.type];
  const horizLen = Math.hypot(
    lift.topPos.x - lift.basePos.x,
    lift.topPos.z - lift.basePos.z,
  );
  const turnLen = Math.PI * (spec.trackGaugeM * 0.5);
  return horizLen * 2 + turnLen * 2;
}

export interface CarrierSample {
  x: number;
  y: number;
  z: number;
  yaw: number;
  isUphill: boolean;
}

/**
 * Shared pure cable/carrier sampler so rendered cables and animated chairs/cabins
 * align to the millimeter along every span and semicircular bullwheel turn.
 */
export function sampleLiftLoop(
  lift: Lift,
  loopDist: number,
  cachedNodes?: LiftTowerNode[],
): CarrierSample {
  const spec = LIFT_CATALOG[lift.type];
  const nodes = cachedNodes ?? getLiftTowerNodes(lift);
  const dx = lift.topPos.x - lift.basePos.x;
  const dz = lift.topPos.z - lift.basePos.z;
  const horizLen = Math.hypot(dx, dz) || 1;
  const fx = dx / horizLen;
  const fz = dz / horizLen;
  // Right-hand perpendicular vector (+X when heading north along -Z).
  const rx = -fz;
  const rz = fx;
  const halfGauge = spec.trackGaugeM * 0.5;
  const turnLen = Math.PI * halfGauge;
  const totalLen = horizLen * 2 + turnLen * 2;
  const baseYaw = Math.atan2(fx, fz);

  const d = ((loopDist % totalLen) + totalLen) % totalLen;

  // Segment 1: Uphill run (right side, base -> top).
  if (d < horizLen) {
    const u = d / horizLen;
    return {
      x: lift.basePos.x + dx * u + rx * halfGauge,
      y: sampleLiftCableY(nodes, horizLen, u),
      z: lift.basePos.z + dz * u + rz * halfGauge,
      yaw: baseYaw,
      isUphill: true,
    };
  }

  // Segment 2: Top semicircular bullwheel turn (right -> left around top anchor).
  const d2 = d - horizLen;
  if (d2 < turnLen) {
    const theta = (d2 / turnLen) * Math.PI; // 0 (right) -> PI (left)
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    return {
      x: lift.topPos.x + rx * (cosT * halfGauge) + fx * (sinT * halfGauge),
      y: lift.topPos.y + spec.cableHeightM,
      z: lift.topPos.z + rz * (cosT * halfGauge) + fz * (sinT * halfGauge),
      yaw: baseYaw - theta,
      isUphill: true,
    };
  }

  // Segment 3: Downhill run (left side, top -> bottom).
  const d3 = d2 - turnLen;
  if (d3 < horizLen) {
    const u = 1 - d3 / horizLen;
    return {
      x: lift.basePos.x + dx * u - rx * halfGauge,
      y: sampleLiftCableY(nodes, horizLen, u),
      z: lift.basePos.z + dz * u - rz * halfGauge,
      yaw: baseYaw + Math.PI,
      isUphill: false,
    };
  }

  // Segment 4: Bottom semicircular bullwheel turn (left -> right around base anchor).
  const d4 = d3 - horizLen;
  const theta = (d4 / turnLen) * Math.PI;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  return {
    x: lift.basePos.x - rx * (cosT * halfGauge) - fx * (sinT * halfGauge),
    y: lift.basePos.y + spec.cableHeightM,
    z: lift.basePos.z - rz * (cosT * halfGauge) - fz * (sinT * halfGauge),
    yaw: baseYaw + Math.PI - theta,
    isUphill: false,
  };
}
