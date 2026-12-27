import { create } from 'zustand';
import { DEFAULT_TERRAIN_SEED } from '../sim/terrain';
import type {
  CameraPreset,
  ClearanceZone,
  ResortSnapshot,
  ToolMode,
} from '../types';

export interface UiState {
  snapshot: ResortSnapshot;
  activeTool: ToolMode;
  cameraPreset: CameraPreset;
  cameraTransitionNonce: number;
  toolbarCollapsed: boolean;
  showFps: boolean;
  clearanceZones: ClearanceZone[];
  clearanceVersion: number;

  setSnapshot: (snapshot: ResortSnapshot) => void;
  setActiveTool: (tool: ToolMode) => void;
  triggerCameraPreset: (preset: CameraPreset) => void;
  toggleToolbar: () => void;
  toggleFps: () => void;
  addClearanceZone: (zone: ClearanceZone) => void;
  removeClearanceZone: (id: string) => void;
}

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
  pistes: [],
  lifts: [],
  buildings: [],
  unlockedPerks: [],
  pnlHistory: [],
  weatherLabel: 'Alpine Sun',
  snowConditionPct: 100,
  avalancheAlertCount: 0,
};

export const useUiStore = create<UiState>((set) => ({
  snapshot: INITIAL_SNAPSHOT,
  activeTool: 'select',
  cameraPreset: 'overview',
  cameraTransitionNonce: 0,
  toolbarCollapsed: false,
  showFps: false,
  clearanceZones: [],
  clearanceVersion: 0,

  setSnapshot: (snapshot) => set({ snapshot }),
  setActiveTool: (activeTool) => set({ activeTool }),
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
