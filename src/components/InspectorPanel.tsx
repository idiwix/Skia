import { Power, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BUILDING_CATALOG } from '../data/buildings';
import { LIFT_CATALOG } from '../data/lifts';
import { GRADE_META } from '../sim/grading';
import { useUiStore } from '../store/uiStore';

function formatEuro(amount: number): string {
  return `€${Math.round(amount).toLocaleString('en-US')}`;
}

export function InspectorPanel() {
  const selectedEntity = useUiStore((s) => s.selectedEntity);
  const pistes = useUiStore((s) => s.snapshot.pistes);
  const lifts = useUiStore((s) => s.snapshot.lifts);
  const buildings = useUiStore((s) => s.snapshot.buildings);

  const setSelectedEntity = useUiStore((s) => s.setSelectedEntity);
  const renameEntity = useUiStore((s) => s.renameEntity);
  const togglePisteOpen = useUiStore((s) => s.togglePisteOpen);
  const toggleLiftOpen = useUiStore((s) => s.toggleLiftOpen);
  const deleteEntity = useUiStore((s) => s.deleteEntity);

  const piste =
    selectedEntity?.kind === 'piste'
      ? pistes.find((p) => p.id === selectedEntity.id) ?? null
      : null;
  const lift =
    selectedEntity?.kind === 'lift'
      ? lifts.find((l) => l.id === selectedEntity.id) ?? null
      : null;
  const building =
    selectedEntity?.kind === 'building'
      ? buildings.find((b) => b.id === selectedEntity.id) ?? null
      : null;

  const activeName = piste?.name ?? lift?.name ?? building?.name ?? '';
  const [draftName, setDraftName] = useState(activeName);

  useEffect(() => {
    setDraftName(activeName);
  }, [activeName, selectedEntity?.kind, selectedEntity?.id]);

  if (!selectedEntity || (!piste && !lift && !building)) {
    return null;
  }

  const commitName = () => {
    if (draftName.trim() && draftName.trim() !== activeName) {
      renameEntity(selectedEntity, draftName);
    } else {
      setDraftName(activeName);
    }
  };

  const refund = Math.round(
    (piste?.buildCost ?? lift?.buildCost ?? building?.buildCost ?? 0) * 0.5,
  );

  return (
    <aside className="inspector-card glass-panel" aria-label="Entity inspector">
      <div className="inspector-header">
        {piste && (
          <span
            className="grade-pill"
            style={{
              backgroundColor: GRADE_META[piste.grade].color,
              color: GRADE_META[piste.grade].textColor,
              borderColor: GRADE_META[piste.grade].borderColor,
            }}
          >
            {GRADE_META[piste.grade].label}
          </span>
        )}
        {lift && (
          <span
            className="grade-pill"
            style={{
              backgroundColor: LIFT_CATALOG[lift.type].accentColor,
              color: '#f8fafc',
              borderColor: 'rgba(255,255,255,0.35)',
            }}
          >
            {LIFT_CATALOG[lift.type].shortLabel}
          </span>
        )}
        {building && (
          <span
            className="grade-pill"
            style={{
              backgroundColor: BUILDING_CATALOG[building.type].accentColor,
              color: '#f8fafc',
              borderColor: 'rgba(255,255,255,0.35)',
            }}
          >
            {BUILDING_CATALOG[building.type].shortLabel}
          </span>
        )}
        <span className="inspector-kind">
          {piste ? 'Piste' : lift ? 'Lift' : 'Village Building'}
        </span>
        <button
          type="button"
          className="hud-btn inspector-close"
          onClick={() => setSelectedEntity(null)}
          aria-label="Close inspector"
        >
          <X size={18} />
        </button>
      </div>

      <label className="inspector-name-label">
        <span className="sr-only">Name</span>
        <input
          type="text"
          className="inspector-name-input"
          value={draftName}
          maxLength={42}
          onChange={(e) => setDraftName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitName();
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
      </label>

      {piste && (
        <div className="inspector-grid">
          <div className="inspector-stat">
            <span>Length</span>
            <strong>{Math.round(piste.lengthM)} m</strong>
          </div>
          <div className="inspector-stat">
            <span>Vertical Drop</span>
            <strong>{Math.round(piste.verticalDropM)} m</strong>
          </div>
          <div className="inspector-stat">
            <span>Avg / Max Slope</span>
            <strong>
              {piste.avgSlopePct.toFixed(1)}% / {piste.maxSlopePct.toFixed(1)}%
            </strong>
          </div>
          <div className="inspector-stat">
            <span>Width</span>
            <strong>{piste.width} m</strong>
          </div>
          <div className="inspector-stat">
            <span>Status</span>
            <strong className={piste.isOpen ? 'text-open' : 'text-closed'}>
              {piste.isOpen ? 'Open' : 'Closed'}
            </strong>
          </div>
        </div>
      )}

      {lift && (
        <div className="inspector-grid">
          <div className="inspector-stat">
            <span>Length</span>
            <strong>{Math.round(lift.lengthM)} m</strong>
          </div>
          <div className="inspector-stat">
            <span>Vertical Gain</span>
            <strong>{Math.round(lift.verticalGainM)} m</strong>
          </div>
          <div className="inspector-stat">
            <span>Capacity</span>
            <strong>{lift.capacityPerHour} p/h</strong>
          </div>
          <div className="inspector-stat">
            <span>Speed</span>
            <strong>{lift.speedMps.toFixed(1)} m/s</strong>
          </div>
          <div className="inspector-stat">
            <span>Pylons / Carriers</span>
            <strong>
              {lift.pylons.length} / {lift.carrierCount}
            </strong>
          </div>
          <div className="inspector-stat">
            <span>Status</span>
            <strong className={lift.isOpen ? 'text-open' : 'text-closed'}>
              {lift.isOpen ? 'Running' : 'Stopped'}
            </strong>
          </div>
        </div>
      )}

      {building && (
        <>
          <p className="inspector-desc">
            {BUILDING_CATALOG[building.type].description}
          </p>
          <div className="inspector-grid">
            <div className="inspector-stat">
              <span>Elevation</span>
              <strong>{Math.round(building.position.y)} m</strong>
            </div>
            <div className="inspector-stat">
              <span>Daily Upkeep</span>
              <strong>{formatEuro(building.dailyUpkeep)}</strong>
            </div>
            <div className="inspector-stat">
              <span>Build Cost</span>
              <strong>{formatEuro(building.buildCost)}</strong>
            </div>
          </div>
        </>
      )}

      <div className="inspector-actions">
        {piste && (
          <button
            type="button"
            className={`hud-btn inspector-action-btn ${piste.isOpen ? 'is-warn-toggle' : 'is-open-toggle'}`}
            onClick={() => togglePisteOpen(piste.id)}
          >
            <Power size={16} />
            <span>{piste.isOpen ? 'Close Run' : 'Open Run'}</span>
          </button>
        )}
        {lift && (
          <button
            type="button"
            className={`hud-btn inspector-action-btn ${lift.isOpen ? 'is-warn-toggle' : 'is-open-toggle'}`}
            onClick={() => toggleLiftOpen(lift.id)}
          >
            <Power size={16} />
            <span>{lift.isOpen ? 'Stop Lift' : 'Start Lift'}</span>
          </button>
        )}
        <button
          type="button"
          className="hud-btn inspector-action-btn is-danger"
          onClick={() => deleteEntity(selectedEntity)}
        >
          <Trash2 size={16} />
          <span>Delete (+{formatEuro(refund)})</span>
        </button>
      </div>
    </aside>
  );
}
