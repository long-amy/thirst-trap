import { useState, useEffect } from 'react';
import { collection, writeBatch, doc, serverTimestamp, deleteField } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { playWaterDrop, playCompletionChime, vibrate } from '../lib/sounds';
import { wateringStatus, fertilizerStatus, thirstScore, startOfLocalDay, CARE_COLORS } from '../lib/dates';
import { logCare, undoCare } from '../lib/careLogs';
import { useBackGuard } from '../hooks/useBackGuard';
import UndoToast from './UndoToast';
import {
  format, addDays, addMonths, startOfMonth, endOfMonth, eachDayOfInterval, getDay, isSameDay, isBefore,
} from 'date-fns';

const ELSEWHERE = '📦 Elsewhere';
// Anything further out than this collapses into one "Later" group so the list
// doesn't turn into a wall of single-plant date headers.
const HORIZON_DAYS = 7;
// How long a section's "Watered N · Undo" stays undoable.
const UNDO_MS = 6000;

const WATER = CARE_COLORS.water;
const FERT = CARE_COLORS.fertilizer;
const LATE = CARE_COLORS.late;

export default function ThirstQuencher({
  plants, roomsLabel, lastWatered, lastChecked = {}, waterHistory = {}, lastFertilized = {},
  user, household, onClose,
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
  const [basis] = useState(() => ({ lastWatered, lastChecked, lastFertilized }));

  useBackGuard(!done, onClose);

  const statusFor = plant => wateringStatus(plant, basis.lastWatered[plant.id], basis.lastChecked[plant.id]);
  const scoreFor = plant => thirstScore(plant, basis.lastWatered[plant.id], basis.lastChecked[plant.id]);

  const byThirst = [...plants].sort((a, b) => scoreFor(b) - scoreFor(a));

  // --- by room -------------------------------------------------------------
  function roomGroups() {
    const map = new Map();
    byThirst.forEach(plant => {
      const key = plant.location || ELSEWHERE;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(plant);
    });
    return [...map.keys()]
      .sort((a, b) => (a === ELSEWHERE ? 1 : b === ELSEWHERE ? -1 : a.localeCompare(b)))
      .map(key => ({
        key: `room-${key}`,
        title: key === ELSEWHERE ? ELSEWHERE : `📍 ${key}`,
        subtitle: null,
        plants: map.get(key),
        urgent: false,
      }));
  }

  // --- by day --------------------------------------------------------------
  // Buckets: everything already due lands in Overdue, then one group per
  // calendar day out to the horizon, then Later, then plants with no schedule.
  function dayGroups() {
    const buckets = new Map();
    const push = (key, plant) => {
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(plant);
    };

    byThirst.forEach(plant => {
      const { state, daysUntil } = statusFor(plant);
      if (state === 'unset') push('none', plant);
      else if (state === 'never' || state === 'late') push('overdue', plant);
      else if (daysUntil > HORIZON_DAYS) push('later', plant);
      else push(`d${daysUntil}`, plant);
    });

    const today = startOfLocalDay(new Date());
    const dayTitle = n =>
      n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : format(addDays(today, n), 'EEEE');

    const order = [
      { key: 'overdue', title: '⚠️ Overdue', subtitle: 'Should already have been watered', urgent: true, color: LATE },
      ...Array.from({ length: HORIZON_DAYS + 1 }, (_, n) => ({
        key: `d${n}`,
        title: dayTitle(n),
        subtitle: format(addDays(today, n), 'MMM d'),
        urgent: n === 0,
        color: n === 0 ? WATER : null,
      })),
      { key: 'later', title: 'Later', subtitle: `More than ${HORIZON_DAYS} days out`, urgent: false },
      { key: 'none', title: 'No schedule', subtitle: 'No watering interval set', urgent: false },
    ];

    return order
      .filter(g => buckets.has(g.key))
      .map(g => ({
        ...g,
        // Within a day, walk room by room so you're not criss-crossing the house
        plants: [...buckets.get(g.key)].sort(
          (a, b) =>
            (a.location || '￿').localeCompare(b.location || '￿') ||
            a.name.localeCompare(b.name)
        ),
      }));
  }

  const sections = groupBy === 'day' ? dayGroups() : groupBy === 'room' ? roomGroups() : [];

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
      const batch = writeBatch(db);
      const displayName = user.displayName?.split(' ')[0] || 'Someone';
      checked.forEach(plantId => {
        const logRef = doc(collection(db, 'wateringLogs'));
        batch.set(logRef, {
          plantId,
          householdId: household.id,
          wateredAt: serverTimestamp(),
          loggedBy: { userId: user.uid, displayName },
        });
        // Watering supersedes any "check pushed this out" override
        batch.update(doc(db, 'plants', plantId), { nextWateringOverride: deleteField() });
      });
      await batch.commit();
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
        <MonthView
          plants={plants}
          statusFor={statusFor}
          lastFertilized={basis.lastFertilized}
          waterHistory={waterHistory}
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

// --- Month view ----------------------------------------------------------------
// Future days show what's due, projected forward from each plant's schedule
// (water every N days, feed every M). Past days show what was actually logged.
function MonthView({ plants, statusFor, lastFertilized, waterHistory, wateredNow, onLog }) {
  const today = startOfLocalDay(new Date());
  const [month, setMonth] = useState(startOfMonth(today));
  const [selected, setSelected] = useState(today);

  const monthStart = startOfMonth(month);
  const monthEnd = endOfMonth(month);
  const days = eachDayOfInterval({ start: monthStart, end: monthEnd });
  const key = d => format(d, 'yyyy-MM-dd');

  // Projected due items per day, from today to the end of the shown month.
  const due = new Map();
  const add = (d, item) => {
    if (isBefore(d, monthStart) || isBefore(monthEnd, d)) return;
    const k = key(d);
    if (!due.has(k)) due.set(k, []);
    due.get(k).push(item);
  };
  const project = (plant, interval, first, kind, late) => {
    if (!interval) return;
    let d = first;
    let guard = 0;
    while (!isBefore(monthEnd, d) && guard++ < 400) {
      add(d, { plant, kind: late && isSameDay(d, today) ? 'late' : kind, late: late && isSameDay(d, today) ? late : 0 });
      d = addDays(d, interval);
    }
  };
  plants.forEach(plant => {
    const w = statusFor(plant);
    if (w.state !== 'unset') {
      const late = w.state === 'late' ? -w.daysUntil : w.state === 'never' ? 1 : 0;
      const first = late ? today : addDays(today, w.daysUntil);
      project(plant, w.interval, first, 'water', late);
    }
    const f = fertilizerStatus(plant, lastFertilized[plant.id]);
    if (f.interval && f.daysUntil !== null) {
      project(plant, f.interval, f.daysUntil < 0 ? today : addDays(today, f.daysUntil), 'feed', 0);
    }
  });

  // What was actually logged on past days (waterings and rain).
  const plantIds = new Set(plants.map(p => p.id));
  const byId = Object.fromEntries(plants.map(p => [p.id, p]));
  const logged = new Map();
  Object.entries(waterHistory).forEach(([plantId, list]) => {
    if (!plantIds.has(plantId)) return;
    list.forEach(({ date, rain }) => {
      const k = key(date);
      if (!logged.has(k)) logged.set(k, []);
      logged.get(k).push({ plant: byId[plantId], rain });
    });
  });

  const selPast = isBefore(selected, today);
  const selItems = selPast ? (logged.get(key(selected)) || []) : (due.get(key(selected)) || []);
  const selTitle = (isSameDay(selected, today) ? 'Today · ' : isSameDay(selected, addDays(today, 1)) ? 'Tomorrow · ' : '')
    + format(selected, 'EEE MMM d');

  const dot = (style) => <span style={{ width: '6px', height: '6px', borderRadius: '3px', boxSizing: 'border-box', ...style }} />;

  return (
    <div style={{ flex: 1, overflowY: 'auto', paddingBottom: '24px' }}>
      <div style={{ padding: '8px 12px 0' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <button aria-label="Previous month" onClick={() => setMonth(m => addMonths(m, -1))} style={navBtn}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <div style={{ color: '#e8f2e0', fontSize: '16px', fontWeight: '700' }}>{format(month, 'MMMM yyyy')}</div>
          <button aria-label="Next month" onClick={() => setMonth(m => addMonths(m, 1))} style={navBtn}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', fontSize: '11px', color: '#a8c5a0', textAlign: 'center', fontWeight: '600', marginBottom: '4px' }}>
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i}>{d}</span>)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '4px' }}>
          {Array.from({ length: getDay(monthStart) }, (_, i) => <span key={`pad-${i}`} />)}
          {days.map(d => {
            const past = isBefore(d, today);
            const isToday = isSameDay(d, today);
            const isSel = isSameDay(d, selected);
            const items = past ? [] : (due.get(key(d)) || []);
            const loggedHere = past ? (logged.get(key(d)) || []) : [];
            const kinds = [...new Set(items.map(i => i.kind))];
            const count = past ? loggedHere.length : items.length;
            return (
              <button
                key={key(d)}
                onClick={() => setSelected(d)}
                aria-label={`${format(d, 'MMMM d')}, ${count} plant${count !== 1 ? 's' : ''}`}
                style={{
                  height: '46px', borderRadius: '10px', padding: 0, cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px',
                  background: isSel ? '#2d4a2d' : past ? 'transparent' : '#1a2e1a',
                  border: `1px solid ${isSel ? '#4caf50' : isToday ? '#a8e080' : 'transparent'}`,
                }}
              >
                <span style={{
                  fontSize: '14px', fontWeight: isToday ? '700' : '500',
                  color: past ? '#a8c5a0' : isToday ? '#a8e080' : '#e8f2e0',
                }}>
                  {format(d, 'd')}
                </span>
                <span style={{ display: 'flex', gap: '2px', height: '6px', alignItems: 'center' }}>
                  {past
                    ? loggedHere.length > 0 && dot({ border: '1px solid #a8c5a0' })
                    : kinds.map(k => <span key={k}>{dot({ background: k === 'feed' ? FERT : k === 'late' ? LATE : WATER })}</span>)}
                </span>
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', gap: '14px', fontSize: '11px', color: '#a8c5a0', padding: '8px 2px 0', flexWrap: 'wrap' }}>
          <Legend color={WATER} label="Water" />
          <Legend color={FERT} label="Feed" />
          <Legend color={LATE} label="Overdue" />
          <Legend outline label="Logged" />
        </div>
      </div>

      <div style={{ marginTop: '12px', borderTop: '1px solid #2d4a2d', padding: '12px 12px 0', display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: '700', color: '#e8f2e0' }}>{selTitle}</h3>
          <span style={{ fontSize: '12px', color: '#a8c5a0' }}>
            {selItems.length} {selPast ? 'logged' : 'due'}
          </span>
        </div>
        {selItems.length === 0 && (
          <div style={{ color: '#6a8f6a', fontSize: '13px', padding: '8px 4px' }}>
            {selPast ? 'Nothing logged that day.' : 'Nothing due.'}
          </div>
        )}
        {selPast
          ? selItems.map(({ plant, rain }, i) => (
            <div key={`${plant.id}-${i}`} style={monthRow}>
              <span style={{ width: '8px', height: '8px', borderRadius: '4px', flexShrink: 0, border: `1px solid ${rain ? CARE_COLORS.rain : '#a8c5a0'}` }} />
              <span style={{ flex: 1, fontSize: '15px', fontWeight: '600', color: '#e8f2e0' }}>{plant.name}</span>
              <span style={{ fontSize: '12px', color: '#a8c5a0' }}>{rain ? '🌧️ Rained' : 'Watered'}</span>
            </div>
          ))
          : selItems.map(({ plant, kind, late }) => {
            const color = kind === 'feed' ? FERT : kind === 'late' ? LATE : WATER;
            const isFeed = kind === 'feed';
            const doneNow = !isFeed && wateredNow.has(plant.id);
            return (
              <div key={`${plant.id}-${kind}`} style={monthRow}>
                <span style={{ width: '8px', height: '8px', borderRadius: '4px', flexShrink: 0, background: color }} />
                <span style={{ flex: 1, minWidth: 0, fontSize: '15px', fontWeight: '600', color: '#e8f2e0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {plant.name}
                </span>
                <span style={{ fontSize: '12px', color: '#a8c5a0', whiteSpace: 'nowrap' }}>
                  {doneNow ? 'Watered' : isFeed ? 'Feed' : kind === 'late' ? `${late} day${late !== 1 ? 's' : ''} late` : 'Water'}
                </span>
                <button
                  aria-label={`${isFeed ? 'Feed' : 'Water'} ${plant.name}`}
                  onClick={() => !doneNow && onLog(plant, isFeed ? 'fertilizer' : 'water')}
                  style={{
                    width: '44px', height: '44px', borderRadius: '22px', flexShrink: 0, cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    border: `1px solid ${doneNow ? WATER : '#2d4a2d'}`,
                    background: doneNow ? WATER : 'transparent',
                    color: doneNow ? '#0f1f0f' : isFeed ? FERT : WATER,
                  }}
                >
                  {isFeed ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M12 21V11M12 11c0-4 3-7 8-7 0 5-3 7-8 7zM12 14c0-3-2-5-7-5 0 4 2 5 7 5z" />
                    </svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M12 2.7s-6 6.6-6 11.3a6 6 0 0 0 12 0c0-4.7-6-11.3-6-11.3z" />
                    </svg>
                  )}
                </button>
              </div>
            );
          })}
      </div>
    </div>
  );
}

function Legend({ color, label, outline }) {
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
      <span style={{
        width: '7px', height: '7px', borderRadius: '4px', boxSizing: 'border-box',
        background: outline ? 'transparent' : color, border: outline ? '1px solid #a8c5a0' : 'none',
      }} />
      {label}
    </span>
  );
}

const navBtn = {
  width: '44px', height: '44px', border: 'none', background: 'transparent', color: '#a8c5a0',
  display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
};
const monthRow = {
  display: 'flex', alignItems: 'center', gap: '12px', background: '#1a2e1a',
  border: '1px solid #2d4a2d', borderRadius: '12px', padding: '0 6px 0 12px', minHeight: '52px',
};
