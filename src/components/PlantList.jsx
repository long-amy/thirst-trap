import { useState } from 'react';
import { wateringStatus, CARE_COLORS } from '../lib/dates';
import { archiveReasonLabel } from '../lib/archive';
import { useLongPress } from '../hooks/useLongPress';
import { useDoctor } from '../hooks/useDoctor';
import DoctorCard from './DoctorCard';
import { WaterButton, CareMenu } from './CareControls';

/**
 * One row per plant: thumbnail, name, room, due chip and a one-tap 💧 button.
 * `onLog(plant, kind, date)` does the logging; kind is 'water' | 'check' | 'feed'.
 */
export default function PlantList({ plants, householdId, multiSelect, selected, onOpen, onToggle, onEnterSelect, onLog }) {
  const [menuPlant, setMenuPlant] = useState(null);
  const { suggestions, hide } = useDoctor(householdId, plants);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 16px 0' }}>
      {plants.map(plant => (
        <PlantRow
          key={plant.id}
          plant={plant}
          suggestion={suggestions[plant.id]}
          onDoctorResolved={() => hide(plant.id)}
          multiSelect={multiSelect}
          isSelected={selected.has(plant.id)}
          onClick={() => (multiSelect ? onToggle(plant.id) : onOpen(plant))}
          onLongPress={() => onEnterSelect(plant.id)}
          onWater={() => onLog(plant, 'water', null)}
          onMenu={() => setMenuPlant(plant)}
        />
      ))}
      {menuPlant && (
        <CareMenu
          plant={menuPlant}
          onClose={() => setMenuPlant(null)}
          onPick={(kind, date) => { onLog(menuPlant, kind, date); setMenuPlant(null); }}
        />
      )}
    </div>
  );
}

function PlantRow({ plant, suggestion, onDoctorResolved, multiSelect, isSelected, onClick, onLongPress, onWater, onMenu }) {
  const { handlers, consumeClick } = useLongPress(onLongPress);
  const status = wateringStatus(plant, plant.lastWateredAt, plant.lastCheckedAt);
  const needsAttention = !plant.archived && (status.state === 'late' || status.state === 'never');
  const border = plant.archived ? '#4a4020' : isSelected ? '#4caf50' : needsAttention ? CARE_COLORS.late : '#2d4a2d';

  const [doctorOpen, setDoctorOpen] = useState(false);

  const activate = () => { if (!consumeClick()) onClick(); };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={plant.name}
      aria-pressed={multiSelect ? isSelected : undefined}
      onClick={activate}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      {...handlers}
      style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px', minHeight: '64px', boxSizing: 'border-box',
        background: '#1a2e1a', borderRadius: '14px', padding: '10px 10px 10px 12px', cursor: 'pointer',
        border: `1px solid ${border}`,
        boxShadow: isSelected ? '0 0 0 2px #4caf50' : 'none',
        userSelect: 'none', WebkitTouchCallout: 'none',
      }}
    >
      <div style={{ width: '44px', height: '44px', borderRadius: '10px', overflow: 'hidden', flexShrink: 0, background: '#2d4a2d' }}>
        {plant.photoUrl ? (
          <img
            src={plant.photoUrl}
            alt=""
            style={{ width: '100%', height: '100%', objectFit: 'cover', filter: plant.archived ? 'grayscale(0.7)' : 'none', opacity: plant.archived ? 0.7 : 1 }}
          />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px' }}>🌿</div>
        )}
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ color: plant.archived ? '#a8c5a0' : '#fff', fontWeight: '600', fontSize: '15px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {plant.name}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px', minWidth: 0 }}>
          {plant.location && (
            <span style={{ color: '#a8c5a0', fontSize: '12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flexShrink: 1 }}>
              📍 {plant.location}
            </span>
          )}
          {plant.archived ? (
            <span style={{ ...chip, background: '#3a301844', color: '#e0c070', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {archiveReasonLabel(plant)}
            </span>
          ) : (
            <span style={{ ...chip, background: status.color + '22', color: status.color }}>
              {status.icon} {status.label}
            </span>
          )}
        </div>
        {suggestion && !multiSelect && (
          <button
            type="button"
            aria-expanded={doctorOpen}
            onPointerDown={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); setDoctorOpen(o => !o); }}
            onKeyDown={e => e.stopPropagation()}
            style={{
              display: 'inline-flex', alignItems: 'center', minHeight: '44px', marginTop: '2px', padding: 0,
              background: 'none', border: 'none', cursor: 'pointer', touchAction: 'manipulation', maxWidth: '100%',
            }}
          >
            <span style={{
              ...chip, background: '#3a3018', color: '#e0a060', border: '1px solid #8a7030',
              overflow: 'hidden', textOverflow: 'ellipsis',
            }}>
              🩺 {suggestion.chip}
            </span>
          </button>
        )}
      </div>

      {multiSelect ? (
        <div aria-hidden="true" style={{
          width: '26px', height: '26px', borderRadius: '50%', flexShrink: 0, marginRight: '9px',
          border: `2px solid ${isSelected ? '#4caf50' : '#2d4a2d'}`,
          background: isSelected ? '#4caf50' : 'transparent',
          display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: '14px', fontWeight: '700',
        }}>
          {isSelected ? '✓' : ''}
        </div>
      ) : !plant.archived && (
        <WaterButton plant={plant} onWater={onWater} onMenu={onMenu} />
      )}

      {suggestion && doctorOpen && !multiSelect && (
        <DoctorCard plant={plant} suggestion={suggestion} onResolved={onDoctorResolved} />
      )}
    </div>
  );
}

const chip = {
  borderRadius: '6px', padding: '2px 6px', fontSize: '11px', fontWeight: '600',
  whiteSpace: 'nowrap', flexShrink: 0, maxWidth: '100%',
};
