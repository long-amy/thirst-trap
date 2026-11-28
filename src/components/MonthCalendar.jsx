import { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot, Timestamp } from 'firebase/firestore';
import {
  format, addDays, addMonths, startOfMonth, endOfMonth, eachDayOfInterval, getDay, isSameDay, isBefore,
} from 'date-fns';
import { db } from '../lib/firebase';
import { wateringStatus, fertilizerStatus, startOfLocalDay, toDate, isRainLog, CARE_COLORS } from '../lib/dates';

const WATER = CARE_COLORS.water;
const FERT = CARE_COLORS.fertilizer;
const LATE = CARE_COLORS.late;

const liveStatus = plant => wateringStatus(plant, plant.lastWateredAt, plant.lastCheckedAt, { rained: !!plant.lastWateredRain });

// Month view, shared by the Thirst Quencher and the wall dashboard.
// Future days show what's due, projected forward from each plant's schedule
// (water every N days, feed every M). Past days show what was actually logged,
// read with a query scoped to the visible month (never the whole history).
//
// `fill` stretches the grid to the parent's height with big cells (the
// dashboard's middle column) and lets the day list scroll inside.
export default function MonthCalendar({
  plants, household, statusFor = liveStatus, lastFertilizedFor = p => p.lastFertilizedAt, wateredNow, onLog, onSelectPlant, fill = false,
}) {
  const today = startOfLocalDay(new Date());
  const [month, setMonth] = useState(startOfMonth(today));
  const [selected, setSelected] = useState(today);

  const monthStart = startOfMonth(month);
  const monthEnd = endOfMonth(month);
  const days = eachDayOfInterval({ start: monthStart, end: monthEnd });
  const key = d => format(d, 'yyyy-MM-dd');
  const monthKey = format(monthStart, 'yyyy-MM');

  // Waterings and rain logged in the visible month. Skipped for months that are
  // entirely in the future; re-subscribes (and drops the old query) on change.
  const [fetched, setFetched] = useState({ monthKey: null, logs: [] });
  const hasPast = isBefore(monthStart, today);
  useEffect(() => {
    if (!hasPast) return undefined;
    const [y, m] = monthKey.split('-').map(Number);
    const from = new Date(y, m - 1, 1);
    const to = new Date(y, m, 1);
    const q = query(
      collection(db, 'wateringLogs'),
      where('householdId', '==', household.id),
      where('wateredAt', '>=', Timestamp.fromDate(from)),
      where('wateredAt', '<', Timestamp.fromDate(to)),
    );
    return onSnapshot(
      q,
      snap => setFetched({ monthKey, logs: snap.docs.map(d => d.data()) }),
      err => console.error('Month logs listener failed', err),
    );
  }, [monthKey, hasPast, household.id]);
  const monthLogs = fetched.monthKey === monthKey ? fetched.logs : [];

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
    const f = fertilizerStatus(plant, lastFertilizedFor(plant));
    if (f.interval && f.daysUntil !== null) {
      project(plant, f.interval, f.daysUntil < 0 ? today : addDays(today, f.daysUntil), 'feed', 0);
    }
  });

  // What was actually logged on past days (waterings and rain).
  const byId = Object.fromEntries(plants.map(p => [p.id, p]));
  const logged = new Map();
  monthLogs.forEach(log => {
    const date = toDate(log.wateredAt);
    const plant = byId[log.plantId];
    if (!date || !plant) return;
    const k = key(date);
    if (!logged.has(k)) logged.set(k, []);
    logged.get(k).push({ plant, rain: isRainLog(log) });
  });

  const selPast = isBefore(selected, today);
  const selItems = selPast ? (logged.get(key(selected)) || []) : (due.get(key(selected)) || []);
  const selTitle = (isSameDay(selected, today) ? 'Today · ' : isSameDay(selected, addDays(today, 1)) ? 'Tomorrow · ' : '')
    + format(selected, 'EEE MMM d');

  const dotSize = fill ? 8 : 6;
  const dot = style => <span style={{ width: `${dotSize}px`, height: `${dotSize}px`, borderRadius: '50%', boxSizing: 'border-box', display: 'block', flexShrink: 0, ...style }} />;

  return (
    <div style={fill
      ? { height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column', padding: '16px 16px 0', boxSizing: 'border-box' }
      : { flex: 1, overflowY: 'auto', paddingBottom: '24px' }}
    >
      <div style={fill ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } : { padding: '8px 12px 0' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <button aria-label="Previous month" onClick={() => setMonth(m => addMonths(m, -1))} style={navBtn}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <div style={{ color: '#e8f2e0', fontSize: fill ? '20px' : '16px', fontWeight: '700' }}>{format(month, 'MMMM yyyy')}</div>
          <button aria-label="Next month" onClick={() => setMonth(m => addMonths(m, 1))} style={navBtn}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', fontSize: '11px', color: '#a8c5a0', textAlign: 'center', fontWeight: '600', marginBottom: '4px' }}>
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i}>{d}</span>)}
        </div>
        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '4px',
          ...(fill ? { flex: 1, minHeight: 0, gridAutoRows: 'minmax(0, 1fr)' } : {}),
        }}>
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
                aria-pressed={isSel}
                style={{
                  height: fill ? '100%' : '46px', minHeight: 0, borderRadius: '10px', padding: fill ? '6px 8px' : 0, cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', gap: '4px',
                  alignItems: fill ? 'flex-start' : 'center', justifyContent: fill ? 'space-between' : 'center',
                  background: isSel ? '#2d4a2d' : past ? 'transparent' : '#1a2e1a',
                  border: `1px solid ${isSel ? '#4caf50' : isToday ? '#a8e080' : 'transparent'}`,
                }}
              >
                <span style={{
                  fontSize: fill ? '17px' : '14px', fontWeight: isToday ? '700' : '500',
                  color: past ? '#a8c5a0' : isToday ? '#a8e080' : '#e8f2e0',
                }}>
                  {format(d, 'd')}
                </span>
                <span style={{ display: 'flex', gap: '3px', height: `${dotSize}px`, alignItems: 'center' }}>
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

      <div style={{
        marginTop: '12px', borderTop: '1px solid #2d4a2d', padding: '12px 12px 0',
        display: 'flex', flexDirection: 'column', gap: '6px',
        ...(fill ? { flexShrink: 0, maxHeight: '36%', overflowY: 'auto', padding: '12px 0 16px' } : {}),
      }}>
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
        <div style={fill ? { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' } : { display: 'contents' }}>
          {selPast
            ? selItems.map(({ plant, rain }, i) => (
              <div key={`${plant.id}-${i}`} style={monthRow}>
                <span style={{ width: '8px', height: '8px', borderRadius: '4px', flexShrink: 0, border: `1px solid ${rain ? CARE_COLORS.rain : '#a8c5a0'}` }} />
                <PlantName plant={plant} onSelectPlant={onSelectPlant} />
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
                  <PlantName plant={plant} onSelectPlant={onSelectPlant} />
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
    </div>
  );
}

function PlantName({ plant, onSelectPlant }) {
  const style = {
    flex: 1, minWidth: 0, fontSize: '15px', fontWeight: '600', color: '#e8f2e0',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  };
  if (!onSelectPlant) return <span style={style}>{plant.name}</span>;
  return (
    <button
      type="button"
      onClick={() => onSelectPlant(plant)}
      style={{ ...style, background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', minHeight: '44px' }}
    >
      {plant.name}
    </button>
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
