import type {
  Building,
  ClearancePredicate,
  Lift,
  Piste,
  PisteGrade,
  Vec2,
  Vec3,
} from '../types';
import { TERRAIN_HALF, getHeight } from './terrain';

export interface GradeMeta {
  id: PisteGrade;
  label: string;
  color: string;
  textColor: string;
  borderColor: string;
  costFactor: number;
  namePool: string[];
}

export const GRADE_META: Record<PisteGrade, GradeMeta> = {
  verte: {
    id: 'verte',
    label: 'Verte',
    color: '#22c55e',
    textColor: '#052e16',
    borderColor: '#4ade80',
    costFactor: 1.0,
    namePool: [
      'Les Épicéas',
      'La Forêt Douce',
      'Boulevard du Village',
      'Les Marmottes',
      'Clairière des Sapins',
      'Piste des Lutins',
    ],
  },
  bleue: {
    id: 'bleue',
    label: 'Bleue',
    color: '#2563eb',
    textColor: '#eff6ff',
    borderColor: '#60a5fa',
    costFactor: 1.15,
    namePool: [
      'Combe des Chamois',
      'Belvédère Ouest',
      'Grand Boulevard',
      'L’Alpage Ensoleillé',
      'Descente du Refuge',
      'Crête des Mélèzes',
    ],
  },
  rouge: {
    id: 'rouge',
    label: 'Rouge',
    color: '#ef4444',
    textColor: '#fef2f2',
    borderColor: '#f87171',
    costFactor: 1.35,
    namePool: [
      'Combe du Glacier',
      'Mur de l’Aiguille',
      'Grand Couloir',
      'Arête Nord',
      'Descente des Chamois',
      'Face Est',
    ],
  },
  noire: {
    id: 'noire',
    label: 'Noire',
    color: '#18181b',
    textColor: '#f4f4f5',
    borderColor: '#71717a',
    costFactor: 1.65,
    namePool: [
      'Mur du Sommet',
      'Couloir de la Dent',
      'La Face Noire',
      'Abîme du Glacier',
      'Verticale Est',
      'L’Enfer Blanc',
    ],
  },
};

export const PISTE_WIDTH_PRESETS = [
  { width: 16, label: 'Narrow (16 m)' },
  { width: 22, label: 'Standard (22 m)' },
  { width: 30, label: 'Wide (30 m)' },
] as const;

