import { create } from 'zustand';
import { simEngine } from '../sim/engine';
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
  SimSpeed,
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
  syncFromSim: (snapshot: ResortSnapshot) => void;
  setSpeed: (speed: SimSpeed) => void;
  toggleFastNight: () => void;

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
  togglePistePriorityGroom: (id: string) => void;
  toggleLiftOpen: (id: string) => void;
  dispatchPisteur: (pisteId: string) => void;
  deleteEntity: (entity: SelectedEntity) => number;

  triggerCameraPreset: (preset: CameraPreset) => void;
  toggleToolbar: () => void;
  toggleFps: () => void;
  addClearanceZone: (zone: ClearanceZone) => void;
  removeClearanceZone: (id: string) => void;
}

let toastCounter = 1;

function makeToast(message: string, tone: 'info' | 'success' | 'warn'): StatusToast {
  return { id: toastCounter++, message, tone };
}

function flushSimToast(
  set: (partial: Partial<UiState>) => void,
): void {
  const notes = simEngine.drainNotifications();
  if (notes.length > 0) {
    const latest = notes[notes.length - 1];
    set({ statusToast: makeToast(latest.message, latest.tone) });
  }
}

export const useUiStore = create<UiState>((set, get) => ({
  snapshot: simEngine.getSnapshot(),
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
  syncFromSim: (snapshot) => set({ snapshot }),

  setSpeed: (speed) => {
    simEngine.setSpeed(speed);
    set({ snapshot: simEngine.getSnapshot() });
  },

  toggleFastNight: () => {
    simEngine.toggleFastNight();
    set({ snapshot: simEngine.getSnapshot() });
  },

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
    const ok = simEngine.addPiste(piste);
    if (ok) {
      set((s) => ({
        snapshot: simEngine.getSnapshot(),
        clearanceVersion: s.clearanceVersion + 1,
      }));
    }
    flushSimToast(set);
    return ok;
  },

  addLift: (lift) => {
    const ok = simEngine.addLift(lift);
    if (ok) {
      set((s) => ({
        snapshot: simEngine.getSnapshot(),
        clearanceVersion: s.clearanceVersion + 1,
      }));
    }
    flushSimToast(set);
    return ok;
  },

  addBuilding: (building) => {
    const ok = simEngine.addBuilding(building);
    if (ok) {
      set((s) => ({
        snapshot: simEngine.getSnapshot(),
        clearanceVersion: s.clearanceVersion + 1,
      }));
    }
    flushSimToast(set);
    return ok;
  },

  renameEntity: (entity, rawName) => {
    simEngine.renameEntity(entity, rawName);
    set({ snapshot: simEngine.getSnapshot() });
  },

  togglePisteOpen: (id) => {
    simEngine.togglePisteOpen(id);
    set({ snapshot: simEngine.getSnapshot() });
    flushSimToast(set);
  },

  togglePistePriorityGroom: (id) => {
    simEngine.togglePistePriorityGroom(id);
    set({ snapshot: simEngine.getSnapshot() });
    flushSimToast(set);
  },

  toggleLiftOpen: (id) => {
    simEngine.toggleLiftOpen(id);
    set({ snapshot: simEngine.getSnapshot() });
    flushSimToast(set);
  },

  dispatchPisteur: (pisteId) => {
    simEngine.dispatchPisteur(pisteId);
    set({ snapshot: simEngine.getSnapshot() });
    flushSimToast(set);
  },

  deleteEntity: (entity) => {
    const { selectedEntity, hoveredEraseEntity } = get();
    const refund = simEngine.deleteEntity(entity);
    if (refund <= 0) return 0;

    set((s) => ({
      snapshot: simEngine.getSnapshot(),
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
    }));
    flushSimToast(set);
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
