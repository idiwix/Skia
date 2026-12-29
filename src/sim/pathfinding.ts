/**
 * src/sim/pathfinding.ts
 *
 * Lightweight pure-TS resort navigation graph connecting:
 *   Village Hub → Lifts (base → top) → Piste tops (radius snapping ~28m)
 *   → Piste bottoms → Village Hub or next Lift base (or chained Piste top).
 *
 * Zero Three.js, React, or DOM imports.
 */
import type { Lift, Piste, Vec2 } from '../types';
import {
  VILLAGE_CENTER_X,
  VILLAGE_CENTER_Z,
  isInVillageZone,
} from './terrain';

export const PISTE_TOP_SNAP_RADIUS_M = 28;
export const LIFT_TRANSFER_RADIUS_M = 34;
export const PISTE_BOTTOM_LIFT_RADIUS_M = 38;

export const VILLAGE_HUB_POS: Vec2 = {
  x: VILLAGE_CENTER_X,
  z: VILLAGE_CENTER_Z - 38, // Front de neige plaza (0, 432)
};

export interface ConnectivityInfo {
  connected: boolean;
  hint?: string;
}

export interface ResortNavGraph {
  liftTopToPisteIds: Map<string, string[]>;
  pisteTopFromLiftIds: Map<string, string[]>;
  liftTopToNextLiftIds: Map<string, string[]>;
  pisteBottomToLiftIds: Map<string, string[]>;
  pisteBottomToPisteIds: Map<string, string[]>;
  pisteBottomReachesVillage: Set<string>;
  liftBaseFromVillage: Set<string>;
  reachableLiftIds: Set<string>;
  reachablePisteIds: Set<string>;
  pisteConnectivity: Map<string, ConnectivityInfo>;
  liftConnectivity: Map<string, ConnectivityInfo>;
}

