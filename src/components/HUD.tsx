import {
  Activity,
  CableCar,
  ChevronDown,
  ChevronUp,
  Coins,
  Eraser,
  FlaskConical,
  Home,
  Lock,
  MousePointer2,
  Mountain,
  RotateCw,
  Route,
  Snowflake,
  Users,
} from 'lucide-react';
import { type ComponentType, useEffect, useState } from 'react';
import { BUILDING_CATALOG, BUILDING_ORDER } from '../data/buildings';
import { LIFT_CATALOG, LIFT_ORDER, isLiftUnlocked } from '../data/lifts';
import { scenePerf } from '../scene/perf';
import { GRADE_META, PISTE_WIDTH_PRESETS } from '../sim/grading';
import { useUiStore } from '../store/uiStore';
import type { CameraPreset, ToolMode } from '../types';
import { InspectorPanel } from './InspectorPanel';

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
    hint: 'Click/tap any piste, lift, or chalet to inspect. 2-finger pinch always orbits/zooms.',
    icon: MousePointer2,
  },
  {
    id: 'piste',
    label: 'Piste',
    hint: 'Drag down (or up — auto-flipped) to carve a French-graded run. 2 fingers always orbit.',
    icon: Route,
  },
  {
    id: 'lift',
    label: 'Lift',
    hint: 'Drag or tap base station then top station to build a chairlift or gondola.',
    icon: CableCar,
  },
  {
    id: 'village',
    label: 'Village',
    hint: 'Tap/click to place a chalet with auto-leveled stone foundation. Press R or tap Rotate.',
    icon: Home,
  },
  {
    id: 'erase',
    label: 'Erase',
    hint: 'Click/tap any piste, lift, or building to demolish for a 50% refund.',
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
  if (Math.abs(amount) >= 1000) {
    return `€${Math.round(amount / 1000)}k`;
  }
  return `€${Math.round(amount)}`;
}

function formatEuroExact(amount: number): string {
  return `€${Math.round(amount).toLocaleString('en-US')}`;
}

