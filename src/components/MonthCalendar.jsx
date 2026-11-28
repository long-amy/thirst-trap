import { useState, useEffect, useMemo, useCallback } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { format, isSameDay } from 'date-fns';
import { db } from '../lib/firebase';
import { logCare, CARE_KINDS } from '../lib/logging';
import {
  projectDueDates, projectFertilizerDates, nextDueDate, toDate,
  calendarDaysBetween, startOfLocalDay, todayISO, CARE_COLORS,
} from '../lib/dates';
import { buildMonthCells, monthBounds, groupLogsByDay, parseISODate, KIND_COLOR } from '../lib/calendarDays';
import { vibrate } from '../lib/sounds';
import EditLogSheet from './EditLogSheet';

const BTN = 44;
const AT_FIELDS = Object.fromEntries(Object.entries(CARE_KINDS).map(([k, v]) => [k, v.at]));
const EMPTY_LOGS = { water: [], check: [], feed: [] };

/**
 * Month grid (dots per day) plus the selected day's due plants and logs beneath it.
 *
 * `plants` is every plant in the household (archived ones are used to name old
 * logs). `activeRooms` narrows what shows; empty means all. `onToast({ message,
 * token? })` reports a log so the parent can show its Undo toast.
 *
 * `cellHeight` sizes the day cells (the phone calendar uses 46, the wall
 * dashboard ~88; `sixWeekCellHeight` lets a 6-row month shrink to fit). With
 * `fill` the component fills its parent's height and the day list scrolls
 * inside it instead of growing the page.
 */
