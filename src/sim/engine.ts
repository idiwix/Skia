/**
 * src/sim/engine.ts
 *
 * Headless fixed-timestep resort simulation engine for Summit Alpes.
 * Zero Three.js, React, or DOM imports.
 *
 * Owns mutable pools for:
 * - 24h day/time clock & weather / midnight P&L
 * - 256×256 snow wear Float32Array + feathered piste mask
 * - Synchronized lift haul phases & FIFO physical queues
 * - Up to 540 simultaneous guests (skiing, queuing, riding, village, injured)
 * - Autonomous Dameuse (groomer) snowcat fleet
 * - Autonomous Pisteur (ski patrol) fleet, avalanche risk & snow plume events
 */
import { createStarterResort } from '../data/buildings';
import {
  LIFT_CATALOG,
  type LiftTowerNode,
  getLiftLoopLength,
  getLiftTowerNodes,
  sampleLiftLoop,
} from '../data/lifts';
import type {
  Building,
  DailyPnL,
  Lift,
  Piste,
  PisteGrade,
  ResortSnapshot,
  SelectedEntity,
  SimSpeed,
  SkierSkill,
} from '../types';
import { distToSegment2D } from './grading';
import {
  type ResortNavGraph,
  VILLAGE_HUB_POS,
  applyNavGraphLinks,
  buildResortNavGraph,
  getOpenChainedPistesFromPisteBottom,
  getOpenNextLiftsFromPisteBottom,
  getOpenReachablePistesFromLiftTop,
  getOpenTransferLiftsFromLiftTop,
} from './pathfinding';
import {
  DEFAULT_TERRAIN_SEED,
  TERRAIN_HALF,
  TERRAIN_SIZE,
  getHeight,
} from './terrain';

// ---------------------------------------------------------------------------
// Public constants & enums
// ---------------------------------------------------------------------------

export const FIXED_DT = 1 / 30;
export const WEAR_GRID_SIZE = 256;
export const MAX_GUESTS = 540;
export const MAX_DAMEUSES = 16;
export const MAX_PISTEURS = 24;

export const SKI_OPS_OPEN_H = 8.5; // 08:30
export const SKI_OPS_CLOSE_H = 17.0; // 17:00

export const GUEST_INACTIVE = 0;
export const GUEST_WALKING_VILLAGE = 1;
export const GUEST_VISITING_BUILDING = 2;
export const GUEST_WALKING_TO_LIFT = 3;
export const GUEST_QUEUING_LIFT = 4;
export const GUEST_RIDING_LIFT = 5;
export const GUEST_SKIING_PISTE = 6;
export const GUEST_FALLEN_INJURED = 7;
export const GUEST_ESCORTED = 8;
export const GUEST_DEPARTING = 9;

export type GuestStateCode =
  | typeof GUEST_INACTIVE
  | typeof GUEST_WALKING_VILLAGE
  | typeof GUEST_VISITING_BUILDING
  | typeof GUEST_WALKING_TO_LIFT
  | typeof GUEST_QUEUING_LIFT
  | typeof GUEST_RIDING_LIFT
  | typeof GUEST_SKIING_PISTE
  | typeof GUEST_FALLEN_INJURED
  | typeof GUEST_ESCORTED
  | typeof GUEST_DEPARTING;

export type DameuseState =
  | 'parked'
  | 'transit'
  | 'groom_up'
  | 'groom_down'
  | 'returning';

export type PisteurState =
  | 'station'
  | 'patrol'
  | 'to_rescue'
  | 'escort'
  | 'to_blast'
  | 'blasting'
  | 'returning';

export interface SimModifiers {
  maxGroomers: number;
  maxPisteurs: number;
  groomerSpeedMult: number;
  groomerWidthMult: number;
  patrolSpeedMult: number;
  avalancheRiskMult: number;
  pisteSnowWearMult: number;
  liftSpeedMult: number;
  guestArrivalMult: number;
  guestSpendMult: number;
  esfSkillGainMult: number;
  ticketPriceMult: number;
  lodgingCapacityBonus: number;
}

export interface GuestSlot {
  active: boolean;
  hidden: boolean;
  state: GuestStateCode;
  skill: SkierSkill;
  x: number;
  y: number;
  z: number;
  fx: number;
  fz: number;
  roll: number;
  pitch: number;
  energy: number;
  warmth: number;
  satisfaction: number;
  needsRental: boolean;
  hasDoneEsf: boolean;
  targetBuildingId: string | null;
  targetLiftId: string | null;
  targetPisteId: string | null;
  goalX: number;
  goalZ: number;
  pisteDist: number;
  lateralOffset: number;
  turnFreq: number;
  turnPhase: number;
  turnAmpFrac: number;
  carrierIndex: number;
  seatSlot: number;
  waitTimer: number;
  tumbleTimer: number;
  injuryTimer: number;
  wearAccum: number;
  assignedPisteurIdx: number;
  lodgedOvernight: boolean;
}

export interface DameuseAgent {
  active: boolean;
  x: number;
  y: number;
  z: number;
  fx: number;
  fz: number;
  state: DameuseState;
  targetPisteId: string | null;
  pisteDist: number;
  laneSign: number;
  homeX: number;
  homeZ: number;
  homeYaw: number;
  beaconPhase: number;
  headlightsOn: boolean;
}

export interface PisteurAgent {
  active: boolean;
  x: number;
  y: number;
  z: number;
  fx: number;
  fz: number;
  roll: number;
  state: PisteurState;
  targetPisteId: string | null;
  targetGuestIdx: number;
  pisteDist: number;
  homeX: number;
  homeZ: number;
  homeYaw: number;
  actionTimer: number;
  beaconActive: boolean;
  beaconKind: 'rescue' | 'blast' | 'none';
}

export interface SnowPlumeEvent {
  id: number;
  x: number;
  y: number;
  z: number;
  kind: 'blast' | 'slide';
  age: number;
  maxAge: number;
  scale: number;
  dirX: number;
  dirZ: number;
}

export interface SimNotification {
  message: string;
  tone: 'info' | 'success' | 'warn';
}

interface PisteRuntime {
  id: string;
  cumDist: Float32Array;
  totalLen: number;
  avgElev: number;
  maxElev: number;
  cellIndices: Uint32Array;
  activeSkiers: number;
  hoursSinceStabilized: number;
  controlRequested: boolean;
  slideCooldown: number;
  avgSnowQuality: number;
}

interface LiftRuntime {
  id: string;
  nodes: LiftTowerNode[];
  loopLength: number;
  horizLen: number;
  phase: number;
  queue: number[];
  riders: Map<number, number[]>; // carrierIndex -> guest indices
}

// ---------------------------------------------------------------------------
// Math & helper utilities
// ---------------------------------------------------------------------------

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function gradeToIndex(grade: PisteGrade): SkierSkill {
  switch (grade) {
    case 'verte':
      return 0;
    case 'bleue':
      return 1;
    case 'rouge':
      return 2;
    case 'noire':
      return 3;
  }
}

function createEmptyGuest(): GuestSlot {
  return {
    active: false,
    hidden: false,
    state: GUEST_INACTIVE,
    skill: 0,
    x: 0,
    y: 0,
    z: 0,
    fx: 0,
    fz: -1,
    roll: 0,
    pitch: 0,
    energy: 100,
    warmth: 100,
    satisfaction: 85,
    needsRental: false,
    hasDoneEsf: false,
    targetBuildingId: null,
    targetLiftId: null,
    targetPisteId: null,
    goalX: 0,
    goalZ: 0,
    pisteDist: 0,
    lateralOffset: 0,
    turnFreq: 0.1,
    turnPhase: 0,
    turnAmpFrac: 0.25,
    carrierIndex: -1,
    seatSlot: 0,
    waitTimer: 0,
    tumbleTimer: 0,
    injuryTimer: 0,
    wearAccum: 0,
    assignedPisteurIdx: -1,
    lodgedOvernight: false,
  };
}

function createEmptyDameuse(): DameuseAgent {
  return {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    fx: 0,
    fz: -1,
    state: 'parked',
    targetPisteId: null,
    pisteDist: 0,
    laneSign: 1,
    homeX: 112,
    homeZ: 462,
    homeYaw: Math.PI,
    beaconPhase: 0,
    headlightsOn: false,
  };
}

function createEmptyPisteur(): PisteurAgent {
  return {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    fx: 0,
    fz: -1,
    roll: 0,
    state: 'station',
    targetPisteId: null,
    targetGuestIdx: -1,
    pisteDist: 0,
    homeX: -118,
    homeZ: 456,
    homeYaw: Math.PI * 0.85,
    actionTimer: 0,
    beaconActive: false,
    beaconKind: 'none',
  };
}

function samplePistePolyline(
  piste: Piste,
  rt: PisteRuntime,
  dist: number,
): { x: number; z: number; tx: number; tz: number; slopePct: number } {
  const pts = piste.samples;
  const cum = rt.cumDist;
  if (pts.length < 2) {
    const p = pts[0] ?? { x: 0, z: 0, y: 0 };
    return { x: p.x, z: p.z, tx: 0, tz: 1, slopePct: 0 };
  }
  const d = clamp(dist, 0, rt.totalLen);
  let lo = 0;
  let hi = pts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid - 1;
  }
  const a = pts[lo];
  const b = pts[lo + 1];
  const segLen = Math.max(1e-4, cum[lo + 1] - cum[lo]);
  const t = (d - cum[lo]) / segLen;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const dy = a.y - b.y;
  const len = Math.hypot(dx, dz) || 1;
  return {
    x: a.x + dx * t,
    z: a.z + dz * t,
    tx: dx / len,
    tz: dz / len,
    slopePct: Math.max(0, (dy / len) * 100),
  };
}

function formatEuro(amount: number): string {
  return `€${Math.round(amount).toLocaleString('en-US')}`;
}

// ---------------------------------------------------------------------------
// SimEngine
// ---------------------------------------------------------------------------

const CELL_WORLD_SIZE = TERRAIN_SIZE / WEAR_GRID_SIZE;
const WEATHER_LABELS = [
  'Alpine Sun',
  'Crisp Powder',
  'Bluebird Day',
  'Light Flurries',
  'High Cloud',
];

export class SimEngine {
  // Core resort state
  seed = DEFAULT_TERRAIN_SEED;
  day = 1;
  timeOfDay = 9.5; // 09:30 AM
  speed: SimSpeed = 1;
  fastNight = true;

  cash = 150000;
  researchPoints = 0;
  reputation = 52;
  ticketPrice = 48;

  pistes: Piste[] = [];
  lifts: Lift[] = [];
  buildings: Building[] = [];
  unlockedPerks: string[] = [];
  pnlHistory: DailyPnL[] = [];
  weatherLabel = 'Alpine Sun';

  // Daily accounting accumulators
  private dailyTicketRevenue = 0;
  private dailyVillageRevenue = 0;
  private dailyPeakGuests = 0;
  private weatherFactor = 1.0;

  // Dynamic snow wear grid (256 × 256)
  readonly snowMask = new Uint8Array(WEAR_GRID_SIZE * WEAR_GRID_SIZE);
  readonly snowWear = new Float32Array(WEAR_GRID_SIZE * WEAR_GRID_SIZE);
  wearVersion = 1;
  private snowConditionPct = 100;

  // Agent pools (read directly inside useFrame by AgentsLayer)
  readonly guests: GuestSlot[] = Array.from({ length: MAX_GUESTS }, createEmptyGuest);
  readonly dameuses: DameuseAgent[] = Array.from({ length: MAX_DAMEUSES }, createEmptyDameuse);
  readonly pisteurs: PisteurAgent[] = Array.from({ length: MAX_PISTEURS }, createEmptyPisteur);
  readonly plumes: SnowPlumeEvent[] = [];

  // Runtime caches & navigation graph
  navGraph: ResortNavGraph;
  modifiers: SimModifiers;

  private pisteRuntimes = new Map<string, PisteRuntime>();
  private liftRuntimes = new Map<string, LiftRuntime>();
  private pisteById = new Map<string, Piste>();
  private liftById = new Map<string, Lift>();
  private buildingById = new Map<string, Building>();
  private openLiftIdSet = new Set<string>();
  private openPisteIdSet = new Set<string>();