function formatTime(hours: number): string {
  const whole = Math.floor(hours) % 24;
  const mins = Math.floor((hours - Math.floor(hours)) * 60);
  return `${String(whole).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export function HUD() {
  const snapshot = useUiStore((s) => s.snapshot);
  const activeTool = useUiStore((s) => s.activeTool);
  const selectedLiftType = useUiStore((s) => s.selectedLiftType);
  const selectedBuildingType = useUiStore((s) => s.selectedBuildingType);
  const pisteWidth = useUiStore((s) => s.pisteWidth);
  const buildPreview = useUiStore((s) => s.buildPreview);
  const statusToast = useUiStore((s) => s.statusToast);
  const cameraPreset = useUiStore((s) => s.cameraPreset);
  const toolbarCollapsed = useUiStore((s) => s.toolbarCollapsed);
  const showFps = useUiStore((s) => s.showFps);

  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const setSelectedLiftType = useUiStore((s) => s.setSelectedLiftType);
  const setSelectedBuildingType = useUiStore((s) => s.setSelectedBuildingType);
  const setPisteWidth = useUiStore((s) => s.setPisteWidth);
  const rotateBuildingPreview = useUiStore((s) => s.rotateBuildingPreview);
  const clearToast = useUiStore((s) => s.clearToast);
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

  useEffect(() => {
    if (!statusToast) return;
    const id = window.setTimeout(() => clearToast(), 3200);
    return () => window.clearTimeout(id);
  }, [statusToast, clearToast]);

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

      {/* Right-side floating Perf Readout & Inspector */}
      <div className="hud-middle">
        <div className="hud-middle-left">
          {statusToast && (
            <div
              className={`status-toast glass-panel tone-${statusToast.tone}`}
              role="status"
            >
              {statusToast.message}
            </div>
          )}
        </div>
        <div className="hud-middle-right">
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
          <InspectorPanel />
        </div>
      </div>

      {/* Bottom Collapsible Tool Strip */}
      <footer className="bottom-dock">
        {/* Live build / erase preview pill */}
        {buildPreview && (
          <div
            className={`preview-pill glass-panel ${
              buildPreview.mode !== 'erase' && !buildPreview.valid ? 'is-invalid' : ''
            }`}
            role="status"
          >
            {buildPreview.mode === 'piste' && (
              <>
                <span
                  className="grade-pill"
                  style={{
                    backgroundColor: GRADE_META[buildPreview.grade].color,
                    color: GRADE_META[buildPreview.grade].textColor,
                    borderColor: GRADE_META[buildPreview.grade].borderColor,
                  }}
                >
                  {GRADE_META[buildPreview.grade].label}
                </span>
                <span>{Math.round(buildPreview.lengthM)} m</span>
                <span className="perf-sep">·</span>
                <span>↓ {Math.round(buildPreview.verticalDropM)} m</span>
                <span className="perf-sep">·</span>
                <span>
                  {buildPreview.avgSlopePct.toFixed(0)}% avg /{' '}
                  {buildPreview.maxSlopePct.toFixed(0)}% max
                </span>
                <span className="perf-sep">·</span>
                <strong>{formatEuroExact(buildPreview.cost)}</strong>
                {buildPreview.autoFlipped && (
                  <span className="preview-tag">Auto-flipped ↓</span>
                )}
                {!buildPreview.valid && buildPreview.reason && (
                  <span className="preview-warn">{buildPreview.reason}</span>
                )}
              </>
            )}

            {buildPreview.mode === 'lift' && (
              <>
                <strong>{buildPreview.carrierLabel}</strong>
                {!buildPreview.awaitingSecondPoint ? (
                  <>
                    <span className="perf-sep">·</span>
                    <span>{Math.round(buildPreview.lengthM)} m</span>
                    <span className="perf-sep">·</span>
                    <span>↑ {Math.round(buildPreview.verticalGainM)} m</span>
                    <span className="perf-sep">·</span>
                    <span>{buildPreview.pylonCount} pylons</span>
                    <span className="perf-sep">·</span>
                    <span>{buildPreview.capacityPerHour} p/h</span>
                    <span className="perf-sep">·</span>
                    <strong>{formatEuroExact(buildPreview.cost)}</strong>
                  </>
                ) : null}
                {!buildPreview.valid && buildPreview.reason && (
                  <span className="preview-warn">{buildPreview.reason}</span>
                )}
              </>
            )}

            {buildPreview.mode === 'village' && (
              <>
                <strong>{buildPreview.label}</strong>
                <span className="perf-sep">·</span>
                <span>Slope {Math.round(buildPreview.slopePct)}%</span>
                <span className="perf-sep">·</span>
                <strong>{formatEuroExact(buildPreview.cost)}</strong>
                {!buildPreview.valid && buildPreview.reason && (
                  <span className="preview-warn">{buildPreview.reason}</span>
                )}
              </>
            )}

            {buildPreview.mode === 'erase' && (
              <>
                <span className="preview-warn">Erase {buildPreview.name}</span>
                <span className="perf-sep">·</span>
                <strong className="text-open">
                  +{formatEuroExact(buildPreview.refund)} refund
                </strong>
              </>
            )}
          </div>
        )}

        {/* Context sub-bars for Piste, Lift, and Village */}
        {!toolbarCollapsed && activeTool === 'piste' && (
          <div className="sub-dock glass-panel" role="group" aria-label="Piste width">
            {PISTE_WIDTH_PRESETS.map((preset) => (
              <button
                key={preset.width}
                type="button"
                className={`hud-btn sub-btn ${pisteWidth === preset.width ? 'is-active' : ''}`}
                onClick={() => setPisteWidth(preset.width)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}

        {!toolbarCollapsed && activeTool === 'lift' && (
          <div className="sub-dock glass-panel" role="group" aria-label="Lift type">
            {LIFT_ORDER.map((typeId) => {
              const spec = LIFT_CATALOG[typeId];
              const unlocked = isLiftUnlocked(typeId, snapshot.unlockedPerks);
              const active = selectedLiftType === typeId;
              return (
                <button
                  key={typeId}
                  type="button"
                  className={`hud-btn sub-btn ${active ? 'is-active' : ''} ${
                    !unlocked ? 'is-locked' : ''
                  }`}
                  onClick={() => setSelectedLiftType(typeId)}
                  title={
                    unlocked
                      ? `${spec.label} (${spec.capacityPerHour} p/h)`
                      : `${spec.label} — Locked (perk: ${spec.requiredPerkId})`
                  }
                >
                  {!unlocked && <Lock size={14} />}
                  <span>{spec.shortLabel}</span>
                  <span className="sub-price">{formatCash(spec.baseCost)}+</span>
                </button>
              );
            })}
          </div>
        )}

        {!toolbarCollapsed && activeTool === 'village' && (
          <div className="sub-dock glass-panel" role="group" aria-label="Building type">
            {BUILDING_ORDER.map((typeId) => {
              const spec = BUILDING_CATALOG[typeId];
              const active = selectedBuildingType === typeId;
              return (
                <button
                  key={typeId}
                  type="button"
                  className={`hud-btn sub-btn ${active ? 'is-active' : ''}`}
                  onClick={() => setSelectedBuildingType(typeId)}
                  title={`${spec.label} — ${formatEuroExact(spec.buildCost)}`}
                >
                  <span>{spec.shortLabel}</span>
                  <span className="sub-price">{formatCash(spec.buildCost)}</span>
                </button>
              );
            })}
            <div className="stat-divider" />
            <button
              type="button"
              className="hud-btn sub-btn"
              onClick={() => rotateBuildingPreview(Math.PI / 4)}
              title="Rotate chalet 45° (R)"
            >
              <RotateCw size={15} />
              <span>Rotate</span>
            </button>
          </div>
        )}

        {!toolbarCollapsed && activeTool !== 'select' && !buildPreview && (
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
