import {
  Activity,
  CableCar,
  ChevronDown,
  ChevronUp,
  Coins,
  Eraser,
  FlaskConical,
  Home,
  MousePointer2,
  Mountain,
  Route,
  Snowflake,
  TramFront,
  Users,
} from 'lucide-react';
import { type ComponentType, useEffect, useState } from 'react';
import { scenePerf } from '../scene/perf';
import { useUiStore } from '../store/uiStore';
import type { CameraPreset, ToolMode } from '../types';

interface ToolItem {
  id: ToolMode;
  label: string;
  hint: string;
  icon: ComponentType<{ className?: string; size?: number }>;
}

const TOOLS: ToolItem[] = [
  {
    id: 'select',
    label: 'Select',
    hint: 'Orbit & pan camera (drag, wheel, WASD/arrows, Q/E, or pinch-zoom).',
    icon: MousePointer2,
  },
  {
    id: 'piste',
    label: 'Piste',
    hint: 'Phase 2: drag-carve Verte, Bleue, Rouge, and Noire runs across the bowls.',
    icon: Route,
  },
  {
    id: 'chairlift',
    label: 'Chairlift',
    hint: 'Phase 2: connect the front de neige, mid-shelf, and upper couloirs.',
    icon: CableCar,
  },
  {
    id: 'gondola',
    label: 'Gondola',
    hint: 'Phase 2: high-capacity cabins for summit access.',
    icon: TramFront,
  },
  {
    id: 'village',
    label: 'Village',
    hint: 'Front de neige zone highlighted — Café, Rental, Lodging, ESF & Patrol arrive in Phase 2.',
    icon: Home,
  },
  {
    id: 'erase',
    label: 'Erase',
    hint: 'Phase 2: remove pistes, lifts, or village buildings.',
    icon: Eraser,
  },
];

const CAMERA_PRESETS: { id: CameraPreset; label: string; hotkey: string }[] = [
  { id: 'village', label: 'Village', hotkey: '1' },
  { id: 'mid_station', label: 'Mid-Station', hotkey: '2' },
  { id: 'summit', label: 'Summit', hotkey: '3' },
  { id: 'overview', label: 'Overview', hotkey: '4' },
];

function formatCash(amount: number): string {
  if (amount >= 1000) {
    return `€${Math.round(amount / 1000)}k`;
  }
  return `€${Math.round(amount)}`;
}