  // Fixed-timestep & periodic timers
  private accumulator = 0;
  private simTime = 0;
  private spawnAccum = 0;
  private snowAvgAccum = 0;
  private avalancheAccum = 0;
  private plumeIdCounter = 1;
  private lodgedGuestsCount = 0;
  private buildingsDirty = true;
  private cachedBuildingsRef: Building[] = [];

  // Counts for HUD snapshot
  activeGuestsCount = 0;
  maxGuestsTarget = 0;
  avgSatisfaction = 92;
  activeGroomerCount = 0;
  activePisteurCount = 0;
  injuredGuestsCount = 0;
  avalancheAlertCount = 0;

  private notifications: SimNotification[] = [];

  // Deterministic PRNG state for simulation variety
  private rngState = 133791;

  constructor() {
    this.snowWear.fill(1.0);
    const starter = createStarterResort();
    this.pistes = starter.pistes;
    this.lifts = starter.lifts;
    this.buildings = starter.buildings;
    this.modifiers = this.computeModifiers();
    this.navGraph = buildResortNavGraph(this.pistes, this.lifts);
    applyNavGraphLinks(this.pistes, this.lifts, this.navGraph);

    this.rebuildIndexes();
    this.rebuildSnowMask(true);
    this.syncFleetHomes();

    // Seed an inviting initial wave of skiers on opening morning (09:30).
    const initialCount = 46;
    for (let i = 0; i < initialCount; i++) {
      this.spawnGuest(true);
    }
    this.recomputeCounts();
  }

