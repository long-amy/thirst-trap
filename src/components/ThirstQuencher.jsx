import { useState, useEffect } from 'react';
import { playWaterDrop, playCompletionChime, vibrate } from '../lib/sounds';
import { wateringStatus, thirstScore, CARE_COLORS } from '../lib/dates';
import { groupByDay, groupByRoom, ELSEWHERE } from '../lib/dueGroups';
import { logCare, undoCare } from '../lib/careLogs';
import { useBackGuard } from '../hooks/useBackGuard';
import UndoToast from './UndoToast';
import MonthCalendar from './MonthCalendar';

// How long a section's "Watered N · Undo" stays undoable.
const UNDO_MS = 6000;

const WATER = CARE_COLORS.water;
const LATE = CARE_COLORS.late;

export default function ThirstQuencher({
  plants, roomsLabel, user, household, onClose,
}) {
  const [checked, setChecked] = useState(new Set());
  const [quenching, setQuenching] = useState(false);
  const [done, setDone] = useState(false);
  const [groupBy, setGroupBy] = useState('day');
  // Plants logged from inside the Quencher (Water all, Month view), with the
  // undo record for each section so it can be taken back.
  const [wateredNow, setWateredNow] = useState(new Set());
  const [sectionDone, setSectionDone] = useState({}); // key -> { count, undo, plantIds, undoable }
  const [toast, setToast] = useState(null);
  // Sections are worked out from the schedule as it was when the Quencher
  // opened. Otherwise watering a section would immediately move its plants into
  // a later one, taking the Undo button with them.
  // Each plant carries its own last-care fields, so freeze the plants themselves.
  const [basis] = useState(() => new Map(plants.map(p => [p.id, p])));

  useBackGuard(!done, onClose);

  const frozen = plant => basis.get(plant.id) ?? plant;
  const statusFor = plant => {
    const p = frozen(plant);
    return wateringStatus(p, p.lastWateredAt, p.lastCheckedAt, { rained: !!p.lastWateredRain });
  };
  const scoreFor = plant => {
    const p = frozen(plant);
    return thirstScore(p, p.lastWateredAt, p.lastCheckedAt);
  };

  const sections = groupBy === 'day'
    ? groupByDay(plants, { statusOf: statusFor, scoreOf: scoreFor })
    : groupBy === 'room' ? groupByRoom(plants, { scoreOf: scoreFor }) : [];

  function toggle(plantId) {
    if (wateredNow.has(plantId)) return;
    setChecked(prev => {
      const next = new Set(prev);
      if (next.has(plantId)) {
        next.delete(plantId);
      } else {
        next.add(plantId);
        playWaterDrop();
        vibrate(40);
      }
      return next;
    });
  }

  function markWatered(ids, on) {
    setWateredNow(prev => {
      const next = new Set(prev);
      ids.forEach(id => (on ? next.add(id) : next.delete(id)));
      return next;
    });
    if (on) {
      setChecked(prev => {
        const next = new Set(prev);
        ids.forEach(id => next.delete(id));
        return next;
      });
    }
  }

  // --- Water all -------------------------------------------------------------
  async function waterSection(section) {
    const todo = section.plants.filter(p => !wateredNow.has(p.id));
    if (!todo.length || sectionDone[section.key]) return;
    const ids = todo.map(p => p.id);
    markWatered(ids, true);
    try {
      const undo = await logCare(todo.map(plant => ({ plant, kind: 'water' })), { user, householdId: household.id });
      playCompletionChime();
      vibrate([40, 40, 80]);
      setSectionDone(prev => ({ ...prev, [section.key]: { count: ids.length, undo, plantIds: ids, undoable: true } }));
    } catch (err) {
      console.error('Water all failed', err);
      markWatered(ids, false);
    }
  }

  async function undoSection(key) {
    const entry = sectionDone[key];
    if (!entry?.undoable) return;
    setSectionDone(prev => ({ ...prev, [key]: { ...entry, undoable: false, undoing: true } }));
    try {
      await undoCare(entry.undo);
      markWatered(entry.plantIds, false);
      setSectionDone(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    } catch (err) {
      console.error('Undo failed', err);
    }
  }

  // Each section's Undo lapses after a few seconds, leaving "Watered N".
  useEffect(() => {
    const live = Object.entries(sectionDone).filter(([, v]) => v.undoable);
    if (!live.length) return undefined;
    const t = setTimeout(() => {
      setSectionDone(prev => {
        const next = { ...prev };
        live.forEach(([k]) => { if (next[k]) next[k] = { ...next[k], undoable: false }; });
        return next;
      });
    }, UNDO_MS);
    return () => clearTimeout(t);
  }, [sectionDone]);

  // --- single plant, from the Month view --------------------------------------
  async function logOne(plant, kind) {
    try {
      const undo = await logCare([{ plant, kind }], { user, householdId: household.id });
      if (kind === 'water') markWatered([plant.id], true);
      playWaterDrop();
      setToast({
        text: `${kind === 'water' ? 'Watered' : 'Fed'} ${plant.name}`,
        undo,
        after: () => kind === 'water' && markWatered([plant.id], false),
      });
    } catch (err) {
      console.error('Log failed', err);
    }
  }

  async function quench() {
    if (!checked.size || quenching) return;
    setQuenching(true);
    try {
      await logCare(
        plants.filter(p => checked.has(p.id)).map(plant => ({ plant, kind: 'water' })),
        { user, householdId: household.id },
      );
      playCompletionChime();
      vibrate([50, 50, 100]);
      setDone(true);
      setTimeout(onClose, 1800);
    } catch (err) {
      console.error(err);
      setQuenching(false);
    }
  }

  if (done) {
    return (
      <div style={{
        position: 'fixed', inset: 0, background: '#0f1f0f', zIndex: 50,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}>
        <div style={{ fontSize: '64px', marginBottom: '16px' }}>💧</div>
        <p style={{ color: '#4caf50', fontSize: '22px', fontWeight: '700', margin: 0 }}>
          {checked.size} plant{checked.size !== 1 ? 's' : ''} quenched!
        </p>
      </div>
    );
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, background: '#0f1f0f', zIndex: 50,
      display: 'flex', flexDirection: 'column',
      fontFamily: 'system-ui, -apple-system, sans-serif',
    }}>
      {/* Header */}
      <div style={{
        padding: '16px 16px 12px', background: '#0f1f0f',
        borderBottom: '1px solid #1a2e1a', flexShrink: 0,
        display: 'flex', flexDirection: 'column', gap: '12px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <button
            onClick={onClose}
            aria-label="Close"
            style={{
              width: '44px', height: '44px', marginLeft: '-10px', border: 'none', background: 'transparent',
              color: '#a8c5a0', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <h2 style={{ color: '#fff', margin: 0, fontSize: '20px', fontWeight: '700' }}>🚿 Thirst Quencher</h2>
        </div>

        <div
          role="group"
          aria-label="Group by"
          style={{
            display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '3px', padding: '3px',
            background: '#1a2e1a', border: '1px solid #2d4a2d', borderRadius: '12px',
          }}
        >
          {[
            { key: 'day', label: 'By day' },
            { key: 'room', label: 'By room' },
            { key: 'month', label: 'Month' },
          ].map(opt => {
            const on = groupBy === opt.key;
            return (
              <button
                key={opt.key}
                aria-pressed={on}
                onClick={() => setGroupBy(opt.key)}
                style={{
                  height: '38px', border: 'none', borderRadius: '9px', fontSize: '14px', cursor: 'pointer',
                  background: on ? '#2d4a2d' : 'transparent', color: on ? '#a8e080' : '#a8c5a0',
                  fontWeight: on ? '600' : '400',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <div style={{ color: '#a8c5a0', fontSize: '12px' }}>
          {roomsLabel ? `${roomsLabel} · same room filter as Home` : 'All rooms'}
          {groupBy !== 'month' ? ' · tap plants as you water them' : ''}
        </div>
      </div>

      {groupBy === 'month' ? (
        <MonthCalendar
          plants={plants}
          household={household}
          statusFor={statusFor}
          lastFertilizedFor={plant => frozen(plant).lastFertilizedAt}
          wateredNow={wateredNow}
          onLog={logOne}
        />
      ) : (
        <div style={{ flex: 1, overflowY: 'auto', padding: '12px 12px 100px' }}>
          {sections.map(section => {
            const doneInfo = sectionDone[section.key];
            const remaining = section.plants.filter(p => !wateredNow.has(p.id)).length;
            return (
              <div key={section.key} style={{ marginBottom: '20px' }}>
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
                  marginBottom: '8px', padding: '0 4px',
                }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{
                      color: section.color || (section.urgent ? '#e0a060' : '#a8c5a0'), fontSize: '13px', fontWeight: '700',
                      textTransform: 'uppercase', letterSpacing: '.04em',
                    }}>
                      {section.title} · {section.plants.length}
                    </div>
                    {section.subtitle && (
                      <div style={{ color: '#6a8f6a', fontSize: '11px', marginTop: '1px' }}>{section.subtitle}</div>
                    )}
                  </div>
                  <SectionButton
                    section={section}
                    doneInfo={doneInfo}
                    remaining={remaining}
                    onWaterAll={() => waterSection(section)}
                    onUndo={() => undoSection(section.key)}
                  />
                </div>
                {section.plants.map(plant => (
                  <QuencherRow
                    key={plant.id}
                    plant={plant}
                    status={statusFor(plant)}
                    groupBy={groupBy}
                    isChecked={checked.has(plant.id)}
                    isWatered={wateredNow.has(plant.id)}
                    onToggle={() => toggle(plant.id)}
                  />
                ))}
              </div>
            );
          })}
        </div>
      )}

      <UndoToast
        toast={toast}
        bottom={groupBy === 'month' ? 16 : 96}
        onDone={() => setToast(null)}
        onUndone={() => toast?.after?.()}
      />

      {/* Bottom action bar */}
      {groupBy !== 'month' && (
        <div style={{
          position: 'fixed', bottom: 0, left: 0, right: 0,
          background: '#0f1f0f', borderTop: '1px solid #2d4a2d',
          padding: '16px', zIndex: 60,
        }}>
          <button
            onClick={quench}
            disabled={!checked.size || quenching}
            style={{
              width: '100%', background: checked.size ? '#4caf50' : '#1e331e',
              color: checked.size ? '#fff' : '#3a5a3a', border: 'none',
              borderRadius: '14px', padding: '16px', fontSize: '17px',
              fontWeight: '700', cursor: checked.size ? 'pointer' : 'default',
              transition: 'all 0.2s',
            }}
          >
            {quenching ? 'Quenching...' : checked.size
              ? `🚿 Quench ${checked.size} plant${checked.size !== 1 ? 's' : ''}`
              : 'Tap plants to check them off'}
          </button>
        </div>
      )}
    </div>
  );
}

function SectionButton({ section, doneInfo, remaining, onWaterAll, onUndo }) {
  const base = {
    height: '36px', padding: '0 14px', borderRadius: '18px', fontSize: '13px', fontWeight: '600',
    display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0, cursor: 'pointer', whiteSpace: 'nowrap',
  };
  if (doneInfo) {
    return (
      <button
        onClick={onUndo}
        disabled={!doneInfo.undoable}
        style={{ ...base, border: 'none', background: WATER, color: '#0f1f0f', fontWeight: '700', cursor: doneInfo.undoable ? 'pointer' : 'default' }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
        Watered {doneInfo.count}{doneInfo.undoable ? ' · Undo' : ''}
      </button>
    );
  }
  if (!remaining) return null;
  const strong = section.key === 'overdue' || section.urgent;
  return (
    <button
      onClick={onWaterAll}
      style={{
        ...base, background: 'transparent',
        border: `1px solid ${strong ? WATER : '#2d4a2d'}`, color: strong ? WATER : '#a8c5a0',
      }}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
        <path d="M12 2.7s-6 6.6-6 11.3a6 6 0 0 0 12 0c0-4.7-6-11.3-6-11.3z" />
      </svg>
      Water all
    </button>
  );
}

function QuencherRow({ plant, status, groupBy, isChecked, isWatered, onToggle }) {
  const overdue = status.state === 'late' || status.state === 'never';
  const ticked = isChecked || isWatered;
  return (
    <div
      onClick={onToggle}
      style={{
        display: 'flex', alignItems: 'center', gap: '12px',
        background: isWatered ? '#16293a' : isChecked ? '#0a2a0a' : '#1a2e1a',
        borderRadius: '12px', padding: '8px 12px',
        marginBottom: '6px', cursor: isWatered ? 'default' : 'pointer',
        border: `1px solid ${isWatered ? '#2f5566' : isChecked ? '#4caf50' : overdue ? LATE : '#2d4a2d'}`,
        opacity: isChecked ? 0.6 : 1,
        transition: 'all 0.15s',
      }}
    >
      <div style={{ width: '44px', height: '44px', borderRadius: '8px', overflow: 'hidden', flexShrink: 0, background: '#2d4a2d' }}>
        {plant.photoUrl ? (
          <img src={plant.photoUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px' }}>🌿</div>
        )}
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          color: isChecked ? '#6a8f6a' : '#fff', fontWeight: '600', fontSize: '15px',
          textDecoration: isChecked ? 'line-through' : 'none',
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>
          {plant.name}
        </div>
        <div style={{ color: isWatered ? WATER : groupBy === 'day' ? '#6a8f6a' : status.color, fontSize: '12px', marginTop: '2px', fontWeight: '600' }}>
          {isWatered
            ? '💧 Watered just now'
            : groupBy === 'day'
              ? (plant.location ? `📍 ${plant.location}` : ELSEWHERE)
              : `${status.icon} ${status.shortLabel}`}
        </div>
      </div>

      <div style={{
        width: '26px', height: '26px', borderRadius: '50%', flexShrink: 0,
        border: `2px solid ${isWatered ? WATER : isChecked ? '#4caf50' : '#2d4a2d'}`,
        background: isWatered ? WATER : isChecked ? '#4caf50' : 'transparent',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: isWatered ? '#0f1f0f' : '#fff', fontSize: '14px', fontWeight: '700',
      }}>
        {ticked ? '✓' : ''}
      </div>
    </div>
  );
}
