import { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { format } from 'date-fns';
import { db } from '../lib/firebase';
import { logCare, CARE_KINDS } from '../lib/logging';
import { wateringStatus, toDate, CARE_COLORS } from '../lib/dates';
import { todayPlan, upcomingDays, isWateredToday } from '../lib/dueGroups';
import { vibrate } from '../lib/sounds';
import { useDoctor } from '../hooks/useDoctor';
import { useUndoToast } from '../hooks/useUndoToast';
import { useWakeLock } from '../hooks/useWakeLock';
import { useMidnightTick } from '../hooks/useMidnightTick';
import { useNightDim } from '../hooks/useNightDim';
import { useBackGuard } from '../hooks/useBackGuard';
import MonthCalendar from '../components/MonthCalendar';
import DoctorCard from '../components/DoctorCard';
import UndoToast from '../components/UndoToast';
import { WaterButton, CareMenu } from '../components/CareControls';
import PlantDetailScreen from './PlantDetailScreen';

const HEADER_H = 72;
const AMBER = { bg: '#2a2614', border: '#4a4020', text: '#e0c070' };
const FEED = CARE_COLORS.fertilizer;

/** Live data wrapper: one plants listener, plant-doctor suggestions, then the view. */
export default function DashboardScreen({ user, household, onOpenApp }) {
  const [plants, setPlants] = useState([]);

  useEffect(() => {
    const q = query(collection(db, 'plants'), where('householdId', '==', household.id));
    return onSnapshot(q, snap => setPlants(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
  }, [household.id]);

  const active = useMemo(() => plants.filter(p => !p.archived), [plants]);
  const { suggestions, hide } = useDoctor(household.id, active);

  return (
    <DashboardView
      plants={plants} user={user} household={household}
      suggestions={suggestions} onHideSuggestion={hide} onOpenApp={onOpenApp}
    />
  );
}

/** Presentational dashboard: everything it shows comes in as props (plus the calendar's own month query). */
export function DashboardView({ plants, user, household, suggestions, onHideSuggestion, onOpenApp }) {
  const todayKey = useMidnightTick();
  useWakeLock(true);
  const { dimmed, lift, now } = useNightDim();
  const { toast, show, dismiss, undo } = useUndoToast();
  const [detail, setDetail] = useState(null);
  const [menuPlant, setMenuPlant] = useState(null);
  const [busyRooms, setBusyRooms] = useState(() => new Set());

  useBackGuard(!!detail, () => setDetail(null));

  const active = plants.filter(p => !p.archived);
  const plan = todayPlan(active);
  const days = upcomingDays(active);
  const suggested = active.filter(p => suggestions[p.id]);
  const firstName = user.displayName?.trim().split(/\s+/)[0] || user.email?.split('@')[0] || 'you';

  async function careLog(plant, kind, date = null) {
    try {
      const token = await logCare({ plants: [plant], kind, date, household, user });
      if (kind === 'water') vibrate(30);
      const when = date ? ` · ${format(date, 'MMM d')}` : '';
      show({ message: `${CARE_KINDS[kind].label} ${plant.name}${when}`, token });
    } catch (err) {
      console.error('Care log failed', err);
      show({ message: `Couldn't log ${plant.name}` });
    }
  }

  async function waterRoom(group) {
    const targets = group.plants.filter(p => !isWateredToday(p));
    if (!targets.length || busyRooms.has(group.key)) return;
    setBusyRooms(prev => new Set(prev).add(group.key));
    try {
      const token = await logCare({ plants: targets, kind: 'water', household, user });
      vibrate([40, 40, 40]);
      show({ message: `Watered ${targets.length} in ${group.room}`, token });
    } catch (err) {
      console.error('Water all failed', err);
      show({ message: `Couldn't water ${group.room}` });
    } finally {
      setBusyRooms(prev => { const next = new Set(prev); next.delete(group.key); return next; });
    }
  }

  const nSuggestions = suggested.length;

  return (
    <div data-today={todayKey} style={{
      height: '100dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
      background: '#0f1f0f', color: '#fff', fontFamily: 'system-ui, -apple-system, sans-serif',
    }}>
      <header style={{
        height: HEADER_H, flexShrink: 0, boxSizing: 'border-box', padding: '0 20px',
        display: 'flex', alignItems: 'center', gap: '12px', borderBottom: '1px solid #2d4a2d',
      }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '22px', fontWeight: '700', whiteSpace: 'nowrap' }}>
            🌿 {format(new Date(), 'EEEE, MMMM d')}
          </div>
          <div style={{ fontSize: '12px', color: '#a8c5a0', marginTop: '2px' }}>signed in as {firstName}</div>
        </div>
        <Pill
          bg={plan.total && plan.watered === plan.total ? '#1e3a1e' : '#1e331e'}
          border={plan.total && plan.watered === plan.total ? '#4caf50' : '#2d4a2d'}
          color={plan.total && plan.watered === plan.total ? '#a8e080' : '#a8c5a0'}
        >
          {plan.total ? `💧 Watered today ${plan.watered} of ${plan.total}` : '💧 Nothing due today'}
        </Pill>
        {nSuggestions > 0 && (
          <Pill bg={AMBER.bg} border={AMBER.border} color={AMBER.text}>
            🩺 {nSuggestions} suggestion{nSuggestions !== 1 ? 's' : ''}
          </Pill>
        )}
        <button
          type="button"
          onClick={onOpenApp}
          style={{
            minHeight: '44px', padding: '0 16px', borderRadius: '10px', cursor: 'pointer', fontSize: '14px', fontWeight: '700',
            background: '#1e331e', color: '#a8e080', border: '1px solid #4caf50',
          }}
        >
          Open app
        </button>
      </header>

      <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '25fr 50fr 25fr' }}>
        {/* LEFT: what's coming, plus the plant doctor */}
        <section aria-label="Next 7 days" style={{ ...column, padding: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px' }}>
          <ColumnTitle>Next 7 days</ColumnTitle>
          {days.length === 0 && <p style={muted}>Nothing scheduled this week.</p>}
          {days.map(day => (
            <div key={day.iso} style={{ marginBottom: '14px' }}>
              <div style={{ fontSize: '13px', fontWeight: '700', color: '#a8e080', marginBottom: '2px' }}>
                {day.title} <span style={{ color: '#6a8f6a', fontWeight: '400' }}>· {format(day.date, 'MMM d')}</span>
              </div>
              {day.items.map(({ plant, kind }) => (
                <button
                  key={`${kind}-${plant.id}`}
                  type="button"
                  onClick={() => setDetail(plant)}
                  style={{
                    display: 'block', width: '100%', textAlign: 'left', minHeight: '28px', padding: '3px 0',
                    background: 'none', border: 'none', cursor: 'pointer', color: '#fff', fontSize: '14px',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                  }}
                >
                  {plant.name}
                  {plant.location && <span style={{ color: '#a8c5a0', fontSize: '12px' }}> · {plant.location}</span>}
                  {kind === 'feed' && <span style={{ color: FEED, fontSize: '12px', fontWeight: '600' }}> · feed</span>}
                </button>
              ))}
            </div>
          ))}
          </div>

          {suggested.length > 0 && (
            <div style={{ flexShrink: 0, padding: '12px 16px 16px', borderTop: '1px solid #2d4a2d', maxHeight: '55%', overflowY: 'auto' }}>
              <ColumnTitle>Plant doctor</ColumnTitle>
              <div style={{ color: AMBER.text, fontSize: '13px', fontWeight: '600', margin: '0 0 6px' }}>{suggested[0].name}</div>
              <DoctorCard
                plant={suggested[0]}
                suggestion={suggestions[suggested[0].id]}
                onResolved={() => onHideSuggestion(suggested[0].id)}
              />
              {suggested.length > 1 && (
                <p style={{ ...muted, marginTop: '8px' }}>+{suggested.length - 1} more in the app</p>
              )}
            </div>
          )}
        </section>

        {/* MIDDLE: month calendar */}
        <section aria-label="Calendar" style={{ ...column, borderLeft: '1px solid #2d4a2d', borderRight: '1px solid #2d4a2d', overflow: 'hidden' }}>
          <MonthCalendar
            fill
            cellHeight={80}
            sixWeekCellHeight={68}
            plants={plants}
            household={household}
            user={user}
            onSelectPlant={setDetail}
            onToast={show}
          />
        </section>

        {/* RIGHT: today */}
        <section aria-label="Today" style={{ ...column, overflowY: 'auto' }}>
          <ColumnTitle>Today</ColumnTitle>
          {plan.groups.length === 0 && <p style={muted}>Nothing to water today. 🌱</p>}
          {plan.groups.map(group => {
            const pending = group.plants.filter(p => !isWateredToday(p));
            return (
              <div key={group.key} style={{ marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' }}>
                  <span style={{ fontSize: '14px', fontWeight: '700', color: '#a8c5a0', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {group.title}
                  </span>
                  {pending.length > 0 ? (
                    <button
                      type="button"
                      aria-label={`Water all ${pending.length} in ${group.room}`}
                      disabled={busyRooms.has(group.key)}
                      onClick={() => waterRoom(group)}
                      style={{ ...roomBtn, background: '#1e331e', color: CARE_COLORS.water, border: `1px solid ${CARE_COLORS.water}` }}
                    >
                      💧 Water all
                    </button>
                  ) : (
                    <span style={{ ...roomBtn, display: 'inline-flex', alignItems: 'center', cursor: 'default', color: '#a8e080', border: '1px solid transparent' }}>✓ Done</span>
                  )}
                </div>
                {group.plants.map(plant => (
                  <TodayRow
                    key={plant.id}
                    plant={plant}
                    now={now}
                    onOpen={() => setDetail(plant)}
                    onWater={() => careLog(plant, 'water')}
                    onMenu={() => setMenuPlant(plant)}
                  />
                ))}
              </div>
            );
          })}
        </section>
      </div>

      {detail && (
        <div
          onClick={() => setDetail(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(0,0,0,0.65)', display: 'flex', justifyContent: 'center', alignItems: 'center' }}
        >
          <div
            role="dialog"
            aria-label={detail.name}
            onClick={e => e.stopPropagation()}
            style={{ position: 'relative', width: '480px', maxWidth: '100%', height: 'calc(100dvh - 32px)', overflowY: 'auto', borderRadius: '16px', background: '#0f1f0f', border: '1px solid #2d4a2d' }}
          >
            <PlantDetailScreen
              plant={detail}
              user={user}
              household={household}
              onBack={() => setDetail(null)}
              onPlantUpdate={setDetail}
              onSelectPlant={setDetail}
            />
          </div>
          <button
            type="button"
            aria-label="Close plant"
            onClick={() => setDetail(null)}
            style={{ position: 'fixed', top: 16, right: 16, width: 48, height: 48, borderRadius: '50%', cursor: 'pointer', fontSize: '20px', background: '#1e331e', color: '#fff', border: '1px solid #2d4a2d' }}
          >
            ✕
          </button>
        </div>
      )}

      {menuPlant && (
        <CareMenu
          plant={menuPlant}
          bottom={24}
          onClose={() => setMenuPlant(null)}
          onPick={(kind, date) => { careLog(menuPlant, kind, date); setMenuPlant(null); }}
        />
      )}

      <UndoToast toast={toast} onUndo={undo} onDismiss={dismiss} bottom={24} />

      {dimmed && (
        <div
          role="button"
          tabIndex={0}
          aria-label="Tap to wake the display"
          onClick={lift}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') lift(); }}
          style={{ position: 'fixed', inset: 0, zIndex: 500, background: 'rgba(0,0,0,0.7)', cursor: 'pointer' }}
        />
      )}
    </div>
  );
}

function TodayRow({ plant, now, onOpen, onWater, onMenu }) {
  const done = isWateredToday(plant);
  const status = wateringStatus(plant, plant.lastWateredAt, plant.lastCheckedAt);
  const wateredAt = toDate(plant.lastWateredAt);
  const justNow = done && wateredAt && now - wateredAt.getTime() < 10 * 60 * 1000;
  const late = status.state === 'late' || status.state === 'never';
  const text = done ? (justNow ? 'Watered just now' : 'Watered today') : status.label;
  const color = done ? '#a8c5a0' : late ? CARE_COLORS.late : CARE_COLORS.water;

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '10px', minHeight: '68px', boxSizing: 'border-box',
      background: '#1a2e1a', border: '1px solid #2d4a2d', borderRadius: '12px', padding: '6px 8px', marginBottom: '8px',
      opacity: done ? 0.75 : 1,
    }}>
      <div style={{ width: 44, height: 44, borderRadius: '10px', overflow: 'hidden', flexShrink: 0, background: '#2d4a2d' }}>
        {plant.photoUrl ? (
          <img src={plant.photoUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px' }}>🌿</div>
        )}
      </div>
      <button
        type="button"
        onClick={onOpen}
        style={{ flex: 1, minWidth: 0, minHeight: '44px', padding: 0, background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', color: '#fff' }}
      >
        <span style={{ display: 'block', fontSize: '15px', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{plant.name}</span>
        <span style={{ display: 'block', fontSize: '12px', fontWeight: '600', color }}>{text}</span>
      </button>
      <WaterButton plant={plant} size={56} done={done} onWater={onWater} onMenu={onMenu} />
    </div>
  );
}

function Pill({ bg, border, color, children }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', minHeight: '36px', padding: '0 14px', borderRadius: '18px',
      background: bg, border: `1px solid ${border}`, color, fontSize: '14px', fontWeight: '700', whiteSpace: 'nowrap',
    }}>
      {children}
    </span>
  );
}

function ColumnTitle({ children }) {
  return (
    <h2 style={{ margin: '0 0 10px', fontSize: '12px', letterSpacing: '1.5px', textTransform: 'uppercase', color: '#6a8f6a', fontWeight: '700' }}>
      {children}
    </h2>
  );
}

const column = { padding: '16px', boxSizing: 'border-box', minHeight: 0 };
const muted = { color: '#6a8f6a', fontSize: '14px', margin: '4px 0' };
const roomBtn = {
  minHeight: '44px', padding: '0 12px', borderRadius: '10px', fontSize: '13px', fontWeight: '700',
  cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0,
};
