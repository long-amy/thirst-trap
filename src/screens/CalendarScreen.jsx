import { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useUndoToast } from '../hooks/useUndoToast';
import MonthCalendar from '../components/MonthCalendar';
import UndoToast from '../components/UndoToast';

const NAV_HEIGHT = 64;

function readRooms(householdId) {
  try {
    const arr = JSON.parse(window.sessionStorage.getItem(`tt:rooms:${householdId}`) || '[]');
    return new Set(Array.isArray(arr) ? arr.filter(r => typeof r === 'string') : []);
  } catch { return new Set(); }
}

function writeRooms(householdId, set) {
  try { window.sessionStorage.setItem(`tt:rooms:${householdId}`, JSON.stringify([...set])); } catch { /* storage unavailable */ }
}

export default function CalendarScreen({ user, household, onSelectPlant }) {
  const [plants, setPlants] = useState([]);
  const [roomFilter, setRoomFilter] = useState(() => readRooms(household.id));
  const { toast, show, dismiss, undo } = useUndoToast();

  useEffect(() => {
    const q = query(collection(db, 'plants'), where('householdId', '==', household.id));
    return onSnapshot(q, snap => setPlants(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
  }, [household.id]);

  const locations = useMemo(
    () => [...new Set(plants.filter(p => !p.archived).map(p => p.location).filter(Boolean))].sort(),
    [plants],
  );
  const activeRooms = locations.length > 1 ? locations.filter(l => roomFilter.has(l)) : [];

  function updateRooms(next) {
    setRoomFilter(next);
    writeRooms(household.id, next);
  }
  function toggleRoom(loc) {
    const next = new Set(roomFilter);
    next.has(loc) ? next.delete(loc) : next.add(loc);
    updateRooms(next);
  }

  return (
    <div style={{
      minHeight: '100dvh', background: '#0f1f0f', color: '#fff',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      padding: `20px 16px ${NAV_HEIGHT + 24}px`, boxSizing: 'border-box',
    }}>
      <h1 style={{ fontSize: '24px', fontWeight: '700', margin: '0 0 12px' }}>📅 Calendar</h1>

      {locations.length > 1 && (
        <div className="no-scrollbar" style={{ display: 'flex', gap: '6px', overflowX: 'auto', marginBottom: '10px', alignItems: 'center' }}>
          <span style={{ color: '#6a8f6a', fontSize: '12px', flexShrink: 0 }}>📍</span>
          <Chip active={!activeRooms.length} onClick={() => updateRooms(new Set())}>All</Chip>
          {locations.map(loc => (
            <Chip key={loc} active={roomFilter.has(loc)} onClick={() => toggleRoom(loc)}>{loc}</Chip>
          ))}
        </div>
      )}
      {activeRooms.length > 0 && (
        <div style={{ color: '#6a8f6a', fontSize: '12px', marginBottom: '10px' }}>Showing: {activeRooms.join(', ')}</div>
      )}

      <MonthCalendar
        plants={plants}
        household={household}
        user={user}
        onSelectPlant={onSelectPlant}
        onToast={show}
        activeRooms={activeRooms}
      />

      <UndoToast toast={toast} onUndo={undo} onDismiss={dismiss} />
    </div>
  );
}

function Chip({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      style={{
        flexShrink: 0, padding: '5px 10px', borderRadius: '20px', fontSize: '12px', cursor: 'pointer', whiteSpace: 'nowrap',
        fontWeight: active ? '700' : '400',
        background: active ? '#2d4a1e' : '#1e331e',
        color: active ? '#a8e080' : '#a8c5a0',
        border: `1px solid ${active ? '#4caf50' : '#2d4a2d'}`,
      }}
    >
      {children}
    </button>
  );
}