function distXZ(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

function pushUnique(map: Map<string, string[]>, key: string, value: string): void {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  if (!list.includes(value)) {
    list.push(value);
  }
}

/**
 * True inside the Village Hub / Front de Neige pickup zone so starter lifts
 * and piste bottoms at z ≈ 394–400 connect seamlessly to the village.
 */
export function isNearVillageHub(x: number, z: number): boolean {
  if (isInVillageZone(x, z)) return true;
  return (
    Math.abs(x - VILLAGE_CENTER_X) <= 220 &&
    z >= 350 &&
    z <= 580
  );
}

/**
 * Builds the deterministic resort navigation graph across all pistes and lifts,
 * running a structural BFS from the Village Hub to compute connectivity hints.
 */
export function buildResortNavGraph(pistes: Piste[], lifts: Lift[]): ResortNavGraph {
  const liftTopToPisteIds = new Map<string, string[]>();
  const pisteTopFromLiftIds = new Map<string, string[]>();
  const liftTopToNextLiftIds = new Map<string, string[]>();
  const pisteBottomToLiftIds = new Map<string, string[]>();
  const pisteBottomToPisteIds = new Map<string, string[]>();
  const pisteBottomReachesVillage = new Set<string>();
  const liftBaseFromVillage = new Set<string>();

  for (let i = 0; i < lifts.length; i++) {
    const lift = lifts[i];
    liftTopToPisteIds.set(lift.id, []);
    liftTopToNextLiftIds.set(lift.id, []);
    if (isNearVillageHub(lift.basePos.x, lift.basePos.z)) {
      liftBaseFromVillage.add(lift.id);
    }
  }

  for (let i = 0; i < pistes.length; i++) {
    const piste = pistes[i];
    pisteTopFromLiftIds.set(piste.id, []);
    pisteBottomToLiftIds.set(piste.id, []);
    pisteBottomToPisteIds.set(piste.id, []);
    if (piste.samples.length === 0) continue;
    const end = piste.samples[piste.samples.length - 1];
    if (isNearVillageHub(end.x, end.z)) {
      pisteBottomReachesVillage.add(piste.id);
    }
  }

  // Lift top -> Piste top (28m radius snapping)
  for (let li = 0; li < lifts.length; li++) {
    const lift = lifts[li];
    for (let pi = 0; pi < pistes.length; pi++) {
      const piste = pistes[pi];
      if (piste.samples.length === 0) continue;
      const start = piste.samples[0];
      if (
        distXZ(lift.topPos.x, lift.topPos.z, start.x, start.z) <=
        PISTE_TOP_SNAP_RADIUS_M
      ) {
        pushUnique(liftTopToPisteIds, lift.id, piste.id);
        pushUnique(pisteTopFromLiftIds, piste.id, lift.id);
      }
    }
  }

  // Lift top -> Next Lift base (multi-stage lift transfer, 34m)
  for (let i = 0; i < lifts.length; i++) {
    const liftA = lifts[i];
    for (let j = 0; j < lifts.length; j++) {
      if (i === j) continue;
      const liftB = lifts[j];
      if (
        distXZ(liftA.topPos.x, liftA.topPos.z, liftB.basePos.x, liftB.basePos.z) <=
        LIFT_TRANSFER_RADIUS_M
      ) {
        pushUnique(liftTopToNextLiftIds, liftA.id, liftB.id);
      }
    }
  }

  // Piste bottom -> Lift base (38m direct, or all village-based lifts if ending in village)
  for (let pi = 0; pi < pistes.length; pi++) {
    const piste = pistes[pi];
    if (piste.samples.length === 0) continue;
    const end = piste.samples[piste.samples.length - 1];
    const inVillage = pisteBottomReachesVillage.has(piste.id);

    for (let li = 0; li < lifts.length; li++) {
      const lift = lifts[li];
      const directDist = distXZ(end.x, end.z, lift.basePos.x, lift.basePos.z);
      if (
        directDist <= PISTE_BOTTOM_LIFT_RADIUS_M ||
        (inVillage && liftBaseFromVillage.has(lift.id))
      ) {
        pushUnique(pisteBottomToLiftIds, piste.id, lift.id);
      }
    }
  }

  // Piste bottom -> Chained Piste top (28m radius snapping)
  for (let i = 0; i < pistes.length; i++) {
    const pA = pistes[i];
    if (pA.samples.length === 0) continue;
    const endA = pA.samples[pA.samples.length - 1];
    for (let j = 0; j < pistes.length; j++) {
      if (i === j) continue;
      const pB = pistes[j];
      if (pB.samples.length === 0) continue;
      const startB = pB.samples[0];
      if (
        distXZ(endA.x, endA.z, startB.x, startB.z) <= PISTE_TOP_SNAP_RADIUS_M
      ) {
        pushUnique(pisteBottomToPisteIds, pA.id, pB.id);
      }
    }
  }

  // Structural BFS from Village Hub (ignoring live open/closed toggles so
  // players see structural disconnection hints rather than manual-close noise).
  const reachableLiftIds = new Set<string>();
  const reachablePisteIds = new Set<string>();
  const liftQueue: string[] = [];
  const pisteQueue: string[] = [];

  for (const liftId of liftBaseFromVillage) {
    if (!reachableLiftIds.has(liftId)) {
      reachableLiftIds.add(liftId);
      liftQueue.push(liftId);
    }
  }

  while (liftQueue.length > 0 || pisteQueue.length > 0) {
    while (liftQueue.length > 0) {
      const liftId = liftQueue.shift()!;
      const topPistes = liftTopToPisteIds.get(liftId);
      if (topPistes) {
        for (let i = 0; i < topPistes.length; i++) {
          const pid = topPistes[i];
          if (!reachablePisteIds.has(pid)) {
            reachablePisteIds.add(pid);
            pisteQueue.push(pid);
          }
        }
      }
      const nextLifts = liftTopToNextLiftIds.get(liftId);
      if (nextLifts) {
        for (let i = 0; i < nextLifts.length; i++) {
          const lid = nextLifts[i];
          if (!reachableLiftIds.has(lid)) {
            reachableLiftIds.add(lid);
            liftQueue.push(lid);
          }
        }
      }
    }

    while (pisteQueue.length > 0) {
      const pisteId = pisteQueue.shift()!;
      const nextLifts = pisteBottomToLiftIds.get(pisteId);
      if (nextLifts) {
        for (let i = 0; i < nextLifts.length; i++) {
          const lid = nextLifts[i];
          if (!reachableLiftIds.has(lid)) {
            reachableLiftIds.add(lid);
            liftQueue.push(lid);
          }
        }
      }
      const chained = pisteBottomToPisteIds.get(pisteId);
      if (chained) {
        for (let i = 0; i < chained.length; i++) {
          const pid = chained[i];
          if (!reachablePisteIds.has(pid)) {
            reachablePisteIds.add(pid);
            pisteQueue.push(pid);
          }
        }
      }
    }
  }

  // Reverse helper: does a piste have any feeder piste ending near its top?
  const pisteHasFeederPiste = new Set<string>();
  for (const [, targets] of pisteBottomToPisteIds) {
    for (let i = 0; i < targets.length; i++) {
      pisteHasFeederPiste.add(targets[i]);
    }
  }

  // Build non-blocking connectivity hints for every piste.
  const pisteConnectivity = new Map<string, ConnectivityInfo>();
  for (let i = 0; i < pistes.length; i++) {
    const piste = pistes[i];
    const feederLifts = pisteTopFromLiftIds.get(piste.id) ?? [];
    const hasTopAccess = feederLifts.length > 0 || pisteHasFeederPiste.has(piste.id);
    const hasExit =
      pisteBottomReachesVillage.has(piste.id) ||
      (pisteBottomToLiftIds.get(piste.id)?.length ?? 0) > 0 ||
      (pisteBottomToPisteIds.get(piste.id)?.length ?? 0) > 0;

    if (!hasTopAccess) {
      pisteConnectivity.set(piste.id, {
        connected: false,
        hint: 'No lift top within 28 m of piste start — skiers cannot reach this run.',
      });
    } else if (!reachablePisteIds.has(piste.id)) {
      pisteConnectivity.set(piste.id, {
        connected: false,
        hint: 'Feeder lift is not reachable from the Village Hub.',
      });
    } else if (!hasExit) {
      pisteConnectivity.set(piste.id, {
        connected: false,
        hint: 'Run ends away from the Village and lift bases — extend downhill or add a lift.',
      });
    } else {
      pisteConnectivity.set(piste.id, { connected: true });
    }
  }

  // Build non-blocking connectivity hints for every lift.
  const liftConnectivity = new Map<string, ConnectivityInfo>();
  for (let i = 0; i < lifts.length; i++) {
    const lift = lifts[i];
    const topPistes = liftTopToPisteIds.get(lift.id) ?? [];
    const transferLifts = liftTopToNextLiftIds.get(lift.id) ?? [];
    const isReachable = reachableLiftIds.has(lift.id);

    if (!isReachable) {
      liftConnectivity.set(lift.id, {
        connected: false,
        hint: 'Base station cannot be reached from the Village Hub.',
      });
    } else if (topPistes.length === 0 && transferLifts.length === 0) {
      liftConnectivity.set(lift.id, {
        connected: false,
        hint: 'No piste start within 28 m of top station — carve a run from the top.',
      });
    } else {
      liftConnectivity.set(lift.id, { connected: true });
    }
  }

  return {
    liftTopToPisteIds,
    pisteTopFromLiftIds,
    liftTopToNextLiftIds,
    pisteBottomToLiftIds,
    pisteBottomToPisteIds,
    pisteBottomReachesVillage,
    liftBaseFromVillage,
    reachableLiftIds,
    reachablePisteIds,
    pisteConnectivity,
    liftConnectivity,
  };
}

/**
 * Applies auto-linked lift/piste IDs and connectivity hints onto the mutable
 * piste and lift arrays in place.
 */
export function applyNavGraphLinks(
  pistes: Piste[],
  lifts: Lift[],
  graph: ResortNavGraph,
): void {
  for (let i = 0; i < pistes.length; i++) {
    const p = pistes[i];
    const info = graph.pisteConnectivity.get(p.id) ?? { connected: false };
    p.connectedLiftIds = (graph.pisteTopFromLiftIds.get(p.id) ?? []).slice();
    p.isConnected = info.connected;
    p.connectionHint = info.hint;
  }

  for (let i = 0; i < lifts.length; i++) {
    const l = lifts[i];
    const info = graph.liftConnectivity.get(l.id) ?? { connected: false };
    l.connectedPisteIds = (graph.liftTopToPisteIds.get(l.id) ?? []).slice();
    l.isConnected = info.connected;
    l.connectionHint = info.hint;
  }
}

export interface OpenLiftRoute {
  liftIds: string[];
  feederPisteIds: string[];
}

/**
 * BFS from Village Hub using ONLY currently open lifts and open pistes to find
 * a route to `targetPisteId`. Returns the ordered lift IDs (first element is
 * the village lift to board) or null if unreachable.
 */
export function findOpenLiftRouteToPiste(
  graph: ResortNavGraph,
  targetPisteId: string,
  openLiftIds: Set<string>,
  openPisteIds: Set<string>,
): OpenLiftRoute | null {
  if (!openPisteIds.has(targetPisteId)) return null;

  interface NodeState {
    kind: 'lift' | 'piste';
    id: string;
    liftIds: string[];
    feederPisteIds: string[];
  }

  const visitedLifts = new Set<string>();
  const visitedPistes = new Set<string>();
  const queue: NodeState[] = [];

  for (const liftId of graph.liftBaseFromVillage) {
    if (!openLiftIds.has(liftId)) continue;
    visitedLifts.add(liftId);
    queue.push({
      kind: 'lift',
      id: liftId,
      liftIds: [liftId],
      feederPisteIds: [],
    });
  }

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr.kind === 'lift') {
      const topPistes = graph.liftTopToPisteIds.get(curr.id);
      if (topPistes) {
        for (let i = 0; i < topPistes.length; i++) {
          const pid = topPistes[i];
          if (!openPisteIds.has(pid)) continue;
          if (pid === targetPisteId) {
            return {
              liftIds: curr.liftIds,
              feederPisteIds: curr.feederPisteIds,
            };
          }
          if (!visitedPistes.has(pid)) {
            visitedPistes.add(pid);
            queue.push({
              kind: 'piste',
              id: pid,
              liftIds: curr.liftIds,
              feederPisteIds: [...curr.feederPisteIds, pid],
            });
          }
        }
      }
      const nextLifts = graph.liftTopToNextLiftIds.get(curr.id);
      if (nextLifts) {
        for (let i = 0; i < nextLifts.length; i++) {
          const lid = nextLifts[i];
          if (!openLiftIds.has(lid) || visitedLifts.has(lid)) continue;
          visitedLifts.add(lid);
          queue.push({
            kind: 'lift',
            id: lid,
            liftIds: [...curr.liftIds, lid],
            feederPisteIds: curr.feederPisteIds,
          });
        }
      }
    } else {
      const chained = graph.pisteBottomToPisteIds.get(curr.id);
      if (chained) {
        for (let i = 0; i < chained.length; i++) {
          const pid = chained[i];
          if (!openPisteIds.has(pid)) continue;
          if (pid === targetPisteId) {
            return {
              liftIds: curr.liftIds,
              feederPisteIds: curr.feederPisteIds,
            };
          }
          if (!visitedPistes.has(pid)) {
            visitedPistes.add(pid);
            queue.push({
              kind: 'piste',
              id: pid,
              liftIds: curr.liftIds,
              feederPisteIds: [...curr.feederPisteIds, pid],
            });
          }
        }
      }
      const nextLifts = graph.pisteBottomToLiftIds.get(curr.id);
      if (nextLifts) {
        for (let i = 0; i < nextLifts.length; i++) {
          const lid = nextLifts[i];
          if (!openLiftIds.has(lid) || visitedLifts.has(lid)) continue;
          visitedLifts.add(lid);
          queue.push({
            kind: 'lift',
            id: lid,
            liftIds: [...curr.liftIds, lid],
            feederPisteIds: curr.feederPisteIds,
          });
        }
      }
    }
  }

  return null;
}