function formatTime(hours: number): string {
  const whole = Math.floor(hours) % 24;
  const mins = Math.floor((hours - Math.floor(hours)) * 60);
  return `${String(whole).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export function HUD() {
  const snapshot = useUiStore((s) => s.snapshot);
  const activeTool = useUiStore((s) => s.activeTool);
  const cameraPreset = useUiStore((s) => s.cameraPreset);
  const toolbarCollapsed = useUiStore((s) => s.toolbarCollapsed);
  const showFps = useUiStore((s) => s.showFps);

  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const triggerCameraPreset = useUiStore((s) => s.triggerCameraPreset);
  const toggleToolbar = useUiStore((s) => s.toggleToolbar);
  const toggleFps = useUiStore((s) => s.toggleFps);

  const [perfReadout, setPerfReadout] = useState({
    fps: 60,
    frameMs: 16.6,
    drawCalls: 0,
    triangles: 0,
  });

  useEffect(() => {
    if (!showFps) return;
    const sample = () => {
      setPerfReadout({
        fps: Math.round(scenePerf.fps),
        frameMs: scenePerf.frameMs,
        drawCalls: scenePerf.drawCalls,
        triangles: scenePerf.triangles,
      });
    };
    sample();
    const id = window.setInterval(sample, 350);
    return () => window.clearInterval(id);
  }, [showFps]);

  const activeToolMeta = TOOLS.find((t) => t.id === activeTool) ?? TOOLS[0];

  return (
    <div className="hud-layer">
      {/* Top Bar */}
      <header className="top-bar">
        <div className="hud-cluster glass-panel brand-cluster">
          <div className="brand-mark" aria-hidden="true">
            <Mountain size={18} />
          </div>
          <div className="brand-text">
            <span className="brand-title">Summit Alpes</span>
            <span className="brand-sub">
              Day {snapshot.day} · {formatTime(snapshot.timeOfDay)}
            </span>
          </div>
        </div>

        <div className="hud-cluster glass-panel stats-cluster" aria-label="Resort stats">
          <div className="stat-chip" title="Treasury">
            <Coins size={15} className="stat-icon stat-gold" />
            <span>{formatCash(snapshot.cash)}</span>
          </div>
          <div className="stat-divider" />
          <div className="stat-chip" title="Active skiers">
            <Users size={15} className="stat-icon stat-sky" />
            <span>{snapshot.activeGuests}</span>
          </div>
          <div className="stat-divider" />
          <div className="stat-chip" title="Research points">
            <FlaskConical size={15} className="stat-icon stat-violet" />
            <span>{snapshot.researchPoints} RP</span>
          </div>
          <div className="stat-divider" />
          <div className="stat-chip" title="Snow condition">
            <Snowflake size={15} className="stat-icon stat-ice" />
            <span>{snapshot.snowConditionPct}%</span>
          </div>
        </div>

        <div className="hud-cluster glass-panel camera-cluster">
          <nav className="preset-group" aria-label="Camera presets">
            {CAMERA_PRESETS.map((preset) => {
              const isActive = cameraPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`hud-btn preset-btn ${isActive ? 'is-active' : ''}`}
                  onClick={() => triggerCameraPreset(preset.id)}
                  title={`${preset.label} (${preset.hotkey})`}
                >
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </nav>
          <div className="stat-divider" />
          <button
            type="button"
            className={`hud-btn fps-btn ${showFps ? 'is-active' : ''}`}
            onClick={toggleFps}
            aria-pressed={showFps}
            title="Toggle debug FPS readout"
          >
            <Activity size={16} />
            <span>FPS</span>
          </button>
        </div>
      </header>

      {/* Debug Performance Readout */}
      {showFps && (
        <aside className="perf-pill glass-panel" aria-live="off">
          <span className="perf-main">{perfReadout.fps} FPS</span>
          <span className="perf-sep">·</span>
          <span>{perfReadout.frameMs.toFixed(1)} ms</span>
          <span className="perf-sep">·</span>
          <span>{perfReadout.drawCalls} calls</span>
          <span className="perf-sep">·</span>
          <span>{(perfReadout.triangles / 1000).toFixed(0)}k tris</span>
        </aside>
      )}

      {/* Bottom Collapsible Tool Strip */}
      <footer className="bottom-dock">
        {!toolbarCollapsed && activeTool !== 'select' && (
          <div className="tool-hint glass-panel" role="status">
            <strong>{activeToolMeta.label}</strong>
            <span>{activeToolMeta.hint}</span>
          </div>
        )}

        <div className="tool-dock-row glass-panel">
          <button
            type="button"
            className="hud-btn collapse-btn"
            onClick={toggleToolbar}
            aria-expanded={!toolbarCollapsed}
            aria-label={toolbarCollapsed ? 'Expand tool strip' : 'Collapse tool strip'}
            title={toolbarCollapsed ? 'Show tools' : 'Hide tools'}
          >
            {toolbarCollapsed ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            <span className="collapse-label">Tools</span>
          </button>

          {!toolbarCollapsed && (
            <div className="tool-list" role="toolbar" aria-label="Build tools">
              {TOOLS.map((tool) => {
                const Icon = tool.icon;
                const isActive = activeTool === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    className={`hud-btn tool-btn ${isActive ? 'is-active' : ''}`}
                    onClick={() => setActiveTool(tool.id)}
                    aria-pressed={isActive}
                    title={tool.label}
                  >
                    <Icon size={18} />
                    <span>{tool.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
