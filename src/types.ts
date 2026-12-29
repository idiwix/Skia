export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type PisteGrade = 'verte' | 'bleue' | 'rouge' | 'noire';

export type PisteStatus = 'open' | 'closed' | 'avalanche_closed';

export interface Piste {
  id: string;
  name: string;
  controlPoints: Vec3[];
  samples: Vec3[];
  width: number;
  grade: PisteGrade;
  avgSlopePct: number;
  maxSlopePct: number;
  lengthM: number;
  verticalDropM: number;
  isOpen: boolean;
  status: PisteStatus;
  buildCost: number;
  avalancheRisk: number;
  avgSnowQuality: number;
  connectedLiftIds: string[];
  activeSkiers: number;
  priorityGroom: boolean;
  isConnected: boolean;
  connectionHint?: string;
  debrisRemaining?: number;
  controlDispatched?: boolean;
  createdDay: number;
}

export type LiftType =
  | 'chair_fixed'
  | 'gondola'
  | 'chair_detach'
  | 'gondola_express';

export interface LiftPylon {
  x: number;
  y: number;
  z: number;
  height: number;
  t: number;
}

export interface Lift {
  id: string;
  name: string;
  type: LiftType;
  basePos: Vec3;
  topPos: Vec3;
  pylons: LiftPylon[];
  lengthM: number;
  verticalGainM: number;
  capacityPerHour: number;
  speedMps: number;
  carrierCount: number;
  queueCount: number;
  isOpen: boolean;
  dailyUpkeep: number;
  buildCost: number;
  isConnected: boolean;
  connectionHint?: string;
  connectedPisteIds: string[];
  createdDay: number;
}

export type BuildingType =
  | 'cafe'
  | 'rental'
  | 'lodging'
  | 'esf_school'
  | 'depot'
  | 'patrol_hut';

export interface Building {
  id: string;
  type: BuildingType;
  name: string;
  position: Vec3;
  rotationY: number;
  footprintRadius: number;
  level: number;
  dailyUpkeep: number;
  buildCost: number;
  createdDay: number;
}

export type ModifierKey =
  | 'ticketPriceMult'
  | 'guestArrivalMult'
  | 'guestPatienceMult'
  | 'guestSpendMult'
  | 'liftSpeedMult'
  | 'liftCapacityMult'
  | 'liftUpkeepMult'
  | 'liftBuildCostMult'
  | 'pisteBuildCostMult'
  | 'pisteSnowWearMult'
  | 'groomerSpeedMult'
  | 'groomerWidthMult'
  | 'groomerCountBonus'
  | 'patrolSpeedMult'
  | 'patrolCountBonus'
  | 'avalancheRiskMult'
  | 'buildingRevenueMult'
  | 'buildingUpkeepMult'
  | 'esfSkillGainMult'
  | 'lodgingCapacityBonus'
  | 'rpGainMult'
  | 'reputationGainMult';

export type PerkCategory =
  | 'lifts'
  | 'pistes'
  | 'village'
  | 'operations'
  | 'alpine_prestige';

export interface PerkDef {
  id: string;
  name: string;
  description: string;
  category: PerkCategory;
  tier: 1 | 2 | 3 | 4;
  costRP: number;
  requires: string[];
  modifiers: Partial<Record<ModifierKey, number>>;
}

export type ToolMode = 'select' | 'piste' | 'lift' | 'village' | 'erase';

export type EntityKind = 'piste' | 'lift' | 'building';

export interface SelectedEntity {
  kind: EntityKind;
  id: string;
}

export type BuildPreview =
  | {
      mode: 'piste';
      grade: PisteGrade;
      lengthM: number;
      verticalDropM: number;
      avgSlopePct: number;
      maxSlopePct: number;
      cost: number;
      valid: boolean;
      reason?: string;
      autoFlipped: boolean;
    }
  | {
      mode: 'lift';
      liftType: LiftType;
      carrierLabel: string;
      lengthM: number;
      verticalGainM: number;
      pylonCount: number;
      capacityPerHour: number;
      cost: number;
      valid: boolean;
      reason?: string;
      awaitingSecondPoint?: boolean;
    }
  | {
      mode: 'village';
      buildingType: BuildingType;
      label: string;
      cost: number;
      slopePct: number;
      valid: boolean;
      reason?: string;
    }
  | {
      mode: 'erase';
      entityKind: EntityKind;
      name: string;
      refund: number;
    };

export type CameraPreset = 'village' | 'mid_station' | 'summit' | 'overview';

export type SimSpeed = 0 | 1 | 2 | 3;

export interface DailyPnL {
  day: number;
  ticketRevenue: number;
  villageRevenue: number;
  liftUpkeep: number;
  buildingUpkeep: number;
  opsUpkeep: number;
  netProfit: number;
  peakGuests: number;
}

export interface ResortSnapshot {
  seed: number;
  day: number;
  timeOfDay: number; // Hours in [0, 24)
  speed: SimSpeed;
  cash: number;
  researchPoints: number;
  reputation: number;
  ticketPrice: number;
  activeGuests: number;
  maxGuests: number;
  avgSatisfaction: number;
  pistes: Piste[];
  lifts: Lift[];
  buildings: Building[];
  unlockedPerks: string[];
  pnlHistory: DailyPnL[];
  weatherLabel: string;
  snowConditionPct: number;
  avalancheAlertCount: number;
  fastNight: boolean;
  groomerCount: number;
  pisteurCount: number;
  injuredCount: number;
}

export type SkierSkill = 0 | 1 | 2 | 3;

export interface ClearanceZone {
  id: string;
  x: number;
  z: number;
  radius: number;
}

export type ClearancePredicate = (x: number, z: number) => boolean;

export interface SaveData {
  schemaVersion: number;
  savedAt: string;
  seed: number;
  day: number;
  timeOfDay: number;
  cash: number;
  researchPoints: number;
  reputation: number;
  ticketPrice: number;
  pistes: Piste[];
  lifts: Lift[];
  buildings: Building[];
  unlockedPerks: string[];
  pnlHistory: DailyPnL[];
  settings: {
    muted: boolean;
    showFps: boolean;
    quality: 'low' | 'medium' | 'high';
  };
}