  private rand(): number {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) % 1000000) / 1000000;
  }

  private pushNote(message: string, tone: SimNotification['tone'] = 'info'): void {
    if (this.notifications.length > 8) this.notifications.shift();
    this.notifications.push({ message, tone });
  }

  drainNotifications(): SimNotification[] {
    if (this.notifications.length === 0) return [];
    const out = this.notifications.slice();
    this.notifications.length = 0;
    return out;
  }

  // -------------------------------------------------------------------------
  // Modifiers, time & lighting helpers
  // -------------------------------------------------------------------------

  private computeModifiers(): SimModifiers {
    let depotCount = 0;
    let patrolHutCount = 0;
    for (let i = 0; i < this.buildings.length; i++) {
      const t = this.buildings[i].type;
      if (t === 'depot') depotCount++;
      else if (t === 'patrol_hut') patrolHutCount++;
    }
    return {
      maxGroomers: Math.min(MAX_DAMEUSES, 1 + depotCount * 2),
      maxPisteurs: Math.min(MAX_PISTEURS, 1 + patrolHutCount * 2),
      groomerSpeedMult: 1.0,
      groomerWidthMult: 1.0,
      patrolSpeedMult: 1.0,
      avalancheRiskMult: 1.0,
      pisteSnowWearMult: 1.0,
      liftSpeedMult: 1.0,
      guestArrivalMult: 1.0,
      guestSpendMult: 1.0,
      esfSkillGainMult: 1.0,
      ticketPriceMult: 1.0,
      lodgingCapacityBonus: 0,
    };
  }

  isSkiOpsOpen(): boolean {
    return this.timeOfDay >= SKI_OPS_OPEN_H && this.timeOfDay < SKI_OPS_CLOSE_H;
  }

  /**
   * Smooth 0..1 night blend:
   *  0.0 = bright Alpine day (08:30–16:45)
   *  1.0 = crisp blue-tinted night (20:00–05:45)
   */
  getNightFactor(): number {
    const t = this.timeOfDay;
    if (t >= 8.4 && t <= 16.5) return 0;
    if (t >= 20.0 || t <= 5.6) return 1;
    if (t > 16.5 && t < 20.0) {
      return smoothstep(16.5, 20.0, t);
    }
    return 1 - smoothstep(5.6, 8.4, t);
  }

  getLiftPhase(liftId: string): number {
    return this.liftRuntimes.get(liftId)?.phase ?? 0;
  }

  getSnowWearAt(x: number, z: number): number {
    const gx = Math.floor(((x + TERRAIN_HALF) / TERRAIN_SIZE) * WEAR_GRID_SIZE);
    const gz = Math.floor(((z + TERRAIN_HALF) / TERRAIN_SIZE) * WEAR_GRID_SIZE);
    if (gx < 0 || gx >= WEAR_GRID_SIZE || gz < 0 || gz >= WEAR_GRID_SIZE) {
      return 1.0;
    }
    return this.snowWear[gz * WEAR_GRID_SIZE + gx];
  }

  // -------------------------------------------------------------------------
  // Index, navigation graph, snow-wear mask & fleet sync
  // -------------------------------------------------------------------------

  private rebuildIndexes(): void {
    this.pisteById.clear();
    this.liftById.clear();
    this.buildingById.clear();

    const activePisteIds = new Set<string>();
    for (let i = 0; i < this.pistes.length; i++) {
      const p = this.pistes[i];
      this.pisteById.set(p.id, p);
      activePisteIds.add(p.id);
      if (!this.pisteRuntimes.has(p.id)) {
        this.pisteRuntimes.set(p.id, this.buildPisteRuntime(p));
      }
    }
    for (const key of this.pisteRuntimes.keys()) {
      if (!activePisteIds.has(key)) this.pisteRuntimes.delete(key);
    }

    const activeLiftIds = new Set<string>();
    for (let i = 0; i < this.lifts.length; i++) {
      const l = this.lifts[i];
      this.liftById.set(l.id, l);
      activeLiftIds.add(l.id);
      if (!this.liftRuntimes.has(l.id)) {
        const nodes = getLiftTowerNodes(l);
        const loopLength = getLiftLoopLength(l);
        const horizLen = Math.hypot(
          l.topPos.x - l.basePos.x,
          l.topPos.z - l.basePos.z,
        ) || 1;
        this.liftRuntimes.set(l.id, {
          id: l.id,
          nodes,
          loopLength,
          horizLen,
          phase: 0,
          queue: [],
          riders: new Map(),
        });
      }
    }
    for (const key of this.liftRuntimes.keys()) {
      if (!activeLiftIds.has(key)) this.liftRuntimes.delete(key);
    }

    for (let i = 0; i < this.buildings.length; i++) {
      this.buildingById.set(this.buildings[i].id, this.buildings[i]);
    }

    this.refreshOpenSets();
  }

  private refreshOpenSets(): void {
    this.openLiftIdSet.clear();
    this.openPisteIdSet.clear();
    for (let i = 0; i < this.lifts.length; i++) {
      if (this.lifts[i].isOpen) this.openLiftIdSet.add(this.lifts[i].id);
    }
    for (let i = 0; i < this.pistes.length; i++) {
      if (this.pistes[i].isOpen) this.openPisteIdSet.add(this.pistes[i].id);
    }
  }

  private buildPisteRuntime(piste: Piste): PisteRuntime {
    const samples = piste.samples;
    const cumDist = new Float32Array(Math.max(1, samples.length));
    let totalLen = 0;
    let elevSum = 0;
    let maxElev = -Infinity;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      elevSum += s.y;
      if (s.y > maxElev) maxElev = s.y;
      if (i > 0) {
        const prev = samples[i - 1];
        totalLen += Math.hypot(s.x - prev.x, s.z - prev.z);
        cumDist[i] = totalLen;
      }
    }
    const avgElev = samples.length > 0 ? elevSum / samples.length : 0;
    return {
      id: piste.id,
      cumDist,
      totalLen,
      avgElev,
      maxElev: Number.isFinite(maxElev) ? maxElev : 0,
      cellIndices: new Uint32Array(0),
      activeSkiers: 0,
      hoursSinceStabilized: piste.grade === 'noire' ? 4 : piste.grade === 'rouge' ? 2 : 0,
      controlRequested: false,
      slideCooldown: 0,
      avgSnowQuality: piste.avgSnowQuality || 100,
    };
  }

  private rebuildNavGraph(): void {
    this.navGraph = buildResortNavGraph(this.pistes, this.lifts);
    applyNavGraphLinks(this.pistes, this.lifts, this.navGraph);
  }

  private rebuildSnowMask(resetAll = false): void {
    const oldMask = new Uint8Array(this.snowMask);
    this.snowMask.fill(0);
    if (resetAll) {
      this.snowWear.fill(1.0);
    }

    for (let pi = 0; pi < this.pistes.length; pi++) {
      const piste = this.pistes[pi];
      const rt = this.pisteRuntimes.get(piste.id);
      const samples = piste.samples;
      if (!rt || samples.length < 2) continue;

      const halfW = piste.width * 0.5;
      const outerPad = halfW + 4.5;

      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        if (s.x < minX) minX = s.x;
        if (s.x > maxX) maxX = s.x;
        if (s.z < minZ) minZ = s.z;
        if (s.z > maxZ) maxZ = s.z;
      }

      const gx0 = clamp(
        Math.floor(((minX - outerPad + TERRAIN_HALF) / TERRAIN_SIZE) * WEAR_GRID_SIZE),
        0,
        WEAR_GRID_SIZE - 1,
      );
      const gx1 = clamp(
        Math.ceil(((maxX + outerPad + TERRAIN_HALF) / TERRAIN_SIZE) * WEAR_GRID_SIZE),
        0,
        WEAR_GRID_SIZE - 1,
      );
      const gz0 = clamp(
        Math.floor(((minZ - outerPad + TERRAIN_HALF) / TERRAIN_SIZE) * WEAR_GRID_SIZE),
        0,
        WEAR_GRID_SIZE - 1,
      );
      const gz1 = clamp(
        Math.ceil(((maxZ + outerPad + TERRAIN_HALF) / TERRAIN_SIZE) * WEAR_GRID_SIZE),
        0,
        WEAR_GRID_SIZE - 1,
      );

      const indices: number[] = [];

      for (let gz = gz0; gz <= gz1; gz++) {
        const wz = -TERRAIN_HALF + ((gz + 0.5) / WEAR_GRID_SIZE) * TERRAIN_SIZE;
        for (let gx = gx0; gx <= gx1; gx++) {
          const wx = -TERRAIN_HALF + ((gx + 0.5) / WEAR_GRID_SIZE) * TERRAIN_SIZE;
          let minDist = Infinity;
          for (let s = 0; s < samples.length - 1; s++) {
            const a = samples[s];
            const b = samples[s + 1];
            const d = distToSegment2D(wx, wz, a.x, a.z, b.x, b.z).dist;
            if (d < minDist) minDist = d;
          }
          if (minDist <= outerPad) {
            const alpha =
              minDist <= halfW * 0.85
                ? 255
                : Math.round((1 - smoothstep(halfW * 0.85, outerPad, minDist)) * 255);
            const idx = gz * WEAR_GRID_SIZE + gx;
            if (alpha > this.snowMask[idx]) {
              this.snowMask[idx] = alpha;
            }
            if (alpha >= 64) {
              indices.push(idx);
            }
            if (!resetAll && oldMask[idx] === 0) {
              this.snowWear[idx] = 1.0;
            }
          }
        }
      }

      rt.cellIndices = Uint32Array.from(indices);
    }

    // Clear off-piste wear cells cleanly to 1.0
    for (let i = 0; i < this.snowMask.length; i++) {
      if (this.snowMask[i] === 0) {
        this.snowWear[i] = 1.0;
      }
    }

    this.wearVersion++;
    this.recomputeSnowAverages();
  }

  private degradeSnowAt(x: number, z: number, amount: number): void {
    const gx = Math.floor(((x + TERRAIN_HALF) / TERRAIN_SIZE) * WEAR_GRID_SIZE);
    const gz = Math.floor(((z + TERRAIN_HALF) / TERRAIN_SIZE) * WEAR_GRID_SIZE);
    if (gx < 1 || gx >= WEAR_GRID_SIZE - 1 || gz < 1 || gz >= WEAR_GRID_SIZE - 1) {
      return;
    }
    const c = gz * WEAR_GRID_SIZE + gx;
    let changed = false;
    const adj = amount * this.modifiers.pisteSnowWearMult;
    if (this.snowMask[c] > 0) {
      const next = Math.max(0, this.snowWear[c] - adj);
      if (next < this.snowWear[c]) {
        this.snowWear[c] = next;
        changed = true;
      }
    }
    const bleed = adj * 0.42;
    const neighbors = [c - 1, c + 1, c - WEAR_GRID_SIZE, c + WEAR_GRID_SIZE];
    for (let i = 0; i < 4; i++) {
      const ni = neighbors[i];
      if (this.snowMask[ni] > 0) {
        const next = Math.max(0, this.snowWear[ni] - bleed);
        if (next < this.snowWear[ni]) {
          this.snowWear[ni] = next;
          changed = true;
        }
      }
    }
    if (changed) this.wearVersion++;
  }

  private groomSnowAt(x: number, z: number, radiusM: number, restoreDelta: number): void {
    const cellRadius = Math.max(1, Math.ceil(radiusM / CELL_WORLD_SIZE));
    const cx = Math.floor(((x + TERRAIN_HALF) / TERRAIN_SIZE) * WEAR_GRID_SIZE);
    const cz = Math.floor(((z + TERRAIN_HALF) / TERRAIN_SIZE) * WEAR_GRID_SIZE);
    const rSq = radiusM * radiusM;
    let changed = false;

    const gz0 = Math.max(0, cz - cellRadius);
    const gz1 = Math.min(WEAR_GRID_SIZE - 1, cz + cellRadius);
    const gx0 = Math.max(0, cx - cellRadius);
    const gx1 = Math.min(WEAR_GRID_SIZE - 1, cx + cellRadius);

    for (let gz = gz0; gz <= gz1; gz++) {
      const wz = -TERRAIN_HALF + ((gz + 0.5) / WEAR_GRID_SIZE) * TERRAIN_SIZE;
      const dz = wz - z;
      for (let gx = gx0; gx <= gx1; gx++) {
        const idx = gz * WEAR_GRID_SIZE + gx;
        if (this.snowMask[idx] === 0) continue;
        const wx = -TERRAIN_HALF + ((gx + 0.5) / WEAR_GRID_SIZE) * TERRAIN_SIZE;
        const dx = wx - x;
        const dSq = dx * dx + dz * dz;
        if (dSq > rSq) continue;
        const falloff = 1 - Math.sqrt(dSq) / radiusM;
        const target = Math.min(1.0, this.snowWear[idx] + restoreDelta * (0.45 + 0.55 * falloff));
        if (target > this.snowWear[idx] + 1e-4) {
          this.snowWear[idx] = target;
          changed = true;
        }
      }
    }

    if (changed) this.wearVersion++;
  }

  private recomputeSnowAverages(): void {
    let totalSum = 0;
    let totalCells = 0;
    for (let i = 0; i < this.pistes.length; i++) {
      const p = this.pistes[i];
      const rt = this.pisteRuntimes.get(p.id);
      if (!rt || rt.cellIndices.length === 0) {
        p.avgSnowQuality = 100;
        continue;
      }
      let sum = 0;
      const cells = rt.cellIndices;
      for (let c = 0; c < cells.length; c++) {
        sum += this.snowWear[cells[c]];
      }
      const avg = (sum / cells.length) * 100;
      rt.avgSnowQuality = avg;
      p.avgSnowQuality = Math.round(avg);
      totalSum += sum;
      totalCells += cells.length;
    }
    this.snowConditionPct =
      totalCells > 0 ? Math.round((totalSum / totalCells) * 100) : 100;
  }

  private syncFleetHomes(): void {
    this.modifiers = this.computeModifiers();

    const groomerHomes: { x: number; z: number; yaw: number }[] = [
      { x: 112, z: 462, yaw: Math.PI },
    ];
    const pisteurHomes: { x: number; z: number; yaw: number }[] = [
      { x: -118, z: 456, yaw: Math.PI * 0.85 },
    ];

    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      const cosR = Math.cos(b.rotationY);
      const sinR = Math.sin(b.rotationY);
      if (b.type === 'depot') {
        for (const lx of [-4.6, 4.6]) {
          const lz = 12.2;
          groomerHomes.push({
            x: b.position.x + lx * cosR + lz * sinR,
            z: b.position.z - lx * sinR + lz * cosR,
            yaw: b.rotationY,
          });
        }
      } else if (b.type === 'patrol_hut') {
        for (const lx of [-2.4, 2.4]) {
          const lz = 7.4;
          pisteurHomes.push({
            x: b.position.x + lx * cosR + lz * sinR,
            z: b.position.z - lx * sinR + lz * cosR,
            yaw: b.rotationY,
          });
        }
      }
    }

    let gCount = 0;
    for (let i = 0; i < MAX_DAMEUSES; i++) {
      const g = this.dameuses[i];
      const shouldBeActive = i < this.modifiers.maxGroomers;
      const home = groomerHomes[i % groomerHomes.length];
      g.homeX = home.x;
      g.homeZ = home.z;
      g.homeYaw = home.yaw;
      if (shouldBeActive) {
        if (!g.active) {
          g.active = true;
          g.state = 'parked';
          g.x = home.x;
          g.z = home.z;
          g.y = getHeight(home.x, home.z);
          g.fx = Math.sin(home.yaw);
          g.fz = Math.cos(home.yaw);
          g.beaconPhase = i * 1.4;
        }
        gCount++;
      } else {
        g.active = false;
        g.targetPisteId = null;
      }
    }
    this.activeGroomerCount = gCount;

    let pCount = 0;
    for (let i = 0; i < MAX_PISTEURS; i++) {
      const p = this.pisteurs[i];
      const shouldBeActive = i < this.modifiers.maxPisteurs;
      const home = pisteurHomes[i % pisteurHomes.length];
      p.homeX = home.x;
      p.homeZ = home.z;
      p.homeYaw = home.yaw;
      if (shouldBeActive) {
        if (!p.active) {
          p.active = true;
          p.state = 'station';
          p.x = home.x;
          p.z = home.z;
          p.y = getHeight(home.x, home.z);
          p.fx = Math.sin(home.yaw);
          p.fz = Math.cos(home.yaw);
          p.beaconActive = false;
          p.beaconKind = 'none';
        }
        pCount++;
      } else {
        if (p.targetGuestIdx >= 0 && this.guests[p.targetGuestIdx]) {
          this.guests[p.targetGuestIdx].assignedPisteurIdx = -1;
        }
        p.active = false;
        p.targetPisteId = null;
        p.targetGuestIdx = -1;
      }
    }
    this.activePisteurCount = pCount;
  }

  // -------------------------------------------------------------------------
  // Public user actions / mutations
  // -------------------------------------------------------------------------

  setSpeed(speed: SimSpeed): void {
    this.speed = speed;
  }

  toggleFastNight(): void {
    this.fastNight = !this.fastNight;
  }

  addPiste(piste: Piste): boolean {
    if (this.cash < piste.buildCost) {
      this.pushNote(`Not enough funds (${formatEuro(piste.buildCost)} needed).`, 'warn');
      return false;
    }
    this.cash -= piste.buildCost;
    this.pistes.push(piste);
    this.rebuildIndexes();
    this.rebuildNavGraph();
    this.rebuildSnowMask(false);
    this.pushNote(`Built ${piste.name} (-${formatEuro(piste.buildCost)}).`, 'success');
    return true;
  }

  addLift(lift: Lift): boolean {
    if (this.cash < lift.buildCost) {
      this.pushNote(`Not enough funds (${formatEuro(lift.buildCost)} needed).`, 'warn');
      return false;
    }
    this.cash -= lift.buildCost;
    this.lifts.push(lift);
    this.rebuildIndexes();
    this.rebuildNavGraph();
    this.pushNote(`Built ${lift.name} (-${formatEuro(lift.buildCost)}).`, 'success');
    return true;
  }

  addBuilding(building: Building): boolean {
    if (this.cash < building.buildCost) {
      this.pushNote(`Not enough funds (${formatEuro(building.buildCost)} needed).`, 'warn');
      return false;
    }
    this.cash -= building.buildCost;
    this.buildings.push(building);
    this.buildingsDirty = true;
    this.rebuildIndexes();
    this.syncFleetHomes();
    this.pushNote(`Built ${building.name} (-${formatEuro(building.buildCost)}).`, 'success');
    return true;
  }

  renameEntity(entity: SelectedEntity, rawName: string): void {
    const trimmed = rawName.trim().slice(0, 42);
    if (!trimmed) return;
    if (entity.kind === 'piste') {
      const p = this.pisteById.get(entity.id);
      if (p) p.name = trimmed;
    } else if (entity.kind === 'lift') {
      const l = this.liftById.get(entity.id);
      if (l) l.name = trimmed;
    } else {
      const b = this.buildingById.get(entity.id);
      if (b) {
        b.name = trimmed;
        this.buildingsDirty = true;
      }
    }
  }

  togglePisteOpen(id: string): void {
    const p = this.pisteById.get(id);
    if (!p) return;
    if (!p.isOpen && p.status === 'avalanche_closed' && (p.debrisRemaining ?? 0) > 0.05) {
      this.pushNote(
        `${p.name} has avalanche debris — dispatch a Pisteur to stabilize first.`,
        'warn',
      );
      return;
    }
    p.isOpen = !p.isOpen;
    p.status = p.isOpen ? 'open' : 'closed';
    this.refreshOpenSets();
  }

  togglePistePriorityGroom(id: string): void {
    const p = this.pisteById.get(id);
    if (!p) return;
    p.priorityGroom = !p.priorityGroom;
    this.pushNote(
      p.priorityGroom
        ? `${p.name} marked for priority grooming.`
        : `${p.name} returned to standard grooming rotation.`,
      'info',
    );
  }

  toggleLiftOpen(id: string): void {
    const l = this.liftById.get(id);
    if (!l) return;
    l.isOpen = !l.isOpen;
    this.refreshOpenSets();
    // Gracefully release queued skiers back to village decision when lift stops.
    if (!l.isOpen) {
      const rt = this.liftRuntimes.get(id);
      if (rt) {
        while (rt.queue.length > 0) {
          const gIdx = rt.queue.shift()!;
          const g = this.guests[gIdx];
          if (g && g.active && g.state === GUEST_QUEUING_LIFT) {
            g.targetLiftId = null;
            this.assignNextGuestGoalFromVillage(gIdx);
          }
        }
      }
    }
  }

  dispatchPisteur(pisteId: string): boolean {
    const piste = this.pisteById.get(pisteId);
    const rt = this.pisteRuntimes.get(pisteId);
    if (!piste || !rt) return false;

    rt.controlRequested = true;
    piste.controlDispatched = true;

    // Pick closest available active pisteur (preferring station/patrol over rescue).
    let bestIdx = -1;
    let bestScore = Infinity;
    const targetSample = piste.samples[Math.floor(piste.samples.length * 0.22)] ?? piste.samples[0];

    for (let i = 0; i < MAX_PISTEURS; i++) {
      const p = this.pisteurs[i];
      if (!p.active) continue;
      if (p.state === 'to_rescue' || p.state === 'escort' || p.state === 'blasting') {
        continue;
      }
      if (p.state === 'to_blast' && p.targetPisteId === pisteId) {
        this.pushNote(`Pisteur already en route to ${piste.name}.`, 'info');
        return true;
      }
      const dist = Math.hypot(p.x - targetSample.x, p.z - targetSample.z);
      const priorityPenalty = p.state === 'to_blast' ? 800 : p.state === 'patrol' ? 80 : 0;
      const score = dist + priorityPenalty;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      const p = this.pisteurs[bestIdx];
      p.state = 'to_blast';
      p.targetPisteId = pisteId;
      p.pisteDist = Math.min(rt.totalLen * 0.22, rt.totalLen * 0.5);
      p.beaconActive = true;
      p.beaconKind = 'blast';
      this.pushNote(`Pisteur dispatched to stabilize ${piste.name}.`, 'info');
    } else {
      this.pushNote(`Avalanche control queued for ${piste.name} (patrol busy).`, 'info');
    }
    return true;
  }

  deleteEntity(entity: SelectedEntity): number {
    let refund = 0;
    let label = '';

    if (entity.kind === 'piste') {
      const idx = this.pistes.findIndex((p) => p.id === entity.id);
      if (idx === -1) return 0;
      const target = this.pistes[idx];
      refund = Math.round(target.buildCost * 0.5);
      label = target.name;
      this.pistes.splice(idx, 1);

      // Smoothly move any guests on deleted run back to village hub.
      for (let i = 0; i < MAX_GUESTS; i++) {
        const g = this.guests[i];
        if (g.active && g.targetPisteId === target.id) {
          g.targetPisteId = null;
          g.x = VILLAGE_HUB_POS.x + (this.rand() - 0.5) * 20;
          g.z = VILLAGE_HUB_POS.z + (this.rand() - 0.5) * 14;
          g.y = getHeight(g.x, g.z);
          this.assignNextGuestGoalFromVillage(i);
        }
      }
      for (let i = 0; i < MAX_DAMEUSES; i++) {
        if (this.dameuses[i].targetPisteId === target.id) {
          this.dameuses[i].targetPisteId = null;
          this.dameuses[i].state = 'returning';
        }
      }
      for (let i = 0; i < MAX_PISTEURS; i++) {
        if (this.pisteurs[i].targetPisteId === target.id) {
          this.pisteurs[i].targetPisteId = null;
          this.pisteurs[i].state = 'returning';
          this.pisteurs[i].beaconActive = false;
        }
      }
      this.rebuildIndexes();
      this.rebuildNavGraph();
      this.rebuildSnowMask(false);
    } else if (entity.kind === 'lift') {
      const idx = this.lifts.findIndex((l) => l.id === entity.id);
      if (idx === -1) return 0;
      const target = this.lifts[idx];
      refund = Math.round(target.buildCost * 0.5);
      label = target.name;
      this.lifts.splice(idx, 1);

      for (let i = 0; i < MAX_GUESTS; i++) {
        const g = this.guests[i];
        if (g.active && g.targetLiftId === target.id) {
          g.targetLiftId = null;
          g.hidden = false;
          g.carrierIndex = -1;
          g.x = VILLAGE_HUB_POS.x + (this.rand() - 0.5) * 20;
          g.z = VILLAGE_HUB_POS.z + (this.rand() - 0.5) * 14;
          g.y = getHeight(g.x, g.z);
          this.assignNextGuestGoalFromVillage(i);
        }
      }
      this.rebuildIndexes();
      this.rebuildNavGraph();
    } else {
      const idx = this.buildings.findIndex((b) => b.id === entity.id);
      if (idx === -1) return 0;
      const target = this.buildings[idx];
      refund = Math.round(target.buildCost * 0.5);
      label = target.name;
      this.buildings.splice(idx, 1);
      this.buildingsDirty = true;

      for (let i = 0; i < MAX_GUESTS; i++) {
        const g = this.guests[i];
        if (g.active && g.targetBuildingId === target.id) {
          g.targetBuildingId = null;
          g.hidden = false;
          this.assignNextGuestGoalFromVillage(i);
        }
      }
      this.rebuildIndexes();
      this.syncFleetHomes();
    }

    this.cash += refund;
    this.pushNote(`Removed ${label} (+${formatEuro(refund)} refund).`, 'info');
    return refund;
  }

  // -------------------------------------------------------------------------
  // Main tick (called from R3F useFrame — zero React/Zustand allocations)
  // -------------------------------------------------------------------------

  tick(rawDeltaSec: number): void {
    const dtClamped = Math.min(rawDeltaSec, 0.1);
    if (this.speed === 0) return;

    const scaled = dtClamped * this.speed;
    this.accumulator = Math.min(this.accumulator + scaled, 0.25);

    while (this.accumulator >= FIXED_DT) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }
  }

  private stepFixed(dt: number): void {
    this.simTime += dt;

    // 1. Advance 24h clock
    const skiOpsOpen = this.isSkiOpsOpen();
    const hoursPerSec = skiOpsOpen
      ? 0.028
      : this.fastNight
        ? 0.115
        : 0.04;
    const prevTime = this.timeOfDay;
    this.timeOfDay += hoursPerSec * dt;

    // Release overnight lodging guests at 08:30 opening
    if (prevTime < SKI_OPS_OPEN_H && this.timeOfDay >= SKI_OPS_OPEN_H) {
      this.onMorningOpening();
    }
    if (prevTime < SKI_OPS_CLOSE_H && this.timeOfDay >= SKI_OPS_CLOSE_H) {
      this.onEveningClosing();
    }
    if (this.timeOfDay >= 24) {
      this.timeOfDay -= 24;
      this.onMidnightRollover();
    }

    // 2. Lift haul cables & carrier boarding
    this.stepLifts(dt, skiOpsOpen);

    // 3. Guest demand spawning & agent updates
    this.stepDemandAndSpawning(dt, skiOpsOpen);
    this.stepGuests(dt, skiOpsOpen);

    // 4. Dameuse groomer AI
    this.stepDameuses(dt, skiOpsOpen, hoursPerSec);

    // 5. Avalanche risk, automatic slides & Pisteur AI
    this.avalancheAccum += dt;
    if (this.avalancheAccum >= 0.45) {
      this.stepAvalancheRisk(this.avalancheAccum, hoursPerSec);
      this.avalancheAccum = 0;
    }
    this.stepPisteurs(dt);

    // 6. Snow plume particles
    this.stepPlumes(dt);

    // 7. Periodically recompute per-piste snow quality & HUD counters
    this.snowAvgAccum += dt;
    if (this.snowAvgAccum >= 0.5) {
      this.recomputeSnowAverages();
      this.recomputeCounts();
      this.snowAvgAccum = 0;
    }
  }

  private onMorningOpening(): void {
    const release = Math.min(this.lodgedGuestsCount, 180);
    this.lodgedGuestsCount = 0;
    for (let i = 0; i < release; i++) {
      this.spawnGuest(false);
    }
    this.pushNote(`Day ${this.day} lifts open! Fresh corduroy awaits.`, 'info');
  }

  private onEveningClosing(): void {
    this.pushNote('17:00 — Ski ops closing. Dameuses rolling out for grooming.', 'info');
  }

  private onMidnightRollover(): void {
    let liftUpkeep = 0;
    for (let i = 0; i < this.lifts.length; i++) {
      liftUpkeep += this.lifts[i].dailyUpkeep;
    }
    let buildingUpkeep = 0;
    for (let i = 0; i < this.buildings.length; i++) {
      buildingUpkeep += this.buildings[i].dailyUpkeep;
    }
    const opsUpkeep = this.activeGroomerCount * 160 + this.activePisteurCount * 110;
    const totalUpkeep = liftUpkeep + buildingUpkeep + opsUpkeep;
    this.cash -= totalUpkeep;

    const netProfit =
      this.dailyTicketRevenue + this.dailyVillageRevenue - totalUpkeep;

    this.pnlHistory.push({
      day: this.day,
      ticketRevenue: Math.round(this.dailyTicketRevenue),
      villageRevenue: Math.round(this.dailyVillageRevenue),
      liftUpkeep,
      buildingUpkeep,
      opsUpkeep,
      netProfit: Math.round(netProfit),
      peakGuests: this.dailyPeakGuests,
    });
    if (this.pnlHistory.length > 30) this.pnlHistory.shift();

    // Daily RP trickle from operating a healthy resort
    const rpGain = Math.max(
      1,
      Math.round(this.dailyPeakGuests * 0.04 + this.pistes.length * 0.8),
    );
    this.researchPoints += rpGain;

    this.dailyTicketRevenue = 0;
    this.dailyVillageRevenue = 0;
    this.dailyPeakGuests = 0;
    this.day += 1;

    // Fresh Alpine weather & slight overnight snowfall accumulation
    const wIdx = Math.floor(this.rand() * WEATHER_LABELS.length);
    this.weatherLabel = WEATHER_LABELS[wIdx];
    const snowfall = this.weatherLabel === 'Light Flurries' ? 0.14 : 0.06;
    this.weatherFactor =
      this.weatherLabel === 'Alpine Sun' || this.weatherLabel === 'Bluebird Day'
        ? 1.12
        : this.weatherLabel === 'Light Flurries'
          ? 0.94
          : 1.0;

    for (let i = 0; i < this.snowMask.length; i++) {
      if (this.snowMask[i] > 0) {
        this.snowWear[i] = Math.min(1.0, this.snowWear[i] + snowfall);
      }
    }
    this.wearVersion++;

    // Overnight snow adds modest avalanche load on steep runs
    for (let i = 0; i < this.pistes.length; i++) {
      const p = this.pistes[i];
      if (p.grade === 'noire' || p.grade === 'rouge') {
        const bonus = (p.grade === 'noire' ? 14 : 8) * this.modifiers.avalancheRiskMult;
        p.avalancheRisk = clamp(p.avalancheRisk + bonus, 0, 100);
      }
    }

    this.pushNote(
      `Day ${this.day} · ${this.weatherLabel} · Net ${netProfit >= 0 ? '+' : ''}${formatEuro(netProfit)} (+${rpGain} RP)`,
      netProfit >= 0 ? 'success' : 'warn',
    );
  }

  // -------------------------------------------------------------------------
  // Lifts & physical queues
  // -------------------------------------------------------------------------

  private stepLifts(dt: number, skiOpsOpen: boolean): void {
    for (let li = 0; li < this.lifts.length; li++) {
      const lift = this.lifts[li];
      const rt = this.liftRuntimes.get(lift.id);
      if (!rt) continue;

      const hasRiders = rt.riders.size > 0;
      const shouldRun = (lift.isOpen && skiOpsOpen) || hasRiders;
      if (!shouldRun) {
        lift.queueCount = rt.queue.length;
        continue;
      }

      const spec = LIFT_CATALOG[lift.type];
      const prevPhase = rt.phase;
      const travel = lift.speedMps * this.modifiers.liftSpeedMult * dt;
      rt.phase = (rt.phase + travel) % rt.loopLength;
      const spacing = rt.loopLength / lift.carrierCount;

      const dx = lift.topPos.x - lift.basePos.x;
      const dz = lift.topPos.z - lift.basePos.z;
      const fx = dx / rt.horizLen;
      const fz = dz / rt.horizLen;
      const rx = -fz;
      const rz = fx;
      const halfGauge = spec.trackGaugeM * 0.5;
      const seatHangY = spec.carrierKind === 'chair' ? -3.65 : -2.6;

      // Board queued riders onto any carrier crossing the base boarding gate (loopDist = 0)
      const wrapped = rt.phase < prevPhase;
      for (let ci = 0; ci < lift.carrierCount; ci++) {
        const prevD = (prevPhase + ci * spacing) % rt.loopLength;
        const currD = (rt.phase + ci * spacing) % rt.loopLength;
        const crossedBase = currD < prevD && (wrapped || prevD > rt.loopLength - travel * 2.5 - 2.0);
        const crossedTop = prevD < rt.horizLen && currD >= rt.horizLen;

        if (crossedTop) {
          const ridingList = rt.riders.get(ci);
          if (ridingList && ridingList.length > 0) {
            for (let r = 0; r < ridingList.length; r++) {
              const gIdx = ridingList[r];
              const g = this.guests[gIdx];
              if (g && g.active && g.state === GUEST_RIDING_LIFT) {
                this.disembarkLiftGuest(gIdx, lift);
              }
            }
            rt.riders.delete(ci);
          }
        }

        if (
          crossedBase &&
          lift.isOpen &&
          skiOpsOpen &&
          rt.queue.length > 0 &&
          !rt.riders.has(ci)
        ) {
          const seats = spec.seatsPerCarrier;
          const boarded: number[] = [];
          while (boarded.length < seats && rt.queue.length > 0) {
            const gIdx = rt.queue.shift()!;
            const g = this.guests[gIdx];
            if (!g || !g.active || g.state !== GUEST_QUEUING_LIFT) continue;
            g.state = GUEST_RIDING_LIFT;
            g.carrierIndex = ci;
            g.seatSlot = boarded.length;
            g.hidden = spec.carrierKind === 'cabin';
            g.roll = 0;
            g.pitch = 0;
            boarded.push(gIdx);
          }
          if (boarded.length > 0) {
            rt.riders.set(ci, boarded);
          }
        }

        // Update positions of riders currently on this carrier
        const seated = rt.riders.get(ci);
        if (seated && seated.length > 0) {
          const sample = sampleLiftLoop(lift, currD, rt.nodes);
          const seatCount = spec.seatsPerCarrier;
          const sCos = Math.cos(sample.yaw);
          const sSin = Math.sin(sample.yaw);
          for (let r = 0; r < seated.length; r++) {
            const g = this.guests[seated[r]];
            if (!g || !g.active) continue;
            const lat = (g.seatSlot - (seatCount - 1) * 0.5) * 0.44;
            g.x = sample.x + sCos * lat;
            g.y = sample.y + seatHangY;
            g.z = sample.z - sSin * lat;
            g.fx = Math.sin(sample.yaw);
            g.fz = Math.cos(sample.yaw);
          }
        }
      }

      // Position waiting skiers in tidy multi-lane rows behind lift base station
      const lanes = Math.max(2, Math.min(4, spec.seatsPerCarrier));
      const baseBackX = lift.basePos.x - fx * 9.5 + rx * halfGauge;
      const baseBackZ = lift.basePos.z - fz * 9.5 + rz * halfGauge;
      for (let q = 0; q < rt.queue.length; q++) {
        const g = this.guests[rt.queue[q]];
        if (!g || !g.active || g.state !== GUEST_QUEUING_LIFT) continue;
        const row = Math.floor(q / lanes);
        const col = q % lanes;
        const colOff = (col - (lanes - 1) * 0.5) * 1.15;
        const rowOff = row * 1.35;
        const tx = baseBackX - fx * rowOff + rx * colOff;
        const tz = baseBackZ - fz * rowOff + rz * colOff;
        g.x = lerp(g.x, tx, Math.min(1, dt * 5.0));
        g.z = lerp(g.z, tz, Math.min(1, dt * 5.0));
        g.y = getHeight(g.x, g.z);
        g.fx = fx;
        g.fz = fz;
        g.roll = 0;
        g.pitch = 0;
      }

      lift.queueCount = rt.queue.length;
    }
  }

  private disembarkLiftGuest(gIdx: number, lift: Lift): void {
    const g = this.guests[gIdx];
    g.hidden = false;
    g.carrierIndex = -1;
    const jitterX = (this.rand() - 0.5) * 5;
    const jitterZ = (this.rand() - 0.5) * 5;
    g.x = lift.topPos.x + jitterX;
    g.z = lift.topPos.z + jitterZ;
    g.y = getHeight(g.x, g.z);
    g.targetLiftId = null;

    // Option to transfer directly to an upper open lift (38% chance if available & skilled enough)
    const transferLifts = getOpenTransferLiftsFromLiftTop(
      this.navGraph,
      lift.id,
      this.openLiftIdSet,
    );
    if (transferLifts.length > 0 && this.rand() < 0.38 && g.energy > 35) {
      const nextLiftId = transferLifts[Math.floor(this.rand() * transferLifts.length)];
      this.sendGuestToLift(gIdx, nextLiftId);
      return;
    }

    // Choose an open piste starting from this lift top matching skill
    const openTopPistes = getOpenReachablePistesFromLiftTop(
      this.navGraph,
      lift.id,
      this.openPisteIdSet,
    );
    if (openTopPistes.length > 0) {
      const chosen = this.pickBestPisteForSkill(openTopPistes, g.skill);
      this.startGuestOnPiste(gIdx, chosen);
      return;
    }

    // Fallback: ride back if no open piste from top — teleport cleanly to village hub
    g.x = VILLAGE_HUB_POS.x + (this.rand() - 0.5) * 24;
    g.z = VILLAGE_HUB_POS.z + (this.rand() - 0.5) * 14;
    g.y = getHeight(g.x, g.z);
    g.satisfaction = clamp(g.satisfaction - 8, 10, 100);
    this.assignNextGuestGoalFromVillage(gIdx);
  }

  // -------------------------------------------------------------------------
  // Demand & Guest AI
  // -------------------------------------------------------------------------

  private computeGuestDemandTarget(skiOpsOpen: boolean): number {
    if (!skiOpsOpen) return 0;

    let openConnectedPistes = 0;
    let totalLiftCap = 0;
    for (let i = 0; i < this.pistes.length; i++) {
      const p = this.pistes[i];
      if (p.isOpen && p.isConnected) openConnectedPistes++;
    }
    for (let i = 0; i < this.lifts.length; i++) {
      const l = this.lifts[i];
      if (l.isOpen && l.isConnected) totalLiftCap += l.capacityPerHour;
    }
    if (openConnectedPistes === 0 || totalLiftCap === 0) return 0;

    let lodgingCount = 0;
    for (let i = 0; i < this.buildings.length; i++) {
      if (this.buildings[i].type === 'lodging') lodgingCount++;
    }

    // Time-of-day curve: ramps up 08:30–11:30, peaks midday, eases after 15:00
    const t = this.timeOfDay;
    const dayCurve =
      t < 11.2
        ? 0.48 + 0.52 * smoothstep(8.5, 11.2, t)
        : t < 15.0
          ? 1.0
          : 0.4 + 0.6 * (1 - smoothstep(15.0, 17.0, t));

    const fairPrice = 34 + openConnectedPistes * 9;
    const priceElasticity = clamp(
      1.28 - (this.ticketPrice * this.modifiers.ticketPriceMult) / (fairPrice * 1.45),
      0.35,
      1.25,
    );
    const repMult = 0.55 + (this.reputation / 100) * 0.9;
    const snowMult = 0.72 + (this.snowConditionPct / 100) * 0.34;
    const baseCap =
      openConnectedPistes * 42 +
      Math.min(180, totalLiftCap * 0.045) +
      lodgingCount * 40 +
      this.modifiers.lodgingCapacityBonus;

    return Math.round(
      clamp(
        baseCap *
          dayCurve *
          priceElasticity *
          repMult *
          snowMult *
          this.weatherFactor *
          this.modifiers.guestArrivalMult,
        0,
        MAX_GUESTS,
      ),
    );
  }

  private stepDemandAndSpawning(dt: number, skiOpsOpen: boolean): void {
    this.maxGuestsTarget = this.computeGuestDemandTarget(skiOpsOpen);
    if (!skiOpsOpen) return;

    const deficit = this.maxGuestsTarget - this.activeGuestsCount;
    if (deficit <= 0) return;

    const rate = clamp(deficit * 0.14 + 0.6, 0.5, 9.0);
    this.spawnAccum += rate * dt;
    while (this.spawnAccum >= 1.0 && this.activeGuestsCount < MAX_GUESTS) {
      this.spawnAccum -= 1.0;
      if (!this.spawnGuest(false)) break;
    }
  }

  private spawnGuest(initialMidRun: boolean): boolean {
    let slotIdx = -1;
    for (let i = 0; i < MAX_GUESTS; i++) {
      if (!this.guests[i].active) {
        slotIdx = i;
        break;
      }
    }
    if (slotIdx === -1) return false;

    const g = this.guests[slotIdx];
    g.active = true;
    g.hidden = false;
    g.skill = this.pickGuestSkillForResort();
    g.energy = 78 + this.rand() * 22;
    g.warmth = 76 + this.rand() * 24;
    g.satisfaction = 82 + this.rand() * 16;
    g.needsRental = this.rand() < 0.34 && this.hasBuildingType('rental');
    g.hasDoneEsf = false;
    g.targetBuildingId = null;
    g.targetLiftId = null;
    g.targetPisteId = null;
    g.carrierIndex = -1;
    g.seatSlot = 0;
    g.waitTimer = 0;
    g.tumbleTimer = 0;
    g.injuryTimer = 0;
    g.wearAccum = 0;
    g.assignedPisteurIdx = -1;
    g.lodgedOvernight = false;
    g.roll = 0;
    g.pitch = 0;

    // Collect lift ticket revenue
    if (!initialMidRun) {
      const revenue = this.ticketPrice * this.modifiers.ticketPriceMult;
      this.cash += revenue;
      this.dailyTicketRevenue += revenue;
    }

    if (initialMidRun) {
      const openConnected = this.pistes.filter((p) => p.isOpen && p.isConnected);
      if (openConnected.length > 0 && this.rand() < 0.72) {
        const p = openConnected[Math.floor(this.rand() * openConnected.length)];
        this.startGuestOnPiste(slotIdx, p.id, this.rand() * 0.8);
        this.activeGuestsCount++;
        return true;
      }
    }

    g.x = VILLAGE_HUB_POS.x + (this.rand() - 0.5) * 44;
    g.z = VILLAGE_HUB_POS.z + 24 + (this.rand() - 0.5) * 18;
    g.y = getHeight(g.x, g.z);
    this.activeGuestsCount++;
    this.assignNextGuestGoalFromVillage(slotIdx);
    return true;
  }

  private pickGuestSkillForResort(): SkierSkill {
    let hasRouge = false;
    let hasNoire = false;
    let hasBleue = false;
    for (let i = 0; i < this.pistes.length; i++) {
      const p = this.pistes[i];
      if (!p.isOpen) continue;
      if (p.grade === 'bleue') hasBleue = true;
      else if (p.grade === 'rouge') hasRouge = true;
      else if (p.grade === 'noire') hasNoire = true;
    }
    const r = this.rand();
    if (hasNoire && r > 0.76) return 3;
    if (hasRouge && r > 0.5) return 2;
    if (hasBleue && r > 0.28) return 1;
    return r < 0.55 ? 0 : 1;
  }

  private hasBuildingType(type: Building['type']): boolean {
    for (let i = 0; i < this.buildings.length; i++) {
      if (this.buildings[i].type === type) return true;
    }
    return false;
  }

  private findNearestBuilding(
    type: Building['type'],
    x: number,
    z: number,
  ): Building | null {
    let best: Building | null = null;
    let bestD = Infinity;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.type !== type) continue;
      const d = Math.hypot(b.position.x - x, b.position.z - z);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  private assignNextGuestGoalFromVillage(gIdx: number): void {
    const g = this.guests[gIdx];
    g.hidden = false;
    g.targetBuildingId = null;
    g.targetLiftId = null;
    g.targetPisteId = null;

    if (!this.isSkiOpsOpen() || this.timeOfDay >= SKI_OPS_CLOSE_H - 0.15) {
      // Check into lodging overnight if capacity allows, otherwise depart
      const lodgingCap =
        this.buildings.filter((b) => b.type === 'lodging').length * 32 +
        this.modifiers.lodgingCapacityBonus;
      if (this.lodgedGuestsCount < lodgingCap) {
        const lodge = this.findNearestBuilding('lodging', g.x, g.z);
        if (lodge) {
          g.state = GUEST_WALKING_VILLAGE;
          g.targetBuildingId = lodge.id;
          g.goalX = lodge.position.x;
          g.goalZ = lodge.position.z + 8;
          g.lodgedOvernight = true;
          return;
        }
      }
      g.state = GUEST_DEPARTING;
      g.goalX = VILLAGE_HUB_POS.x + (this.rand() - 0.5) * 30;
      g.goalZ = VILLAGE_HUB_POS.z + 115;
      return;
    }

    // 1. Rental shop on arrival
    if (g.needsRental) {
      const rental = this.findNearestBuilding('rental', g.x, g.z);
      if (rental) {
        g.state = GUEST_WALKING_VILLAGE;
        g.targetBuildingId = rental.id;
        g.goalX = rental.position.x;
        g.goalZ = rental.position.z + 8;
        return;
      }
      g.needsRental = false;
    }

    // 2. Café when cold or tired
    if (g.warmth < 42 || g.energy < 38) {
      const cafe = this.findNearestBuilding('cafe', g.x, g.z);
      if (cafe) {
        g.state = GUEST_WALKING_VILLAGE;
        g.targetBuildingId = cafe.id;
        g.goalX = cafe.position.x;
        g.goalZ = cafe.position.z + 8;
        return;
      }
    }

    // 3. ESF Ski School for beginners / intermediates to level up skill
    if (!g.hasDoneEsf && g.skill < 2 && this.rand() < 0.24) {
      const esf = this.findNearestBuilding('esf_school', g.x, g.z);
      if (esf) {
        g.state = GUEST_WALKING_VILLAGE;
        g.targetBuildingId = esf.id;
        g.goalX = esf.position.x;
        g.goalZ = esf.position.z + 7;
        return;
      }
    }

    // 4. Head to an open lift connected to the village hub
    const openVillageLifts: string[] = [];
    for (const lid of this.navGraph.liftBaseFromVillage) {
      if (this.openLiftIdSet.has(lid)) openVillageLifts.push(lid);
    }
    if (openVillageLifts.length === 0) {
      g.state = GUEST_DEPARTING;
      g.goalX = VILLAGE_HUB_POS.x + (this.rand() - 0.5) * 30;
      g.goalZ = VILLAGE_HUB_POS.z + 115;
      return;
    }

    // Prefer shorter queues
    let chosenLiftId = openVillageLifts[0];
    let bestWeight = Infinity;
    for (let i = 0; i < openVillageLifts.length; i++) {
      const l = this.liftById.get(openVillageLifts[i]);
      if (!l) continue;
      const w = l.queueCount * 1.4 + this.rand() * 14;
      if (w < bestWeight) {
        bestWeight = w;
        chosenLiftId = l.id;
      }
    }
    this.sendGuestToLift(gIdx, chosenLiftId);
  }

  private sendGuestToLift(gIdx: number, liftId: string): void {
    const lift = this.liftById.get(liftId);
    if (!lift) {
      this.assignNextGuestGoalFromVillage(gIdx);
      return;
    }
    const g = this.guests[gIdx];
    const dx = lift.topPos.x - lift.basePos.x;
    const dz = lift.topPos.z - lift.basePos.z;
    const len = Math.hypot(dx, dz) || 1;
    g.state = GUEST_WALKING_TO_LIFT;
    g.targetLiftId = liftId;
    g.goalX = lift.basePos.x - (dx / len) * 12;
    g.goalZ = lift.basePos.z - (dz / len) * 12;
  }

  private pickBestPisteForSkill(pisteIds: string[], skill: SkierSkill): string {
    let bestId = pisteIds[0];
    let bestScore = -Infinity;
    for (let i = 0; i < pisteIds.length; i++) {
      const p = this.pisteById.get(pisteIds[i]);
      if (!p) continue;
      const gradeIdx = gradeToIndex(p.grade);
      const diff = gradeIdx - skill;
      let match = 1.0;
      if (diff === 0) match = 2.6;
      else if (diff === -1) match = 1.8;
      else if (diff === 1) match = 0.7;
      else if (diff > 1) match = 0.16;
      else match = 1.1;

      const qualityBoost = 0.65 + (p.avgSnowQuality / 100) * 0.55;
      const score = match * qualityBoost + this.rand() * 1.15;
      if (score > bestScore) {
        bestScore = score;
        bestId = p.id;
      }
    }
    return bestId;
  }

  private startGuestOnPiste(gIdx: number, pisteId: string, startFrac = 0): void {
    const piste = this.pisteById.get(pisteId);
    const rt = this.pisteRuntimes.get(pisteId);
    if (!piste || !rt || rt.totalLen < 5) {
      this.assignNextGuestGoalFromVillage(gIdx);
      return;
    }
    const g = this.guests[gIdx];
    g.state = GUEST_SKIING_PISTE;
    g.targetPisteId = pisteId;
    g.pisteDist = startFrac * rt.totalLen;
    g.turnFreq = 0.08 + this.rand() * 0.07;
    g.turnPhase = this.rand() * Math.PI * 2;
    g.turnAmpFrac = 0.18 + this.rand() * 0.2;
    const sp = samplePistePolyline(piste, rt, g.pisteDist);
    const rx = -sp.tz;
    const rz = sp.tx;
    g.lateralOffset = Math.sin(g.pisteDist * g.turnFreq + g.turnPhase) * piste.width * g.turnAmpFrac;
    g.x = sp.x + rx * g.lateralOffset;
    g.z = sp.z + rz * g.lateralOffset;
    g.y = getHeight(g.x, g.z);
    g.fx = sp.tx;
    g.fz = sp.tz;
  }

  private stepGuests(dt: number, skiOpsOpen: boolean): void {
    const walkSpeed = 3.2;

    for (let i = 0; i < MAX_GUESTS; i++) {
      const g = this.guests[i];
      if (!g.active) continue;

      // Ambient warmth/energy drain while outside
      if (g.state !== GUEST_VISITING_BUILDING && g.state !== GUEST_RIDING_LIFT) {
        g.warmth = Math.max(0, g.warmth - 0.55 * dt);
      }

      if (g.state === GUEST_WALKING_VILLAGE || g.state === GUEST_WALKING_TO_LIFT || g.state === GUEST_DEPARTING) {
        const dx = g.goalX - g.x;
        const dz = g.goalZ - g.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 2.4) {
          if (g.state === GUEST_DEPARTING) {
            g.active = false;
            g.state = GUEST_INACTIVE;
            continue;
          }
          if (g.state === GUEST_WALKING_VILLAGE && g.targetBuildingId) {
            const b = this.buildingById.get(g.targetBuildingId);
            if (!b) {
              this.assignNextGuestGoalFromVillage(i);
              continue;
            }
            g.state = GUEST_VISITING_BUILDING;
            g.hidden = true;
            if (b.type === 'rental') {
              g.waitTimer = 4.0 + this.rand() * 3.0;
              g.needsRental = false;
              const spend = 28 * this.modifiers.guestSpendMult;
              this.cash += spend;
              this.dailyVillageRevenue += spend;
            } else if (b.type === 'cafe') {
              g.waitTimer = 6.0 + this.rand() * 4.0;
              const spend = 18 * this.modifiers.guestSpendMult;
              this.cash += spend;
              this.dailyVillageRevenue += spend;
            } else if (b.type === 'esf_school') {
              g.waitTimer = 8.0 + this.rand() * 4.0;
              g.hasDoneEsf = true;
              const spend = 55 * this.modifiers.guestSpendMult;
              this.cash += spend;
              this.dailyVillageRevenue += spend;
            } else if (b.type === 'lodging') {
              this.lodgedGuestsCount++;
              const spend = 125 * this.modifiers.guestSpendMult;
              this.cash += spend;
              this.dailyVillageRevenue += spend;
              g.active = false;
              g.state = GUEST_INACTIVE;
              continue;
            } else {
              g.waitTimer = 2.0;
            }
          } else if (g.state === GUEST_WALKING_TO_LIFT && g.targetLiftId) {
            const rt = this.liftRuntimes.get(g.targetLiftId);
            const lift = this.liftById.get(g.targetLiftId);
            if (!rt || !lift || !lift.isOpen || !skiOpsOpen) {
              this.assignNextGuestGoalFromVillage(i);
            } else {
              g.state = GUEST_QUEUING_LIFT;
              g.waitTimer = 0;
              rt.queue.push(i);
            }
          }
        } else {
          const step = Math.min(dist, walkSpeed * dt);
          g.fx = dx / dist;
          g.fz = dz / dist;
          g.x += g.fx * step;
          g.z += g.fz * step;
          g.y = getHeight(g.x, g.z);
          g.roll = 0;
          g.pitch = 0;
        }
        continue;
      }

      if (g.state === GUEST_VISITING_BUILDING) {
        g.waitTimer -= dt;
        if (g.waitTimer <= 0) {
          const b = g.targetBuildingId ? this.buildingById.get(g.targetBuildingId) : null;
          if (b) {
            g.x = b.position.x + (this.rand() - 0.5) * 8;
            g.z = b.position.z + 9 + this.rand() * 3;
            g.y = getHeight(g.x, g.z);
            if (b.type === 'cafe') {
              g.warmth = 100;
              g.energy = Math.min(100, g.energy + 48);
              g.satisfaction = Math.min(100, g.satisfaction + 12);
            } else if (b.type === 'esf_school') {
              if (g.skill < 3 && this.rand() < 0.9 * this.modifiers.esfSkillGainMult) {
                g.skill = (g.skill + 1) as SkierSkill;
              }
              g.satisfaction = Math.min(100, g.satisfaction + 10);
            }
          }
          g.hidden = false;
          this.assignNextGuestGoalFromVillage(i);
        }
        continue;
      }

      if (g.state === GUEST_QUEUING_LIFT) {
        g.waitTimer += dt;
        if (g.waitTimer > 35) {
          g.satisfaction = Math.max(10, g.satisfaction - 0.35 * dt);
        }
        continue;
      }

      if (g.state === GUEST_SKIING_PISTE && g.targetPisteId) {
        const piste = this.pisteById.get(g.targetPisteId);
        const rt = this.pisteRuntimes.get(g.targetPisteId);
        if (!piste || !rt) {
          this.assignNextGuestGoalFromVillage(i);
          continue;
        }

        if (g.tumbleTimer > 0) {
          g.tumbleTimer -= dt;
          g.roll = 1.2;
          g.pitch = 0;
          continue;
        }

        const localWear = this.getSnowWearAt(g.x, g.z);
        const baseSpeed = 7.4 + g.skill * 3.1;
        const sp = samplePistePolyline(piste, rt, g.pisteDist);
        const slopeFactor = clamp(0.68 + sp.slopePct / 58, 0.68, 1.55);
        const snowFactor = 0.6 + 0.4 * localWear;
        const speedMps = baseSpeed * slopeFactor * snowFactor;

        g.pisteDist += speedMps * dt;
        g.energy = Math.max(0, g.energy - 0.95 * dt);

        // Snow quality satisfaction feedback
        if (localWear < 0.4) {
          g.satisfaction = Math.max(10, g.satisfaction - 0.8 * dt);
        } else if (localWear > 0.82) {
          g.satisfaction = Math.min(100, g.satisfaction + 0.25 * dt);
        }

        // Fall / injury check on worn snow or mismatched steep terrain
        const gradeDiff = gradeToIndex(piste.grade) - g.skill;
        const riskPerSec =
          (localWear < 0.45 ? 0.008 * (1 - localWear) : 0.0012) +
          (gradeDiff > 0 ? 0.011 * gradeDiff : 0);
        if (this.rand() < riskPerSec * dt) {
          if (this.rand() < 0.22 && g.pisteDist > 24 && g.pisteDist < rt.totalLen - 24) {
            g.state = GUEST_FALLEN_INJURED;
            g.injuryTimer = 55;
            g.roll = 1.35;
            g.pitch = 0;
            g.satisfaction = Math.max(5, g.satisfaction - 25);
            continue;
          } else {
            g.tumbleTimer = 1.6 + this.rand() * 1.6;
            g.satisfaction = Math.max(10, g.satisfaction - 4);
            continue;
          }
        }

        // Reached bottom of piste
        if (g.pisteDist >= rt.totalLen) {
          g.targetPisteId = null;

          // Chained piste continuation (if open)
          const chained = getOpenChainedPistesFromPisteBottom(
            this.navGraph,
            piste.id,
            this.openPisteIdSet,
          );
          if (chained.length > 0 && skiOpsOpen && g.energy > 30 && this.rand() < 0.45) {
            this.startGuestOnPiste(i, this.pickBestPisteForSkill(chained, g.skill));
            continue;
          }

          // Direct mid-mountain lift pickup (if not ending in village)
          const nextLifts = getOpenNextLiftsFromPisteBottom(
            this.navGraph,
            piste.id,
            this.openLiftIdSet,
          );
          if (
            !this.navGraph.pisteBottomReachesVillage.has(piste.id) &&
            nextLifts.length > 0 &&
            skiOpsOpen
          ) {
            this.sendGuestToLift(i, nextLifts[Math.floor(this.rand() * nextLifts.length)]);
            continue;
          }

          this.assignNextGuestGoalFromVillage(i);
          continue;
        }

        // Advance position along smooth carving S-turn weave
        const nextSample = samplePistePolyline(piste, rt, g.pisteDist);
        const rx = -nextSample.tz;
        const rz = nextSample.tx;
        const phase = g.pisteDist * g.turnFreq + g.turnPhase;
        const maxLat = piste.width * 0.42;
        const latAmp = Math.min(maxLat, piste.width * g.turnAmpFrac);
        const latOffset = Math.sin(phase) * latAmp;
        const latSlope = Math.cos(phase) * latAmp * g.turnFreq;

        g.x = nextSample.x + rx * latOffset;
        g.z = nextSample.z + rz * latOffset;
        g.y = getHeight(g.x, g.z);

        const vx = nextSample.tx + rx * latSlope;
        const vz = nextSample.tz + rz * latSlope;
        const vLen = Math.hypot(vx, vz) || 1;
        g.fx = vx / vLen;
        g.fz = vz / vLen;
        g.roll = -Math.cos(phase) * 0.24;

        const yBack = getHeight(g.x - g.fx * 0.7, g.z - g.fz * 0.7);
        const yFwd = getHeight(g.x + g.fx * 0.7, g.z + g.fz * 0.7);
        g.pitch = Math.atan2(yBack - yFwd, 1.4);

        // Degrade snow wear grid as skier passes
        g.wearAccum += dt;
        if (g.wearAccum >= 0.22) {
          this.degradeSnowAt(g.x, g.z, 0.022 * g.wearAccum * 4.5);
          g.wearAccum = 0;
        }
        continue;
      }

      if (g.state === GUEST_FALLEN_INJURED) {
        g.injuryTimer -= dt;
        if (g.injuryTimer <= 0) {
          // Unrescued timeout penalty
          this.reputation = clamp(this.reputation - 2.2, 5, 100);
          g.assignedPisteurIdx = -1;
          g.targetPisteId = null;
          g.x = VILLAGE_HUB_POS.x;
          g.z = VILLAGE_HUB_POS.z + 20;
          g.y = getHeight(g.x, g.z);
          this.assignNextGuestGoalFromVillage(i);
          this.pushNote('An injured skier waited too long without patrol rescue (-2.2 rep).', 'warn');
        }
        continue;
      }

      // GUEST_ESCORTED position is driven by the rescuing Pisteur.
    }
  }

  // -------------------------------------------------------------------------
  // Dameuse (Groomer) AI
  // -------------------------------------------------------------------------

  private stepDameuses(dt: number, skiOpsOpen: boolean, hoursPerSec: number): void {
    const nightBoost = skiOpsOpen ? 1.0 : this.fastNight ? 2.6 : 1.5;
    const isDark = this.getNightFactor() > 0.28;

    // Track pistes already claimed by another active groomer so fleet fans out
    const claimedPistes = new Set<string>();
    for (let i = 0; i < MAX_DAMEUSES; i++) {
      const d = this.dameuses[i];
      if (d.active && d.targetPisteId && d.state !== 'parked' && d.state !== 'returning') {
        claimedPistes.add(d.targetPisteId);
      }
    }

    for (let i = 0; i < MAX_DAMEUSES; i++) {
      const g = this.dameuses[i];
      if (!g.active) continue;

      g.beaconPhase += dt * 4.2;
      g.headlightsOn = isDark && g.state !== 'parked';

      if (g.state === 'parked') {
        const targetId = this.pickGroomTargetPiste(skiOpsOpen, claimedPistes);
        if (targetId) {
          g.targetPisteId = targetId;
          claimedPistes.add(targetId);
          g.state = 'transit';
          g.laneSign = i % 2 === 0 ? 1 : -1;
        }
        continue;
      }

      if (g.state === 'returning') {
        const speed = 15.0 * this.modifiers.groomerSpeedMult * nightBoost;
        const dx = g.homeX - g.x;
        const dz = g.homeZ - g.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 3.0) {
          g.x = g.homeX;
          g.z = g.homeZ;
          g.y = getHeight(g.x, g.z);
          g.fx = Math.sin(g.homeYaw);
          g.fz = Math.cos(g.homeYaw);
          g.state = 'parked';
          g.targetPisteId = null;
        } else {
          const step = Math.min(dist, speed * dt);
          g.fx = dx / dist;
          g.fz = dz / dist;
          g.x += g.fx * step;
          g.z += g.fz * step;
          g.y = getHeight(g.x, g.z);
        }
        continue;
      }

      const piste = g.targetPisteId ? this.pisteById.get(g.targetPisteId) : null;
      const rt = g.targetPisteId ? this.pisteRuntimes.get(g.targetPisteId) : null;
      if (!piste || !rt) {
        g.state = 'returning';
        g.targetPisteId = null;
        continue;
      }

      if (g.state === 'transit') {
        const bottom = piste.samples[piste.samples.length - 1];
        const dx = bottom.x - g.x;
        const dz = bottom.z - g.z;
        const dist = Math.hypot(dx, dz);
        const speed = 18.0 * this.modifiers.groomerSpeedMult * nightBoost;
        if (dist <= 4.5) {
          g.pisteDist = rt.totalLen;
          g.state = 'groom_up';
        } else {
          const step = Math.min(dist, speed * dt);
          g.fx = dx / dist;
          g.fz = dz / dist;
          g.x += g.fx * step;
          g.z += g.fz * step;
          g.y = getHeight(g.x, g.z);
        }
        continue;
      }

      const groomSpeed = (6.8 + (piste.priorityGroom ? 1.8 : 0)) * this.modifiers.groomerSpeedMult * nightBoost;
      const groomRadius = 11.5 * this.modifiers.groomerWidthMult;
      const restoreDelta = (0.35 + hoursPerSec * 4.5) * (skiOpsOpen ? 1.0 : 1.8);

      if (g.state === 'groom_up') {
        g.pisteDist -= groomSpeed * dt;
        const sp = samplePistePolyline(piste, rt, Math.max(0, g.pisteDist));
        const rx = -sp.tz;
        const rz = sp.tx;
        const laneOff = g.laneSign * Math.min(4.8, piste.width * 0.22);
        g.x = sp.x + rx * laneOff;
        g.z = sp.z + rz * laneOff;
        g.y = getHeight(g.x, g.z);
        g.fx = -sp.tx;
        g.fz = -sp.tz;
        this.groomSnowAt(g.x, g.z, groomRadius, restoreDelta);

        if (g.pisteDist <= 0) {
          g.pisteDist = 0;
          g.laneSign = -g.laneSign;
          g.state = 'groom_down';
        }
      } else if (g.state === 'groom_down') {
        g.pisteDist += groomSpeed * dt;
        const sp = samplePistePolyline(piste, rt, Math.min(rt.totalLen, g.pisteDist));
        const rx = -sp.tz;
        const rz = sp.tx;
        const laneOff = g.laneSign * Math.min(4.8, piste.width * 0.22);
        g.x = sp.x + rx * laneOff;
        g.z = sp.z + rz * laneOff;
        g.y = getHeight(g.x, g.z);
        g.fx = sp.tx;
        g.fz = sp.tz;
        this.groomSnowAt(g.x, g.z, groomRadius, restoreDelta);

        if (g.pisteDist >= rt.totalLen) {
          // Sweep finished — pick another worn run or head back to garage
          claimedPistes.delete(piste.id);
          const nextId = this.pickGroomTargetPiste(skiOpsOpen, claimedPistes);
          if (nextId) {
            g.targetPisteId = nextId;
            claimedPistes.add(nextId);
            g.state = 'transit';
          } else {
            g.targetPisteId = null;
            g.state = 'returning';
          }
        }
      }
    }
  }

  private pickGroomTargetPiste(
    skiOpsOpen: boolean,
    claimedPistes: Set<string>,
  ): string | null {
    let bestId: string | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < this.pistes.length; i++) {
      const p = this.pistes[i];
      if (claimedPistes.has(p.id)) continue;
      if (p.status === 'avalanche_closed') continue;

      const quality = p.avgSnowQuality;
      const threshold = skiOpsOpen ? (p.priorityGroom ? 92 : 68) : 97;
      if (quality >= threshold) continue;

      const wearUrgency = 100 - quality;
      const score = wearUrgency + (p.priorityGroom ? 45 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestId = p.id;
      }
    }

    return bestId;
  }

  // -------------------------------------------------------------------------
  // Avalanche Risk, Slides & Pisteur AI
  // -------------------------------------------------------------------------

  private stepAvalancheRisk(dt: number, hoursPerSec: number): void {
    const dtHours = dt * hoursPerSec;
    let alertCount = 0;

    for (let i = 0; i < this.pistes.length; i++) {
      const p = this.pistes[i];
      const rt = this.pisteRuntimes.get(p.id);
      if (!rt) continue;

      if (rt.slideCooldown > 0) rt.slideCooldown = Math.max(0, rt.slideCooldown - dt);

      const isAvalancheProne =
        p.grade === 'noire' ||
        p.grade === 'rouge' ||
        (p.grade === 'bleue' && (rt.maxElev > 240 || rt.avgElev > 200));

      if (isAvalancheProne) {
        rt.hoursSinceStabilized += dtHours;
        const elevFactor = clamp((rt.maxElev - 130) / 260, 0.25, 1.45);
        const slopeFactor = clamp(p.maxSlopePct / 44, 0.35, 1.5);
        const timeFactor = 0.65 + Math.min(1.6, rt.hoursSinceStabilized * 0.08);
        const ratePerHour =
          (p.grade === 'noire' ? 4.8 : p.grade === 'rouge' ? 2.6 : 1.1) *
          elevFactor *
          slopeFactor *
          timeFactor *
          this.modifiers.avalancheRiskMult;

        p.avalancheRisk = clamp(p.avalancheRisk + ratePerHour * dtHours, 0, 100);
      } else {
        p.avalancheRisk = Math.max(0, p.avalancheRisk - 1.5 * dtHours);
      }

      if (p.avalancheRisk >= 60 || p.status === 'avalanche_closed') {
        alertCount++;
      }

      // Automatic slide risk when an open run is left above 80% avalanche risk
      if (p.isOpen && p.avalancheRisk > 80 && rt.slideCooldown <= 0) {
        const excess = (p.avalancheRisk - 80) / 20;
        const slideProbPerSec = 0.012 + excess * 0.05;
        if (this.rand() < slideProbPerSec * dt) {
          this.triggerAvalancheSlide(p, rt);
        }
      }
    }

    this.avalancheAlertCount = alertCount;
  }

  private triggerAvalancheSlide(piste: Piste, rt: PisteRuntime): void {
    piste.isOpen = false;
    piste.status = 'avalanche_closed';
    piste.debrisRemaining = 1.0;
    piste.avalancheRisk = 32;
    rt.hoursSinceStabilized = 0;
    rt.slideCooldown = 35;
    this.reputation = clamp(this.reputation - 8, 5, 100);
    this.refreshOpenSets();

    const sp = samplePistePolyline(piste, rt, rt.totalLen * 0.28);
    const sy = getHeight(sp.x, sp.z);
    this.emitSnowPlume(sp.x, sy + 2.0, sp.z, 'slide', 1.55, sp.tx, sp.tz);

    // Roughen snow wear along slide zone
    for (let f = 0.16; f <= 0.56; f += 0.05) {
      const ds = samplePistePolyline(piste, rt, rt.totalLen * f);
      this.degradeSnowAt(ds.x, ds.z, 0.72);
    }

    // Injure up to 2 skiers in the slide path
    let injured = 0;
    for (let i = 0; i < MAX_GUESTS && injured < 2; i++) {
      const g = this.guests[i];
      if (g.active && g.state === GUEST_SKIING_PISTE && g.targetPisteId === piste.id) {
        g.state = GUEST_FALLEN_INJURED;
        g.injuryTimer = 50;
        g.roll = 1.4;
        injured++;
      }
    }

    this.pushNote(
      `AVALANCHE on ${piste.name}! Run closed (-8 rep). Dispatch Patrol to clear debris.`,
      'warn',
    );
  }

  private emitSnowPlume(
    x: number,
    y: number,
    z: number,
    kind: 'blast' | 'slide',
    scale: number,
    dirX: number,
    dirZ: number,
  ): void {
    this.plumes.push({
      id: this.plumeIdCounter++,
      x,
      y,
      z,
      kind,
      age: 0,
      maxAge: kind === 'slide' ? 5.2 : 3.2,
      scale,
      dirX,
      dirZ,
    });
    if (this.plumes.length > 16) this.plumes.shift();
  }

  private stepPlumes(dt: number): void {
    for (let i = this.plumes.length - 1; i >= 0; i--) {
      const p = this.plumes[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.plumes.splice(i, 1);
      }
    }
  }

  private stepPisteurs(dt: number): void {
    const patrolSpeed = 14.5 * this.modifiers.patrolSpeedMult;

    for (let i = 0; i < MAX_PISTEURS; i++) {
      const p = this.pisteurs[i];
      if (!p.active) continue;

      if (p.state === 'station' || p.state === 'patrol') {
        // Priority 1: Rescue unassigned injured skier
        const injuredIdx = this.findUnassignedInjuredGuest();
        if (injuredIdx >= 0) {
          this.guests[injuredIdx].assignedPisteurIdx = i;
          p.targetGuestIdx = injuredIdx;
          p.state = 'to_rescue';
          p.beaconActive = true;
          p.beaconKind = 'rescue';
          continue;
        }

        // Priority 2: Requested / high-risk avalanche control
        const blastPisteId = this.findAvalancheControlTarget();
        if (blastPisteId) {
          const rt = this.pisteRuntimes.get(blastPisteId);
          p.targetPisteId = blastPisteId;
          p.pisteDist = rt ? rt.totalLen * 0.22 : 0;
          p.state = 'to_blast';
          p.beaconActive = true;
          p.beaconKind = 'blast';
          continue;
        }

        // Priority 3: Routine sweeping patrol on open runs
        if (p.state === 'station' && this.openPisteIdSet.size > 0 && this.isSkiOpsOpen()) {
          const arr = Array.from(this.openPisteIdSet);
          p.targetPisteId = arr[i % arr.length];
          p.pisteDist = 0;
          p.state = 'patrol';
          p.beaconActive = false;
          p.beaconKind = 'none';
        }
      }

      if (p.state === 'patrol') {
        const piste = p.targetPisteId ? this.pisteById.get(p.targetPisteId) : null;
        const rt = p.targetPisteId ? this.pisteRuntimes.get(p.targetPisteId) : null;
        if (!piste || !rt || !piste.isOpen || !this.isSkiOpsOpen()) {
          p.state = 'returning';
          p.targetPisteId = null;
          continue;
        }
        p.pisteDist += patrolSpeed * 0.85 * dt;
        if (p.pisteDist >= rt.totalLen) {
          p.pisteDist = 0;
        }
        const sp = samplePistePolyline(piste, rt, p.pisteDist);
        const rx = -sp.tz;
        const rz = sp.tx;
        const edge = Math.sin(p.pisteDist * 0.05 + i) * (piste.width * 0.3);
        p.x = sp.x + rx * edge;
        p.z = sp.z + rz * edge;
        p.y = getHeight(p.x, p.z);
        p.fx = sp.tx;
        p.fz = sp.tz;
        p.roll = -Math.cos(p.pisteDist * 0.05 + i) * 0.16;
        continue;
      }

      if (p.state === 'to_rescue') {
        const g = p.targetGuestIdx >= 0 ? this.guests[p.targetGuestIdx] : null;
        if (!g || !g.active || g.state !== GUEST_FALLEN_INJURED) {
          p.targetGuestIdx = -1;
          p.state = 'station';
          p.beaconActive = false;
          p.beaconKind = 'none';
          continue;
        }
        const dx = g.x - p.x;
        const dz = g.z - p.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 3.0) {
          p.state = 'escort';
          g.state = GUEST_ESCORTED;
          g.roll = 0.25;
        } else {
          const step = Math.min(dist, patrolSpeed * 1.45 * dt);
          p.fx = dx / dist;
          p.fz = dz / dist;
          p.x += p.fx * step;
          p.z += p.fz * step;
          p.y = getHeight(p.x, p.z);
        }
        continue;
      }

      if (p.state === 'escort') {
        const g = p.targetGuestIdx >= 0 ? this.guests[p.targetGuestIdx] : null;
        const tx = VILLAGE_HUB_POS.x;
        const tz = VILLAGE_HUB_POS.z + 18;
        const dx = tx - p.x;
        const dz = tz - p.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 6.0 || !g || !g.active) {
          if (g && g.active) {
            g.assignedPisteurIdx = -1;
            g.targetPisteId = null;
            g.x = tx;
            g.z = tz;
            g.y = getHeight(tx, tz);
            this.reputation = clamp(this.reputation - 0.3, 5, 100);
            this.assignNextGuestGoalFromVillage(p.targetGuestIdx);
          }
          p.targetGuestIdx = -1;
          p.state = 'returning';
          p.beaconActive = false;
          p.beaconKind = 'none';
        } else {
          const step = Math.min(dist, patrolSpeed * 0.9 * dt);
          p.fx = dx / dist;
          p.fz = dz / dist;
          p.x += p.fx * step;
          p.z += p.fz * step;
          p.y = getHeight(p.x, p.z);
          g.x = p.x - p.fx * 1.6;
          g.z = p.z - p.fz * 1.6;
          g.y = getHeight(g.x, g.z);
          g.fx = p.fx;
          g.fz = p.fz;
        }
        continue;
      }

      if (p.state === 'to_blast') {
        const piste = p.targetPisteId ? this.pisteById.get(p.targetPisteId) : null;
        const rt = p.targetPisteId ? this.pisteRuntimes.get(p.targetPisteId) : null;
        if (!piste || !rt) {
          p.targetPisteId = null;
          p.state = 'returning';
          p.beaconActive = false;
          p.beaconKind = 'none';
          continue;
        }
        const sp = samplePistePolyline(piste, rt, p.pisteDist);
        const dx = sp.x - p.x;
        const dz = sp.z - p.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 4.0) {
          p.state = 'blasting';
          p.actionTimer = 1.5;
        } else {
          const step = Math.min(dist, patrolSpeed * 1.55 * dt);
          p.fx = dx / dist;
          p.fz = dz / dist;
          p.x += p.fx * step;
          p.z += p.fz * step;
          p.y = getHeight(p.x, p.z);
        }
        continue;
      }

      if (p.state === 'blasting') {
        p.actionTimer -= dt;
        if (p.actionTimer <= 0) {
          const piste = p.targetPisteId ? this.pisteById.get(p.targetPisteId) : null;
          const rt = p.targetPisteId ? this.pisteRuntimes.get(p.targetPisteId) : null;
          if (piste && rt) {
            const sp = samplePistePolyline(piste, rt, p.pisteDist);
            this.emitSnowPlume(sp.x, getHeight(sp.x, sp.z) + 1.5, sp.z, 'blast', 1.15, sp.tx, sp.tz);
            piste.avalancheRisk = Math.round(6 + this.rand() * 6);
            rt.hoursSinceStabilized = 0;
            rt.controlRequested = false;
            piste.controlDispatched = false;
            if (piste.status === 'avalanche_closed') {
              piste.debrisRemaining = 0;
              piste.status = 'closed';
              this.pushNote(
                `${piste.name} stabilized & cleared — ready to reopen!`,
                'success',
              );
            } else {
              this.pushNote(
                `Avalanche control complete on ${piste.name} (risk ${piste.avalancheRisk}%).`,
                'success',
              );
            }
          }
          p.targetPisteId = null;
          p.state = 'returning';
          p.beaconActive = false;
          p.beaconKind = 'none';
        }
        continue;
      }

      if (p.state === 'returning') {
        const dx = p.homeX - p.x;
        const dz = p.homeZ - p.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 2.5) {
          p.x = p.homeX;
          p.z = p.homeZ;
          p.y = getHeight(p.x, p.z);
          p.fx = Math.sin(p.homeYaw);
          p.fz = Math.cos(p.homeYaw);
          p.roll = 0;
          p.state = 'station';
          p.beaconActive = false;
          p.beaconKind = 'none';
        } else {
          const step = Math.min(dist, patrolSpeed * 1.1 * dt);
          p.fx = dx / dist;
          p.fz = dz / dist;
          p.x += p.fx * step;
          p.z += p.fz * step;
          p.y = getHeight(p.x, p.z);
          p.roll = 0;
        }
      }
    }
  }

  private findUnassignedInjuredGuest(): number {
    for (let i = 0; i < MAX_GUESTS; i++) {
      const g = this.guests[i];
      if (g.active && g.state === GUEST_FALLEN_INJURED && g.assignedPisteurIdx < 0) {
        return i;
      }
    }
    return -1;
  }

  private findAvalancheControlTarget(): string | null {
    // Check if any pisteur is already heading to blast each piste
    const assigned = new Set<string>();
    for (let i = 0; i < MAX_PISTEURS; i++) {
      const p = this.pisteurs[i];
      if (p.active && p.targetPisteId && (p.state === 'to_blast' || p.state === 'blasting')) {
        assigned.add(p.targetPisteId);
      }
    }

    let bestId: string | null = null;
    let bestScore = -1;
    for (let i = 0; i < this.pistes.length; i++) {
      const p = this.pistes[i];
      const rt = this.pisteRuntimes.get(p.id);
      if (!rt || assigned.has(p.id)) continue;

      if (rt.controlRequested || p.status === 'avalanche_closed') {
        return p.id;
      }
      if (p.avalancheRisk >= 62 && p.avalancheRisk > bestScore) {
        bestScore = p.avalancheRisk;
        bestId = p.id;
      }
    }
    return bestId;
  }

  // -------------------------------------------------------------------------
  // Counters & immutable HUD Snapshot
  // -------------------------------------------------------------------------

  private recomputeCounts(): void {
    for (const rt of this.pisteRuntimes.values()) {
      rt.activeSkiers = 0;
    }

    let active = 0;
    let satSum = 0;
    let injured = 0;
    for (let i = 0; i < MAX_GUESTS; i++) {
      const g = this.guests[i];
      if (!g.active) continue;
      active++;
      satSum += g.satisfaction;
      if (g.state === GUEST_FALLEN_INJURED) injured++;
      if (
        (g.state === GUEST_SKIING_PISTE || g.state === GUEST_FALLEN_INJURED) &&
        g.targetPisteId
      ) {
        const rt = this.pisteRuntimes.get(g.targetPisteId);
        if (rt) rt.activeSkiers++;
      }
    }

    for (let i = 0; i < this.pistes.length; i++) {
      const p = this.pistes[i];
      p.activeSkiers = this.pisteRuntimes.get(p.id)?.activeSkiers ?? 0;
    }

    this.activeGuestsCount = active;
    this.avgSatisfaction = active > 0 ? Math.round(satSum / active) : 95;
    this.injuredGuestsCount = injured;
    if (active > this.dailyPeakGuests) this.dailyPeakGuests = active;
  }

  getSnapshot(): ResortSnapshot {
    if (this.buildingsDirty) {
      this.cachedBuildingsRef = this.buildings.map((b) => ({ ...b }));
      this.buildingsDirty = false;
    }

    return {
      seed: this.seed,
      day: this.day,
      timeOfDay: this.timeOfDay,
      speed: this.speed,
      cash: this.cash,
      researchPoints: this.researchPoints,
      reputation: Math.round(this.reputation),
      ticketPrice: this.ticketPrice,
      activeGuests: this.activeGuestsCount,
      maxGuests: this.maxGuestsTarget,
      avgSatisfaction: this.avgSatisfaction,
      pistes: this.pistes.map((p) => ({
        ...p,
        connectedLiftIds: p.connectedLiftIds.slice(),
      })),
      lifts: this.lifts.map((l) => ({
        ...l,
        connectedPisteIds: l.connectedPisteIds.slice(),
      })),
      buildings: this.cachedBuildingsRef,
      unlockedPerks: this.unlockedPerks.slice(),
      pnlHistory: this.pnlHistory.slice(),
      weatherLabel: this.weatherLabel,
      snowConditionPct: this.snowConditionPct,
      avalancheAlertCount: this.avalancheAlertCount,
      fastNight: this.fastNight,
      groomerCount: this.activeGroomerCount,
      pisteurCount: this.activePisteurCount,
      injuredCount: this.injuredGuestsCount,
    };
  }
}

export const simEngine = new SimEngine();
