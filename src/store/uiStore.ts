import { create } from 'zustand';
import { createStarterResort } from '../data/buildings';
import { DEFAULT_TERRAIN_SEED } from '../sim/terrain';
import type {
  BuildPreview,
  Building,
  BuildingType,
  CameraPreset,
  ClearanceZone,
  Lift,
  LiftType,
  Piste,
  ResortSnapshot,
  SelectedEntity,
  ToolMode,
} from '../types';

export interface StatusToast {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'warn';
}

export interface UiState {
  snapshot: ResortSnapshot;
  activeTool: ToolMode;
  selectedLiftType: LiftType;
  selectedBuildingType: BuildingType;
  pisteWidth: number;
  buildingRotationY: number;
  selectedEntity: SelectedEntity | null;
  hoveredEraseEntity: SelectedEntity | null;
  buildPreview: BuildPreview | null;
  statusToast: StatusToast | null;

  cameraPreset: CameraPreset;
  cameraTransitionNonce: number;
  toolbarCollapsed: boolean;
  showFps: boolean;
  clearanceZones: ClearanceZone[];
  clearanceVersion: number;

  setSnapshot: (snapshot: ResortSnapshot) => void;
  setActiveTool: (tool: ToolMode) => void;
  setSelectedLiftType: (liftType: LiftType) => void;
  setSelectedBuildingType: (buildingType: BuildingType) => void;
  setPisteWidth: (width: number) => void;
  rotateBuildingPreview: (deltaRad: number) => void;
  setSelectedEntity: (entity: SelectedEntity | null) => void;
  setHoveredEraseEntity: (entity: SelectedEntity | null) => void;
  setBuildPreview: (preview: BuildPreview | null) => void;
  showToast: (message: string, tone?: 'info' | 'success' | 'warn') => void;
  clearToast: () => void;

  addPiste: (piste: Piste) => boolean;
  addLift: (lift: Lift) => boolean;
  addBuilding: (building: Building) => boolean;
  renameEntity: (entity: SelectedEntity, name: string) => void;
  togglePisteOpen: (id: string) => void;
  toggleLiftOpen: (id: string) => void;
  deleteEntity: (entity: SelectedEntity) => number;

  triggerCameraPreset: (preset: CameraPreset) => void;
  toggleToolbar: () => void;
  toggleFps: () => void;
  addClearanceZone: (zone: ClearanceZone) => void;
  removeClearanceZone: (id: string) => void;
}

const STARTER = createStarterResort();
let toastCounter = 1;

const INITIAL_SNAPSHOT: ResortSnapshot = {
  seed: DEFAULT_TERRAIN_SEED,
  day: 1,
  timeOfDay: 9.5,
  speed: 1,
  cash: 150000,
  researchPoints: 0,
  reputation: 50,
  ticketPrice: 48,
  activeGuests: 0,
  maxGuests: 0,
  avgSatisfaction: 100,
  pistes: STARTER.pistes,
  lifts: STARTER.lifts,
  buildings: STARTER.buildings,
  unlockedPerks: [],
  pnlHistory: [],
  weatherLabel: 'Alpine Sun',
  snowConditionPct: 100,
  avalancheAlertCount: 0,
};

function makeToast(message: string, tone: 'info' | 'success' | 'warn'): StatusToast {
  return { id: toastCounter++, message, tone };
}

function formatEuro(amount: number): string {
  return `€${Math.round(amount).toLocaleString('en-US')}`;
}