export interface PisteEvaluation {
  controlPoints: Vec3[];
  samples: Vec3[];
  grade: PisteGrade;
  horizLengthM: number;
  lengthM: number;
  verticalDropM: number;
  avgSlopePct: number;
  maxSlopePct: number;
  maxUphillPct: number;
  totalUphillM: number;
  wasAutoFlipped: boolean;
  buildCost: number;
  valid: boolean;
  reason?: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Distance from point (x, z) to 2D line segment (ax, az)-(bx, bz). */
export function distToSegment2D(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { dist: number; t: number } {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = x - ax;
  const wz = z - az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 1e-6 ? clamp((wx * vx + wz * vz) / lenSq, 0, 1) : 0;
  const px = ax + vx * t;
  const pz = az + vz * t;
  return { dist: Math.hypot(x - px, z - pz), t };
}

/** Simplifies raw painted drag samples into clean Catmull-Rom control points spaced >= minSpacingM. */
export function simplifyControlPoints(rawPoints: Vec2[], minSpacingM = 28): Vec2[] {
  if (rawPoints.length <= 2) return rawPoints.slice();

  const out: Vec2[] = [rawPoints[0]];
  let last = rawPoints[0];

  for (let i = 1; i < rawPoints.length - 1; i++) {
    const p = rawPoints[i];
    if (Math.hypot(p.x - last.x, p.z - last.z) >= minSpacingM) {
      out.push(p);
      last = p;
    }
  }

  const end = rawPoints[rawPoints.length - 1];
  if (Math.hypot(end.x - last.x, end.z - last.z) < minSpacingM * 0.45 && out.length > 1) {
    out[out.length - 1] = end;
  } else {
    out.push(end);
  }

  return out;
}

/**
 * Evaluates a smooth Catmull-Rom spline in (x, z) at ~spacingM intervals,
 * querying the deterministic terrain height for every sample.
 */
export function sampleCatmullRomOnTerrain(
  controlPoints: Vec2[],
  spacingM = 6,
): Vec3[] {
  if (controlPoints.length === 0) return [];
  if (controlPoints.length === 1) {
    const p = controlPoints[0];
    return [{ x: p.x, y: getHeight(p.x, p.z), z: p.z }];
  }

  const samples: Vec3[] = [];
  for (let i = 0; i < controlPoints.length - 1; i++) {
    const p0 = controlPoints[Math.max(0, i - 1)];
    const p1 = controlPoints[i];
    const p2 = controlPoints[i + 1];
    const p3 = controlPoints[Math.min(controlPoints.length - 1, i + 2)];

    const segDist = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    if (segDist < 1e-3) continue;

    const steps = Math.max(2, Math.ceil(segDist / spacingM));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const z =
        0.5 *
        (2 * p1.z +
          (-p0.z + p2.z) * t +
          (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
          (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
      samples.push({ x, y: getHeight(x, z), z });
    }
  }

  const last = controlPoints[controlPoints.length - 1];
  samples.push({ x: last.x, y: getHeight(last.x, last.z), z: last.z });
  return samples;
}

/**
 * Classifies a ski run according to authentic French piste grading thresholds
 * from AGENTS.md.
 */
export function classifyFrenchGrade(
  avgSlopePct: number,
  maxSlopePct: number,
): PisteGrade {
  if (avgSlopePct < 12 && maxSlopePct < 20) return 'verte';
  if (avgSlopePct < 22 && maxSlopePct < 32) return 'bleue';
  if (avgSlopePct < 35 && maxSlopePct < 48) return 'rouge';
  return 'noire';
}

/**
 * Evaluates a candidate piste curve (auto-oriented top -> bottom), computes
 * French slope grading, smoothed ~18m max slope, uphill check, cost, and validity.
 */
export function evaluatePiste(
  rawPoints: Vec2[],
  width: number,
): PisteEvaluation {
  const safeWidth = clamp(width, 10, 44);
  if (rawPoints.length < 2) {
    return {
      controlPoints: rawPoints.map((p) => ({ x: p.x, y: getHeight(p.x, p.z), z: p.z })),
      samples: [],
      grade: 'verte',
      horizLengthM: 0,
      lengthM: 0,
      verticalDropM: 0,
      avgSlopePct: 0,
      maxSlopePct: 0,
      maxUphillPct: 0,
      totalUphillM: 0,
      wasAutoFlipped: false,
      buildCost: 0,
      valid: false,
      reason: 'Drag further along the slope to carve a piste.',
    };
  }

  // Orient top -> bottom (yStart >= yEnd).
  const firstY = getHeight(rawPoints[0].x, rawPoints[0].z);
  const lastY = getHeight(
    rawPoints[rawPoints.length - 1].x,
    rawPoints[rawPoints.length - 1].z,
  );
  const wasAutoFlipped = firstY < lastY - 0.1;
  const oriented2D = wasAutoFlipped ? rawPoints.slice().reverse() : rawPoints.slice();

  const samples = sampleCatmullRomOnTerrain(oriented2D, 6);
  const controlPoints: Vec3[] = oriented2D.map((p) => ({
    x: p.x,
    y: getHeight(p.x, p.z),
    z: p.z,
  }));

  if (samples.length < 2) {
    return {
      controlPoints,
      samples,
      grade: 'verte',
      horizLengthM: 0,
      lengthM: 0,
      verticalDropM: 0,
      avgSlopePct: 0,
      maxSlopePct: 0,
      maxUphillPct: 0,
      totalUphillM: 0,
      wasAutoFlipped,
      buildCost: 0,
      valid: false,
      reason: 'Piste is too short.',
    };
  }

  const cumHoriz: number[] = [0];
  let horizLengthM = 0;
  let lengthM = 0;
  let totalUphillM = 0;
  let outOfBounds = false;
  const bound = TERRAIN_HALF - 40;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (Math.abs(s.x) > bound || Math.abs(s.z) > bound) {
      outOfBounds = true;
    }
    if (i > 0) {
      const prev = samples[i - 1];
      const dh = Math.hypot(s.x - prev.x, s.z - prev.z);
      const dy = s.y - prev.y;
      horizLengthM += dh;
      lengthM += Math.hypot(dh, dy);
      cumHoriz.push(horizLengthM);
      if (dy > 0.25) {
        totalUphillM += dy;
      }
    }
  }

  const startY = samples[0].y;
  const endY = samples[samples.length - 1].y;
  const verticalDropM = Math.max(0, startY - endY);
  const avgSlopePct = horizLengthM > 1e-3 ? (verticalDropM / horizLengthM) * 100 : 0;

  // Smoothed ~18m sliding window for max downhill & uphill slope percentages.
  let maxSlopePct = 0;
  let maxUphillPct = 0;
  for (let i = 0; i < samples.length; i++) {
    let j = i;
    while (j < samples.length - 1 && cumHoriz[j] - cumHoriz[i] < 18) {
      j++;
    }
    const dh = cumHoriz[j] - cumHoriz[i];
    if (dh >= 12) {
      const slopeDown = ((samples[i].y - samples[j].y) / dh) * 100;
      if (slopeDown > maxSlopePct) maxSlopePct = slopeDown;
      if (-slopeDown > maxUphillPct) maxUphillPct = -slopeDown;
    }
  }

  const grade = classifyFrenchGrade(avgSlopePct, maxSlopePct);
  const gradeFactor = GRADE_META[grade].costFactor;
  const buildCost =
    Math.round((800 + lengthM * 16 * (safeWidth / 22) * gradeFactor) / 100) * 100;

  let valid = true;
  let reason: string | undefined;

  if (outOfBounds) {
    valid = false;
    reason = 'Stay inside the resort boundary.';
  } else if (horizLengthM < 45) {
    valid = false;
    reason = `Too short (${Math.round(horizLengthM)} m / min 45 m).`;
  } else if (verticalDropM < 6) {
    valid = false;
    reason = `Not enough vertical drop (${Math.round(verticalDropM)} m / min 6 m).`;
  } else if (maxUphillPct > 8 || totalUphillM > Math.max(8, verticalDropM * 0.25)) {
    valid = false;
    reason = `Climbs uphill (+${Math.round(maxUphillPct)}% grade / +${Math.round(totalUphillM)} m climb).`;
  }

  return {
    controlPoints,
    samples,
    grade,
    horizLengthM,
    lengthM,
    verticalDropM,
    avgSlopePct,
    maxSlopePct,
    maxUphillPct,
    totalUphillM,
    wasAutoFlipped,
    buildCost,
    valid,
    reason,
  };
}

export function pickNextPisteName(grade: PisteGrade, existingPistes: Piste[]): string {
  const pool = GRADE_META[grade].namePool;
  const used = new Set(existingPistes.map((p) => p.name));
  for (const candidate of pool) {
    if (!used.has(candidate)) return candidate;
  }
  const idx = existingPistes.filter((p) => p.grade === grade).length + 1;
  return `${GRADE_META[grade].label} ${idx}`;
}

export function createPisteFromEvaluation(
  evaluation: PisteEvaluation,
  id: string,
  name: string,
  width: number,
  createdDay: number,
): Piste {
  return {
    id,
    name,
    controlPoints: evaluation.controlPoints,
    samples: evaluation.samples,
    width,
    grade: evaluation.grade,
    avgSlopePct: evaluation.avgSlopePct,
    maxSlopePct: evaluation.maxSlopePct,
    lengthM: evaluation.lengthM,
    verticalDropM: evaluation.verticalDropM,
    isOpen: true,
    status: 'open',
    buildCost: evaluation.buildCost,
    avalancheRisk: evaluation.grade === 'noire' ? 24 : evaluation.grade === 'rouge' ? 10 : 0,
    avgSnowQuality: 100,
    connectedLiftIds: [],
    activeSkiers: 0,
    priorityGroom: false,
    isConnected: true,
    debrisRemaining: 0,
    controlDispatched: false,
    createdDay,
  };
}

/** True if point (x, z) lies inside a piste's cleared corridor. */
export function isPointInPisteCorridor(
  x: number,
  z: number,
  piste: Piste,
  extraMargin = 3.5,
): boolean {
  const halfR = piste.width * 0.5 + extraMargin;
  const samples = piste.samples;
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (distToSegment2D(x, z, a.x, a.z, b.x, b.z).dist <= halfR) {
      return true;
    }
  }
  return false;
}

/** True if point (x, z) lies inside a lift's cable corridor or station aprons. */
export function isPointInLiftClearing(
  x: number,
  z: number,
  lift: Lift,
  corridorHalfWidth = 9.5,
  stationRadius = 18,
): boolean {
  const dBase = Math.hypot(x - lift.basePos.x, z - lift.basePos.z);
  if (dBase <= stationRadius) return true;
  const dTop = Math.hypot(x - lift.topPos.x, z - lift.topPos.z);
  if (dTop <= stationRadius) return true;
  return (
    distToSegment2D(
      x,
      z,
      lift.basePos.x,
      lift.basePos.z,
      lift.topPos.x,
      lift.topPos.z,
    ).dist <= corridorHalfWidth
  );
}

/** True if point (x, z) lies inside a village building pad. */
export function isPointInBuildingPad(
  x: number,
  z: number,
  building: Building,
  extraMargin = 3.5,
): boolean {
  const r = building.footprintRadius + extraMargin;
  const dx = x - building.position.x;
  const dz = z - building.position.z;
  return dx * dx + dz * dz <= r * r;
}

interface Box2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Builds a fast AABB-accelerated clearance predicate across all pistes, lifts,
 * and village buildings so clearing 5,200 instanced trees completes in < 2 ms.
 */
export function buildResortClearancePredicate(
  pistes: Piste[],
  lifts: Lift[],
  buildings: Building[],
): ClearancePredicate {
  const pisteMargin = 3.5;
  const liftCorridorHalfW = 9.5;
  const liftStationRadius = 18;
  const buildingMargin = 3.5;

  const pisteBounds: { piste: Piste; box: Box2D; halfRSq: number }[] = pistes.map(
    (piste) => {
      const halfR = piste.width * 0.5 + pisteMargin;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = 0; i < piste.samples.length; i++) {
        const s = piste.samples[i];
        if (s.x < minX) minX = s.x;
        if (s.x > maxX) maxX = s.x;
        if (s.z < minZ) minZ = s.z;
        if (s.z > maxZ) maxZ = s.z;
      }
      return {
        piste,
        box: {
          minX: minX - halfR,
          maxX: maxX + halfR,
          minZ: minZ - halfR,
          maxZ: maxZ + halfR,
        },
        halfRSq: halfR * halfR,
      };
    },
  );

  const liftBounds: { lift: Lift; box: Box2D }[] = lifts.map((lift) => {
    const pad = Math.max(liftCorridorHalfW, liftStationRadius);
    return {
      lift,
      box: {
        minX: Math.min(lift.basePos.x, lift.topPos.x) - pad,
        maxX: Math.max(lift.basePos.x, lift.topPos.x) + pad,
        minZ: Math.min(lift.basePos.z, lift.topPos.z) - pad,
        maxZ: Math.max(lift.basePos.z, lift.topPos.z) + pad,
      },
    };
  });

  const buildingPads = buildings.map((b) => {
    const r = b.footprintRadius + buildingMargin;
    return { x: b.position.x, z: b.position.z, rSq: r * r };
  });

  return (x: number, z: number): boolean => {
    for (let i = 0; i < buildingPads.length; i++) {
      const p = buildingPads[i];
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz <= p.rSq) return true;
    }

    for (let i = 0; i < liftBounds.length; i++) {
      const lb = liftBounds[i];
      const b = lb.box;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      if (isPointInLiftClearing(x, z, lb.lift, liftCorridorHalfW, liftStationRadius)) {
        return true;
      }
    }

    for (let i = 0; i < pisteBounds.length; i++) {
      const pb = pisteBounds[i];
      const b = pb.box;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      const halfR = Math.sqrt(pb.halfRSq);
      const samples = pb.piste.samples;
      for (let s = 0; s < samples.length - 1; s++) {
        const a = samples[s];
        const c = samples[s + 1];
        if (distToSegment2D(x, z, a.x, a.z, c.x, c.z).dist <= halfR) {
          return true;
        }
      }
    }

    return false;
  };
}