export default function MonthCalendar({
  plants, household, user, onSelectPlant, onToast, activeRooms = [],
  cellHeight = 46, sixWeekCellHeight = cellHeight, fill = false,
}) {
  const [month, setMonth] = useState(() => new Date());
  const [selected, setSelected] = useState(() => startOfLocalDay(new Date()));
  const [logs, setLogs] = useState(EMPTY_LOGS);
  const [editing, setEditing] = useState(null);

  // Logs for the visible month only; re-subscribes (and unsubscribes) on month change.
  const monthKey = `${month.getFullYear()}-${month.getMonth()}`;
  useEffect(() => {
    const { start, end } = monthBounds(new Date(Number(monthKey.split('-')[0]), Number(monthKey.split('-')[1]), 1));
    const unsubs = Object.entries(CARE_KINDS).map(([kind, k]) => {
      const q = query(
        collection(db, k.coll),
        where('householdId', '==', household.id),
        where(k.at, '>=', start),
        where(k.at, '<', end),
      );
      return onSnapshot(q, snap => {
        setLogs(prev => ({ ...prev, [kind]: snap.docs.map(d => ({ id: d.id, ...d.data() })) }));
      }, err => console.error(`Calendar ${k.coll} listener failed`, err));
    });
    return () => { unsubs.forEach(u => u()); setLogs(EMPTY_LOGS); };
  }, [monthKey, household.id]);

  const active = useMemo(() => plants.filter(p => !p.archived), [plants]);
  const roomKey = activeRooms.join('|');
  const plantById = useMemo(() => Object.fromEntries(plants.map(p => [p.id, p])), [plants]);
  const inRooms = useCallback(
    plant => !activeRooms.length || (plant && activeRooms.includes(plant.location)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roomKey],
  );

  const cells = useMemo(() => buildMonthCells(month), [month]);
  const rowHeight = cells.length > 35 ? sixWeekCellHeight : cellHeight;
  const big = rowHeight >= 64;
  const todayKey = todayISO(); // changes at midnight when the parent re-renders

  // iso -> { water: [{plant, late}], feed: [{plant, late}] }
  const due = useMemo(() => {
    const out = {};
    const first = cells.find(Boolean)?.date;
    const last = cells[cells.length - 1]?.date;
    if (!first) return out;
    const today = parseISODate(todayKey);
    const add = (iso, kind, plant, lateDays) => {
      ((out[iso] ||= { water: [], feed: [] })[kind]).push({ plant, lateDays });
    };
    for (const plant of active.filter(inRooms)) {
      const waterDue = nextDueDate(plant, plant.lastWateredAt, plant.lastCheckedAt);
      for (const d of projectDueDates(plant, plant.lastWateredAt, plant.lastCheckedAt, first, last)) {
        const late = d.getTime() === today.getTime() && waterDue && waterDue < today
          ? calendarDaysBetween(waterDue, today) : 0;
        add(todayISO(d), 'water', plant, late);
      }
      const lastFed = toDate(plant.lastFertilizedAt);
      const feedDue = lastFed && plant.fertilizerIntervalDays
        ? new Date(lastFed.getFullYear(), lastFed.getMonth(), lastFed.getDate() + plant.fertilizerIntervalDays) : null;
      for (const d of projectFertilizerDates(plant, plant.lastFertilizedAt, first, last)) {
        const late = d.getTime() === today.getTime() && feedDue && feedDue < today
          ? calendarDaysBetween(feedDue, today) : 0;
        add(todayISO(d), 'feed', plant, late);
      }
    }
    return out;
  }, [active, cells, inRooms, todayKey]);

  const logsByDay = useMemo(() => {
    const filtered = Object.fromEntries(Object.entries(logs).map(([k, list]) => [
      k, list.filter(l => inRooms(plantById[l.plantId]) || (!activeRooms.length && !plantById[l.plantId])),
    ]));
    return groupLogsByDay(filtered, AT_FIELDS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logs, plantById, roomKey]);

  const todayStart = startOfLocalDay(new Date());
  const selIso = todayISO(selected);
  const selIsPast = selected < todayStart;
  const selIsToday = isSameDay(selected, todayStart);
  const selDue = due[selIso] || { water: [], feed: [] };
  const selLogs = logsByDay[selIso] || [];

  function dotsFor(iso, date) {
    const dots = [];
    const d = due[iso];
    if (date >= todayStart && d) {
      const lateRows = [...d.water, ...d.feed].filter(x => x.lateDays > 0).length;
      if (lateRows) dots.push({ color: CARE_COLORS.late });
      if (d.water.length > d.water.filter(x => x.lateDays > 0).length) dots.push({ color: CARE_COLORS.water });
      if (d.feed.length) dots.push({ color: CARE_COLORS.fertilizer });
    }
    const dayLogs = logsByDay[iso];
    if (dayLogs) {
      for (const kind of ['water', 'feed', 'check']) {
        if (dayLogs.some(l => l.kind === kind)) dots.push({ color: KIND_COLOR[kind], hollow: true });
      }
    }
    return dots.slice(0, 3);
  }

  async function logNow(plant, kind) {
    try {
      const token = await logCare({ plants: [plant], kind, household, user });
      if (kind === 'water') vibrate(30);
      onToast({ message: `${CARE_KINDS[kind].label} ${plant.name}`, token });
    } catch (err) {
      console.error('Care log failed', err);
      onToast({ message: `Couldn't log ${plant.name}` });
    }
  }

  const dueRows = [
    ...selDue.water.map(x => ({ ...x, kind: 'water' })),
    ...selDue.feed.map(x => ({ ...x, kind: 'feed' })),
  ].sort((a, b) => b.lateDays - a.lateDays || a.plant.name.localeCompare(b.plant.name));

  const dot = big ? 8 : 6;

  return (
    <div style={fill ? { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } : undefined}>
      <div style={{ background: '#1a2e1a', border: '1px solid #2d4a2d', borderRadius: '14px', padding: '12px', flexShrink: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
          <button aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} style={navBtn}>‹</button>
          <span style={{ fontWeight: '600', fontSize: big ? '20px' : '16px', color: '#fff' }}>{format(month, 'MMMM yyyy')}</span>
          <button aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} style={navBtn}>›</button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '4px', textAlign: 'center' }}>
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
            <div key={i} style={{ color: '#a8c5a0', fontSize: '12px', paddingBottom: '4px' }}>{d}</div>
          ))}
          {cells.map((cell, i) => {
            if (!cell) return <div key={`pad-${i}`} />;
            const isToday = isSameDay(cell.date, todayStart);
            const isSel = isSameDay(cell.date, selected);
            const dots = dotsFor(cell.iso, cell.date);
            return (
              <button
                key={cell.iso}
                aria-label={format(cell.date, 'EEEE, MMMM d')}
                aria-pressed={isSel}
                onClick={() => setSelected(cell.date)}
                style={{
                  minHeight: `${rowHeight}px`, boxSizing: 'border-box', borderRadius: '12px', cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', gap: '4px',
                  alignItems: big ? 'flex-start' : 'center',
                  justifyContent: big ? 'space-between' : 'center',
                  padding: big ? '8px 10px' : 0,
                  background: isSel ? '#4caf50' : big ? '#1e331e' : 'transparent',
                  border: isToday && !isSel ? '2px solid #4caf50' : '2px solid transparent',
                  color: isSel ? '#fff' : cell.date < todayStart ? '#a8c5a0' : '#fff',
                  fontSize: big ? '18px' : '14px', fontWeight: isSel || isToday ? '700' : '400',
                }}
              >
                <span style={{ lineHeight: 1 }}>{cell.date.getDate()}</span>
                <span style={{ display: 'flex', gap: '3px', height: `${dot}px`, alignItems: 'center' }}>
                  {dots.map((d, j) => (
                    <span key={j} style={{
                      width: `${dot}px`, height: `${dot}px`, borderRadius: '50%', boxSizing: 'border-box',
                      background: d.hollow ? 'transparent' : d.color,
                      border: d.hollow ? `1.5px solid ${isSel ? '#fff' : d.color}` : (isSel ? '1px solid #fff' : 'none'),
                    }} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div style={fill ? { flex: 1, minHeight: 0, overflowY: 'auto' } : undefined}>
        <h2 style={{ fontSize: '15px', color: '#a8c5a0', fontWeight: '600', margin: '18px 0 8px' }}>
          {format(selected, 'EEEE, MMM d')}{selIsToday ? ' · Today' : ''}
        </h2>

        {/* Two columns on the wall dashboard, where rows are narrower than they are tall */}
        <div style={big ? { display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '8px' } : undefined}>
          {!selIsPast && (
            dueRows.length === 0 ? (
              <Empty>Nothing due.</Empty>
            ) : dueRows.map(row => (
              <Row key={`${row.kind}-${row.plant.id}`} onOpen={() => onSelectPlant(row.plant)} name={row.plant.name}
                sub={row.lateDays > 0 ? `${row.lateDays} day${row.lateDays !== 1 ? 's' : ''} late` : row.kind === 'water' ? 'Water' : 'Feed'}
                subColor={row.lateDays > 0 ? CARE_COLORS.late : KIND_COLOR[row.kind]}
              >
                {selIsToday && (
                  <button
                    aria-label={`${row.kind === 'water' ? 'Water' : 'Feed'} ${row.plant.name}`}
                    onClick={() => logNow(row.plant, row.kind)}
                    style={{
                      width: BTN, height: BTN, flexShrink: 0, borderRadius: '12px', cursor: 'pointer', fontSize: '20px',
                      background: KIND_COLOR[row.kind], border: 'none',
                    }}
                  >
                    {row.kind === 'water' ? '💧' : '🌿'}
                  </button>
                )}
              </Row>
            ))
          )}

          {selLogs.length > 0 && (
            <>
              {!selIsPast && <h3 style={{ fontSize: '13px', color: '#6a8f6a', fontWeight: '600', margin: '14px 0 8px', gridColumn: '1 / -1' }}>Logged</h3>}
              {selLogs.map(l => {
                const plant = plantById[l.plantId];
                const name = plant?.name || 'Deleted plant';
                return (
                  <Row key={`${l.kind}-${l.id}`} onOpen={() => setEditing({ ...l, plantName: name })} name={name}
                    sub={`${CARE_KINDS[l.kind].label} · ${l.loggedBy?.displayName || 'Someone'} · ${format(l.at, 'h:mm a')}`}
                    subColor={KIND_COLOR[l.kind]}
                    dot={KIND_COLOR[l.kind]}
                  />
                );
              })}
            </>
          )}
          {selIsPast && selLogs.length === 0 && <Empty>No care logged this day.</Empty>}
        </div>
      </div>

      {editing && (
        <EditLogSheet
          log={editing}
          user={user}
          household={household}
          onClose={() => setEditing(null)}
          onDeleted={onToast}
        />
      )}
    </div>
  );
}

function Row({ name, sub, subColor, dot, onOpen, children }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '10px', minHeight: '56px', boxSizing: 'border-box',
      background: '#1a2e1a', border: '1px solid #2d4a2d', borderRadius: '12px', padding: '6px 8px 6px 12px', marginBottom: '8px',
    }}>
      <button
        type="button"
        onClick={onOpen}
        style={{
          flex: 1, minWidth: 0, minHeight: BTN, background: 'none', border: 'none', color: '#fff', cursor: 'pointer',
          textAlign: 'left', padding: 0, display: 'flex', alignItems: 'center', gap: '10px',
        }}
      >
        {dot && <span style={{ width: 8, height: 8, borderRadius: '50%', border: `2px solid ${dot}`, flexShrink: 0, boxSizing: 'border-box' }} />}
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: '15px', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
          <span style={{ display: 'block', fontSize: '12px', color: subColor }}>{sub}</span>
        </span>
      </button>
      {children}
    </div>
  );
}

function Empty({ children }) {
  return <p style={{ color: '#6a8f6a', fontSize: '14px', margin: '4px 0', gridColumn: '1 / -1' }}>{children}</p>;
}

const navBtn = { background: 'none', border: 'none', color: '#a8c5a0', fontSize: '24px', cursor: 'pointer', width: BTN, height: BTN };