export function getOpenReachablePistesFromLiftTop(
  graph: ResortNavGraph,
  liftId: string,
  openPisteIds: Set<string>,
): string[] {
  const list = graph.liftTopToPisteIds.get(liftId);
  if (!list) return [];
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    if (openPisteIds.has(list[i])) out.push(list[i]);
  }
  return out;
}

export function getOpenTransferLiftsFromLiftTop(
  graph: ResortNavGraph,
  liftId: string,
  openLiftIds: Set<string>,
): string[] {
  const list = graph.liftTopToNextLiftIds.get(liftId);
  if (!list) return [];
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    if (openLiftIds.has(list[i])) out.push(list[i]);
  }
  return out;
}

export function getOpenNextLiftsFromPisteBottom(
  graph: ResortNavGraph,
  pisteId: string,
  openLiftIds: Set<string>,
): string[] {
  const list = graph.pisteBottomToLiftIds.get(pisteId);
  if (!list) return [];
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    if (openLiftIds.has(list[i])) out.push(list[i]);
  }
  return out;
}

export function getOpenChainedPistesFromPisteBottom(
  graph: ResortNavGraph,
  pisteId: string,
  openPisteIds: Set<string>,
): string[] {
  const list = graph.pisteBottomToPisteIds.get(pisteId);
  if (!list) return [];
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    if (openPisteIds.has(list[i])) out.push(list[i]);
  }
  return out;
}