export const useUiStore = create<UiState>((set, get) => ({
  snapshot: INITIAL_SNAPSHOT,
  activeTool: 'select',
  selectedLiftType: 'chair_fixed',
  selectedBuildingType: 'cafe',
  pisteWidth: 22,
  buildingRotationY: Math.PI,
  selectedEntity: null,
  hoveredEraseEntity: null,
  buildPreview: null,
  statusToast: null,

  cameraPreset: 'overview',
  cameraTransitionNonce: 0,
  toolbarCollapsed: false,
  showFps: false,
  clearanceZones: [],
  clearanceVersion: 1,

  setSnapshot: (snapshot) => set({ snapshot }),

  setActiveTool: (activeTool) =>
    set((s) => ({
      activeTool,
      hoveredEraseEntity: null,
      buildPreview: null,
      selectedEntity: activeTool === 'select' ? s.selectedEntity : null,
    })),

  setSelectedLiftType: (selectedLiftType) =>
    set({ selectedLiftType, buildPreview: null }),

  setSelectedBuildingType: (selectedBuildingType) =>
    set({ selectedBuildingType, buildPreview: null }),

  setPisteWidth: (pisteWidth) => set({ pisteWidth }),

  rotateBuildingPreview: (deltaRad) =>
    set((s) => ({
      buildingRotationY: (s.buildingRotationY + deltaRad) % (Math.PI * 2),
    })),

  setSelectedEntity: (selectedEntity) => set({ selectedEntity }),
  setHoveredEraseEntity: (hoveredEraseEntity) => set({ hoveredEraseEntity }),
  setBuildPreview: (buildPreview) => set({ buildPreview }),

  showToast: (message, tone = 'info') =>
    set({ statusToast: makeToast(message, tone) }),
  clearToast: () => set({ statusToast: null }),

  addPiste: (piste) => {
    const { snapshot } = get();
    if (snapshot.cash < piste.buildCost) {
      set({
        statusToast: makeToast(
          `Not enough funds (${formatEuro(piste.buildCost)} needed).`,
          'warn',
        ),
      });
      return false;
    }
    set((s) => ({
      snapshot: {
        ...s.snapshot,
        cash: s.snapshot.cash - piste.buildCost,
        pistes: [...s.snapshot.pistes, piste],
      },
      clearanceVersion: s.clearanceVersion + 1,
      statusToast: makeToast(
        `Built ${piste.name} (-${formatEuro(piste.buildCost)}).`,
        'success',
      ),
    }));
    return true;
  },

  addLift: (lift) => {
    const { snapshot } = get();
    if (snapshot.cash < lift.buildCost) {
      set({
        statusToast: makeToast(
          `Not enough funds (${formatEuro(lift.buildCost)} needed).`,
          'warn',
        ),
      });
      return false;
    }
    set((s) => ({
      snapshot: {
        ...s.snapshot,
        cash: s.snapshot.cash - lift.buildCost,
        lifts: [...s.snapshot.lifts, lift],
      },
      clearanceVersion: s.clearanceVersion + 1,
      statusToast: makeToast(
        `Built ${lift.name} (-${formatEuro(lift.buildCost)}).`,
        'success',
      ),
    }));
    return true;
  },

  addBuilding: (building) => {
    const { snapshot } = get();
    if (snapshot.cash < building.buildCost) {
      set({
        statusToast: makeToast(
          `Not enough funds (${formatEuro(building.buildCost)} needed).`,
          'warn',
        ),
      });
      return false;
    }
    set((s) => ({
      snapshot: {
        ...s.snapshot,
        cash: s.snapshot.cash - building.buildCost,
        buildings: [...s.snapshot.buildings, building],
      },
      clearanceVersion: s.clearanceVersion + 1,
      statusToast: makeToast(
        `Built ${building.name} (-${formatEuro(building.buildCost)}).`,
        'success',
      ),
    }));
    return true;
  },

  renameEntity: (entity, rawName) => {
    const trimmed = rawName.trim().slice(0, 42);
    if (!trimmed) return;
    set((s) => {
      if (entity.kind === 'piste') {
        return {
          snapshot: {
            ...s.snapshot,
            pistes: s.snapshot.pistes.map((p) =>
              p.id === entity.id ? { ...p, name: trimmed } : p,
            ),
          },
        };
      }
      if (entity.kind === 'lift') {
        return {
          snapshot: {
            ...s.snapshot,
            lifts: s.snapshot.lifts.map((l) =>
              l.id === entity.id ? { ...l, name: trimmed } : l,
            ),
          },
        };
      }
      return {
        snapshot: {
          ...s.snapshot,
          buildings: s.snapshot.buildings.map((b) =>
            b.id === entity.id ? { ...b, name: trimmed } : b,
          ),
        },
      };
    });
  },

  togglePisteOpen: (id) =>
    set((s) => ({
      snapshot: {
        ...s.snapshot,
        pistes: s.snapshot.pistes.map((p) => {
          if (p.id !== id) return p;
          const nextOpen = !p.isOpen;
          return {
            ...p,
            isOpen: nextOpen,
            status: nextOpen ? 'open' : 'closed',
          };
        }),
      },
    })),

  toggleLiftOpen: (id) =>
    set((s) => ({
      snapshot: {
        ...s.snapshot,
        lifts: s.snapshot.lifts.map((l) =>
          l.id === id ? { ...l, isOpen: !l.isOpen } : l,
        ),
      },
    })),

  deleteEntity: (entity) => {
    const { snapshot, selectedEntity, hoveredEraseEntity } = get();
    let refund = 0;
    let label = '';
    let nextPistes = snapshot.pistes;
    let nextLifts = snapshot.lifts;
    let nextBuildings = snapshot.buildings;

    if (entity.kind === 'piste') {
      const target = snapshot.pistes.find((p) => p.id === entity.id);
      if (!target) return 0;
      refund = Math.round(target.buildCost * 0.5);
      label = target.name;
      nextPistes = snapshot.pistes.filter((p) => p.id !== entity.id);
    } else if (entity.kind === 'lift') {
      const target = snapshot.lifts.find((l) => l.id === entity.id);
      if (!target) return 0;
      refund = Math.round(target.buildCost * 0.5);
      label = target.name;
      nextLifts = snapshot.lifts.filter((l) => l.id !== entity.id);
    } else {
      const target = snapshot.buildings.find((b) => b.id === entity.id);
      if (!target) return 0;
      refund = Math.round(target.buildCost * 0.5);
      label = target.name;
      nextBuildings = snapshot.buildings.filter((b) => b.id !== entity.id);
    }

    set((s) => ({
      snapshot: {
        ...s.snapshot,
        cash: s.snapshot.cash + refund,
        pistes: nextPistes,
        lifts: nextLifts,
        buildings: nextBuildings,
      },
      selectedEntity:
        selectedEntity &&
        selectedEntity.kind === entity.kind &&
        selectedEntity.id === entity.id
          ? null
          : selectedEntity,
      hoveredEraseEntity:
        hoveredEraseEntity &&
        hoveredEraseEntity.kind === entity.kind &&
        hoveredEraseEntity.id === entity.id
          ? null
          : hoveredEraseEntity,
      clearanceVersion: s.clearanceVersion + 1,
      statusToast: makeToast(
        `Removed ${label} (+${formatEuro(refund)} refund).`,
        'info',
      ),
    }));

    return refund;
  },

  triggerCameraPreset: (cameraPreset) =>
    set((s) => ({
      cameraPreset,
      cameraTransitionNonce: s.cameraTransitionNonce + 1,
    })),
  toggleToolbar: () => set((s) => ({ toolbarCollapsed: !s.toolbarCollapsed })),
  toggleFps: () => set((s) => ({ showFps: !s.showFps })),
  addClearanceZone: (zone) =>
    set((s) => ({
      clearanceZones: [...s.clearanceZones, zone],
      clearanceVersion: s.clearanceVersion + 1,
    })),
  removeClearanceZone: (id) =>
    set((s) => ({
      clearanceZones: s.clearanceZones.filter((z) => z.id !== id),
      clearanceVersion: s.clearanceVersion + 1,
    })),
}));
