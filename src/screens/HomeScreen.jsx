import { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot, writeBatch, doc, updateDoc, deleteField, Timestamp } from 'firebase/firestore';
import { signOut } from 'firebase/auth';
import { db, auth } from '../lib/firebase';
import AddPlantModal from '../components/AddPlantModal';
import HouseholdModal from '../components/HouseholdModal';
import ThirstQuencher from '../components/ThirstQuencher';
import NotificationSettings from '../components/NotificationSettings';
import ArchivePlantModal from '../components/ArchivePlantModal';
import QuickLogSheet from '../components/QuickLogSheet';
import UndoToast from '../components/UndoToast';
import { logCare } from '../lib/careLogs';
import { suggestInterval, MUTE_DAYS } from '../lib/doctor';
import { wateringStatus, thirstScore, isRainLog, toDate, ENTRY_META, CARE_COLORS } from '../lib/dates';
import { archiveReasonLabel, archiveReason } from '../lib/archive';
import { useBackGuard } from '../hooks/useBackGuard';
import { useLongPress, noSelect } from '../hooks/useLongPress';

const OLIVE = CARE_COLORS.check;
const RAIN = CARE_COLORS.rain;
const NAV_HEIGHT = 64;
const VIEW_KEY = 'thirstTrap.homeView'; // per phone, like the mockup: 'grid' | 'list'
const ROOMS_KEY = 'thirstTrap.rooms'; // per phone: the room chips picked on Home, shared with the Quencher

function loadRooms() {
  try {
    const saved = JSON.parse(localStorage.getItem(ROOMS_KEY) || '[]');
    return new Set(Array.isArray(saved) ? saved : []);
  } catch {
    return new Set();
  }
}

const SORT_OPTIONS = [
  { key: 'thirstiest', label: '💧 Thirstiest' },
  { key: 'alpha', label: 'A → Z' },
  { key: 'recent', label: '🆕 Recent' },
];

export default function HomeScreen({ user, household, onSelectPlant }) {
  const [plants, setPlants] = useState([]);
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [lastWatered, setLastWatered] = useState({});
  const [lastWasRain, setLastWasRain] = useState({});
  const [lastChecked, setLastChecked] = useState({});
  const [sort, setSort] = useState('thirstiest');
  const [view, setView] = useState(() => localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid');
  const [rooms, setRooms] = useState(loadRooms);
  const [waterHistory, setWaterHistory] = useState({}); // plantId -> [{ date, rain }] newest first
  const [checkHistory, setCheckHistory] = useState({}); // plantId -> [Date] newest first
  const [lastFertilized, setLastFertilized] = useState({});
  const [quickLog, setQuickLog] = useState(null); // plant whose drop was held
  const [toast, setToast] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [showHousehold, setShowHousehold] = useState(false);
  const [showQuencher, setShowQuencher] = useState(false);
  const [multiSelect, setMultiSelect] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [batching, setBatching] = useState(false);
  const [showNotifSettings, setShowNotifSettings] = useState(false);
  const [showBatchDatePicker, setShowBatchDatePicker] = useState(false);
  const [pendingBatchType, setPendingBatchType] = useState(null);
  const [batchDate, setBatchDate] = useState('');
  const [showBulkArchive, setShowBulkArchive] = useState(false);
  const [archiveReasonFilter, setArchiveReasonFilter] = useState(null);

  // Back gesture unwinds these layers instead of closing the app
  useBackGuard(showBatchDatePicker, () => setShowBatchDatePicker(false));
  useBackGuard(multiSelect && !showBatchDatePicker && !showBulkArchive, () => { setMultiSelect(false); setSelected(new Set()); });
  useBackGuard(showArchived && !multiSelect, () => setShowArchived(false));

  useEffect(() => {
    if (!household) return;
    const q = query(collection(db, 'plants'), where('householdId', '==', household.id));
    return onSnapshot(q, snap => {
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      docs.sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
      setPlants(docs);
    });
  }, [household]);

  useEffect(() => {
    if (!household) return;
    const q = query(collection(db, 'wateringLogs'), where('householdId', '==', household.id));
    return onSnapshot(q, snap => {
      const map = {};
      const rain = {};
      const history = {};
      snap.docs.forEach(d => {
        const data = d.data();
        const { plantId, wateredAt } = data;
        const seconds = wateredAt?.seconds ?? 0;
        if (!map[plantId] || seconds > (map[plantId]?.seconds ?? 0)) {
          map[plantId] = wateredAt;
          rain[plantId] = isRainLog(data);
        }
        const date = toDate(wateredAt);
        if (date) (history[plantId] ||= []).push({ date, rain: isRainLog(data) });
      });
      Object.values(history).forEach(list => list.sort((a, b) => b.date - a.date));
      setLastWatered(map);
      setLastWasRain(rain);
      setWaterHistory(history);
    });
  }, [household]);

  useEffect(() => {
    if (!household) return;
    const q = query(collection(db, 'checkLogs'), where('householdId', '==', household.id));
    return onSnapshot(q, snap => {
      const map = {};
      const history = {};
      snap.docs.forEach(d => {
        const { plantId, checkedAt } = d.data();
        const seconds = checkedAt?.seconds ?? 0;
        if (!map[plantId] || seconds > (map[plantId]?.seconds ?? 0)) map[plantId] = checkedAt;
        const date = toDate(checkedAt);
        if (date) (history[plantId] ||= []).push(date);
      });
      Object.values(history).forEach(list => list.sort((a, b) => b - a));
      setLastChecked(map);
      setCheckHistory(history);
    });
  }, [household]);

  useEffect(() => {
    if (!household) return;
    const q = query(collection(db, 'fertilizerLogs'), where('householdId', '==', household.id));
    return onSnapshot(q, snap => {
      const map = {};
      snap.docs.forEach(d => {
        const { plantId, fertilizedAt } = d.data();
        const seconds = fertilizedAt?.seconds ?? 0;
        if (!map[plantId] || seconds > (map[plantId]?.seconds ?? 0)) map[plantId] = fertilizedAt;
      });
      setLastFertilized(map);
    });
  }, [household]);

  const activePlants = plants.filter(p => !p.archived);
  const archivedPlants = plants.filter(p => p.archived);
  const locations = [...new Set(activePlants.map(p => p.location).filter(Boolean))].sort();
  // Only rooms that still exist count, so a renamed room can't leave a stuck filter.
  const activeRooms = new Set([...rooms].filter(r => locations.includes(r)));
  const inRooms = p => !activeRooms.size || activeRooms.has(p.location);
  const archivedReasons = [...new Set(archivedPlants.map(p => p.archiveReason || 'none'))];

  function sortedPlants() {
    const pool = showArchived ? archivedPlants : activePlants;
    const term = search.toLowerCase();
    let filtered = pool.filter(p =>
      p.name.toLowerCase().includes(term) || p.location?.toLowerCase().includes(term)
    );
    if (!showArchived) filtered = filtered.filter(inRooms);
    if (showArchived && archiveReasonFilter) {
      filtered = filtered.filter(p => (p.archiveReason || 'none') === archiveReasonFilter);
    }
    if (showArchived) {
      return [...filtered].sort((a, b) => (b.archivedAt?.seconds ?? 0) - (a.archivedAt?.seconds ?? 0));
    }
    if (sort === 'alpha') return [...filtered].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'recent') return filtered;
    return [...filtered].sort(
      (a, b) =>
        thirstScore(b, lastWatered[b.id], lastChecked[b.id]) -
        thirstScore(a, lastWatered[a.id], lastChecked[a.id])
    );
  }

  function enterMultiSelect(plantId) {
    setMultiSelect(true);
    setSelected(new Set([plantId]));
  }

  function saveRooms(next) {
    setRooms(next);
    localStorage.setItem(ROOMS_KEY, JSON.stringify([...next]));
  }

  function toggleRoom(room) {
    const next = new Set(activeRooms);
    next.has(room) ? next.delete(room) : next.add(room);
    saveRooms(next);
  }

  // One-tap logging from a list row: tap the drop to water now, or hold it
  // for a check, feed, rain or a past day. Every one offers Undo.
  async function quickLogCare(plant, kind, when = null) {
    try {
      const undo = await logCare([{ plant, kind, when }], { user, householdId: household.id });
      const past = ENTRY_META[kind].past;
      setToast({ text: `${past} ${plant.name}${when ? ` · ${when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}`, undo });
    } catch (err) {
      console.error('Quick log failed', err);
      setToast({ text: 'Could not save. Try again.', undo: null });
    }
  }

  // Plant doctor: Apply sets the suggested interval; Dismiss mutes the plant's
  // suggestions for both of you for a month.
  async function applySuggestion(plant, interval) {
    try {
      await updateDoc(doc(db, 'plants', plant.id), { waterIntervalDays: interval, doctorMutedUntil: deleteField() });
    } catch (err) {
      console.error('Apply suggestion failed', err);
    }
  }

  async function dismissSuggestion(plant) {
    const until = new Date();
    until.setDate(until.getDate() + MUTE_DAYS);
    try {
      await updateDoc(doc(db, 'plants', plant.id), { doctorMutedUntil: Timestamp.fromDate(until) });
    } catch (err) {
      console.error('Dismiss suggestion failed', err);
    }
  }

  function changeView(next) {
    setView(next);
    localStorage.setItem(VIEW_KEY, next);
  }

  function toggleSelect(plantId) {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(plantId) ? next.delete(plantId) : next.add(plantId);
      return next;
    });
  }

  function exitMultiSelect() {
    setMultiSelect(false);
    setSelected(new Set());
  }

  // Selects whatever's on screen, so filtering to a location first ("Patio")
  // and then Select all is the quick way to log rain or put a group away.
  function toggleSelectAll() {
    const ids = displayPlants.map(p => p.id);
    const allOn = ids.length > 0 && ids.every(id => selected.has(id));
    setSelected(allOn ? new Set() : new Set(ids));
  }

  async function unarchiveSelected() {
    if (!selected.size || batching) return;
    setBatching(true);
    const batch = writeBatch(db);
    selected.forEach(plantId => {
      batch.update(doc(db, 'plants', plantId), {
        archived: false,
        archivedAt: deleteField(),
        archiveReason: deleteField(),
        archiveNote: deleteField(),
        archivedBy: deleteField(),
      });
    });
    try {
      await batch.commit();
      exitMultiSelect();
    } catch (err) {
      console.error('Unarchive failed', err);
    }
    setBatching(false);
  }

  function initiateBatch(type) {
    if (!selected.size) return;
    setPendingBatchType(type);
    setBatchDate(new Date().toISOString().split('T')[0]);
    setShowBatchDatePicker(true);
  }

  async function confirmBatchLog() {
    if (!pendingBatchType || !batchDate || batching) return;
    setBatching(true);
    const [year, month, day] = batchDate.split('-').map(Number);
    const loggedAt = Timestamp.fromDate(new Date(year, month - 1, day, 12, 0, 0));
    const displayName = user.displayName?.split(' ')[0] || 'Someone';
    const batch = writeBatch(db);

    selected.forEach(plantId => {
      if (pendingBatchType === 'water' || pendingBatchType === 'rain') {
        const logRef = doc(collection(db, 'wateringLogs'));
        batch.set(logRef, {
          plantId, householdId: household.id, wateredAt: loggedAt, loggedBy: { userId: user.uid, displayName },
          ...(pendingBatchType === 'rain' ? { source: 'rain' } : {}),
        });
        batch.update(doc(db, 'plants', plantId), { nextWateringOverride: deleteField() });
      } else if (pendingBatchType === 'check') {
        const logRef = doc(collection(db, 'checkLogs'));
        batch.set(logRef, { plantId, householdId: household.id, checkedAt: loggedAt, loggedBy: { userId: user.uid, displayName } });
      } else if (pendingBatchType === 'fertilize') {
        const logRef = doc(collection(db, 'fertilizerLogs'));
        batch.set(logRef, { plantId, householdId: household.id, fertilizedAt: loggedAt, loggedBy: { userId: user.uid, displayName } });
      }
    });

    await batch.commit();
    setBatching(false);
    setShowBatchDatePicker(false);
    exitMultiSelect();
  }

  const displayPlants = sortedPlants();

  return (
    <div style={{
      minHeight: '100dvh', background: '#0f1f0f',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      paddingBottom: multiSelect ? `${NAV_HEIGHT + 128}px` : `${NAV_HEIGHT + 24}px`,
    }}>
      <div style={{ padding: '20px 16px 12px', position: 'sticky', top: 0, background: '#0f1f0f', zIndex: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '8px' }}>
          <h1 style={{ color: '#fff', fontSize: '24px', fontWeight: '700', margin: 0 }}>
            🌿 {household.name ? `${household.name}'s Plants` : 'My Plants'}
          </h1>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button
              onClick={() => setShowHousehold(true)}
              style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                background: '#1e331e', border: '1px solid #2d4a2d',
                borderRadius: '10px', padding: '6px 10px', cursor: 'pointer',
              }}
            >
              <span style={{ fontSize: '14px' }}>🏠</span>
              <span style={{ fontSize: '13px', fontWeight: '700', color: '#fff', maxWidth: '80px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {household.name || household.id}
              </span>
            </button>
            <button
              onClick={() => setShowNotifSettings(true)}
              style={iconBtn}
            >
              🔔
            </button>
            <button
              onClick={() => signOut(auth)}
              style={iconBtn}
            >
              ⏻
            </button>
          </div>
        </div>

        {!multiSelect && (
          <>
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by name or location..."
              style={{
                width: '100%', background: '#1e331e', border: '1px solid #2d4a2d',
                borderRadius: '10px', padding: '10px 14px', color: '#fff', fontSize: '15px',
                outline: 'none', boxSizing: 'border-box', marginBottom: '10px',
              }}
            />
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <div className="no-scrollbar" style={{ flex: 1, minWidth: 0, display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px', alignItems: 'center' }}>
              {!showArchived && (
                <>
                  <span style={{ color: '#6a8f6a', fontSize: '12px', flexShrink: 0 }}>Sort:</span>
                  {SORT_OPTIONS.map(opt => (
                    <Chip key={opt.key} active={sort === opt.key} onClick={() => setSort(opt.key)}>
                      {opt.label}
                    </Chip>
                  ))}
                </>
              )}
              {archivedPlants.length > 0 && (
                <Chip
                  active={showArchived}
                  activeBg="#3a3018"
                  activeColor="#e0c070"
                  activeBorder="#8a7030"
                  onClick={() => { setShowArchived(v => !v); setArchiveReasonFilter(null); exitMultiSelect(); }}
                >
                  📦 Archived ({archivedPlants.length})
                </Chip>
              )}
            </div>
            <ViewToggle view={view} onChange={changeView} />
            </div>

            {showArchived && archivedReasons.length > 1 && (
              <div className="no-scrollbar" style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px', marginTop: '6px' }}>
                <Chip active={!archiveReasonFilter} activeBg="#3a3018" activeColor="#e0c070" activeBorder="#8a7030" onClick={() => setArchiveReasonFilter(null)}>
                  All
                </Chip>
                {archivedReasons.map(key => {
                  const r = archiveReason(key);
                  return (
                    <Chip
                      key={key}
                      active={archiveReasonFilter === key}
                      activeBg="#3a3018"
                      activeColor="#e0c070"
                      activeBorder="#8a7030"
                      onClick={() => setArchiveReasonFilter(f => (f === key ? null : key))}
                    >
                      {r ? `${r.icon} ${r.label}` : 'No reason'}
                    </Chip>
                  );
                })}
              </div>
            )}

            {locations.length > 1 && !showArchived && (
              <div className="no-scrollbar" style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px', marginTop: '6px' }}>
                <span style={{ color: '#6a8f6a', fontSize: '12px', flexShrink: 0, alignSelf: 'center' }}>📍</span>
                <Chip active={!activeRooms.size} activeBg="#2d4a1e" activeColor="#a8e080" activeBorder="#4caf50" onClick={() => saveRooms(new Set())}>
                  All
                </Chip>
                {locations.map(loc => (
                  <Chip
                    key={loc}
                    active={activeRooms.has(loc)}
                    activeBg="#2d4a1e"
                    activeColor="#a8e080"
                    activeBorder="#4caf50"
                    onClick={() => toggleRoom(loc)}
                  >
                    {loc}
                  </Chip>
                ))}
              </div>
            )}
            {view === 'list' && !showArchived && (
              <div style={{ color: '#a8c5a0', fontSize: '12px', marginTop: '8px' }}>
                {activeRooms.size ? [...activeRooms].join(' + ') : 'All rooms'} · {displayPlants.length} plant{displayPlants.length !== 1 ? 's' : ''}
              </div>
            )}
          </>
        )}

        {multiSelect && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ color: '#a8c5a0', fontSize: '14px' }}>
              {selected.size} plant{selected.size !== 1 ? 's' : ''} selected
            </span>
            <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
              <button onClick={toggleSelectAll} style={{ background: 'none', border: 'none', color: '#a8e080', cursor: 'pointer', fontSize: '14px', padding: 0 }}>
                {displayPlants.length > 0 && displayPlants.every(p => selected.has(p.id)) ? 'Select none' : 'Select all'}
              </button>
              <button onClick={exitMultiSelect} style={{ background: 'none', border: 'none', color: '#a8c5a0', cursor: 'pointer', fontSize: '14px', padding: 0 }}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {displayPlants.length === 0 && !search && (
        <div style={{ textAlign: 'center', padding: '60px 24px', color: '#a8c5a0' }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>{showArchived ? '📦' : '🪴'}</div>
          <p style={{ fontSize: '16px', margin: 0 }}>
            {showArchived ? 'Nothing archived.' : 'No plants yet. Add your first one!'}
          </p>
        </div>
      )}

      <div style={
        view === 'list'
          ? { display: 'flex', flexDirection: 'column', gap: '6px', padding: '12px 12px 0' }
          : { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', padding: '12px 16px 0' }
      }>
        {displayPlants.map(plant => (
          <PlantTile
            key={plant.id}
            variant={view}
            plant={plant}
            lastWateredTs={lastWatered[plant.id]}
            lastCheckedTs={lastChecked[plant.id]}
            lastWasRain={!!lastWasRain[plant.id]}
            multiSelect={multiSelect}
            isSelected={selected.has(plant.id)}
            onLongPress={() => enterMultiSelect(plant.id)}
            onClick={() => (multiSelect ? toggleSelect(plant.id) : onSelectPlant(plant))}
            onWater={() => quickLogCare(plant, 'water')}
            onHoldWater={() => setQuickLog(plant)}
            suggestion={view === 'list' && !multiSelect
              ? suggestInterval(plant, waterHistory[plant.id], checkHistory[plant.id])
              : null}
            onApplySuggestion={interval => applySuggestion(plant, interval)}
            onDismissSuggestion={() => dismissSuggestion(plant)}
          />
        ))}
      </div>

      {!multiSelect && !showArchived && (
        <>
          <button
            onClick={() => setShowQuencher(true)}
            style={{
              position: 'fixed', bottom: `${NAV_HEIGHT + 16}px`, left: '20px',
              width: '56px', height: '56px', borderRadius: '50%',
              background: '#1e3a1e', border: '1px solid #4caf50', color: '#fff',
              cursor: 'pointer', boxShadow: '0 4px 16px rgba(76,175,80,0.2)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 20,
              fontSize: '24px',
            }}
          >
            🚿
          </button>
          <button
            onClick={() => setShowAdd(true)}
            style={{
              position: 'fixed', bottom: `${NAV_HEIGHT + 16}px`, right: '20px',
              width: '56px', height: '56px', borderRadius: '50%',
              background: '#4caf50', color: '#fff', border: 'none',
              cursor: 'pointer', boxShadow: '0 4px 16px rgba(76,175,80,0.4)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 20,
            }}
          >
            <span style={{ fontSize: '24px' }}>🌱</span>
          </button>
        </>
      )}

      {multiSelect && (
        <div style={{
          position: 'fixed', bottom: `${NAV_HEIGHT}px`, left: 0, right: 0,
          background: '#1a2e1a', borderTop: '1px solid #2d4a2d',
          padding: '12px 16px 16px', display: 'flex', flexDirection: 'column', gap: '8px', zIndex: 30,
        }}>
          {showArchived ? (
            <BatchButton onClick={unarchiveSelected} disabled={!selected.size || batching} outline="#e0c070">
              {batching ? 'Restoring…' : `↩️ Unarchive ${selected.size || ''}`.trim()}
            </BatchButton>
          ) : (
            <>
              <div style={{ display: 'flex', gap: '8px' }}>
                <BatchButton onClick={() => initiateBatch('water')} disabled={!selected.size || batching} fill={CARE_COLORS.water}>💧 Water</BatchButton>
                <BatchButton onClick={() => initiateBatch('rain')} disabled={!selected.size || batching} outline={RAIN}>🌧️ Rain</BatchButton>
                <BatchButton onClick={() => initiateBatch('check')} disabled={!selected.size || batching} outline={OLIVE}>✓ Check</BatchButton>
                <BatchButton onClick={() => initiateBatch('fertilize')} disabled={!selected.size || batching} fill={CARE_COLORS.fertilizer}>🌿 Fert.</BatchButton>
              </div>
              <button
                onClick={() => selected.size && setShowBulkArchive(true)}
                disabled={!selected.size || batching}
                style={{
                  background: 'none', border: 'none', color: '#e0c070', fontSize: '13px', fontWeight: '600',
                  padding: '4px', cursor: 'pointer', opacity: !selected.size ? 0.5 : 1,
                }}
              >
                📦 Archive selected (end of season)
              </button>
            </>
          )}
        </div>
      )}

      {showBatchDatePicker && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ background: '#1a2e1a', borderRadius: '16px', padding: '24px', width: '300px', margin: '20px', border: '1px solid #2d4a2d' }}>
            <h3 style={{ color: '#fff', margin: '0 0 6px', fontSize: '18px' }}>
              {BATCH_META[pendingBatchType]?.icon} {pendingBatchType === 'rain' ? 'When did it rain?' : 'When?'}
            </h3>
            <p style={{ color: '#a8c5a0', fontSize: '13px', margin: '0 0 16px' }}>
              {selected.size} plant{selected.size !== 1 ? 's' : ''} selected
            </p>
            <input
              type="date"
              value={batchDate}
              max={new Date().toISOString().split('T')[0]}
              onChange={e => setBatchDate(e.target.value)}
              style={{
                width: '100%', background: '#0f1f0f', border: '1px solid #2d4a2d',
                borderRadius: '10px', padding: '12px', color: '#fff', fontSize: '16px',
                boxSizing: 'border-box', marginBottom: '16px', outline: 'none',
              }}
            />
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                onClick={confirmBatchLog}
                disabled={!batchDate || batching}
                style={{
                  flex: 1,
                  background: BATCH_META[pendingBatchType]?.color,
                  color: '#fff', border: 'none', borderRadius: '10px', padding: '12px',
                  fontWeight: '700', cursor: 'pointer', fontSize: '15px',
                }}
              >
                {batching ? 'Saving...' : 'Confirm'}
              </button>
              <button
                onClick={() => setShowBatchDatePicker(false)}
                style={{ flex: 1, background: 'transparent', color: '#a8c5a0', border: '1px solid #2d4a2d', borderRadius: '10px', padding: '12px', cursor: 'pointer', fontSize: '15px' }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showBulkArchive && (
        <ArchivePlantModal
          plants={activePlants.filter(p => selected.has(p.id))}
          user={user}
          defaultReason="season"
          onClose={() => setShowBulkArchive(false)}
          onArchived={exitMultiSelect}
        />
      )}
      {quickLog && (
        <QuickLogSheet
          plant={quickLog}
          onLog={(kind, when) => quickLogCare(quickLog, kind, when)}
          onClose={() => setQuickLog(null)}
        />
      )}
      <UndoToast toast={toast} onDone={() => setToast(null)} bottom={NAV_HEIGHT + 16} />
      {showNotifSettings && <NotificationSettings user={user} onClose={() => setShowNotifSettings(false)} />}
      {showAdd && <AddPlantModal user={user} household={household} onClose={() => setShowAdd(false)} />}
      {showHousehold && <HouseholdModal household={household} onClose={() => setShowHousehold(false)} />}
      {showQuencher && (
        <ThirstQuencher
          plants={activePlants.filter(inRooms)}
          roomsLabel={activeRooms.size ? [...activeRooms].join(' + ') : null}
          waterHistory={waterHistory}
          lastFertilized={lastFertilized}
          lastWatered={lastWatered}
          lastChecked={lastChecked}
          user={user}
          household={household}
          onClose={() => setShowQuencher(false)}
        />
      )}
    </div>
  );
}

const BATCH_META = {
  water: { icon: '💧', color: CARE_COLORS.water },
  rain: { icon: '🌧️', color: RAIN },
  check: { icon: '✓', color: OLIVE },
  fertilize: { icon: '🌿', color: CARE_COLORS.fertilizer },
};

function BatchButton({ onClick, disabled, fill, outline, children }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        flex: 1, minWidth: 0,
        background: fill || 'transparent',
        color: fill ? '#fff' : outline,
        border: fill ? 'none' : `2px solid ${outline}`,
        borderRadius: '12px', padding: '13px 4px', fontSize: '14px', fontWeight: '700',
        cursor: 'pointer', opacity: disabled ? 0.5 : 1,
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}
    >
      {children}
    </button>
  );
}

function Chip({ active, onClick, children, activeBg = '#4caf50', activeColor = '#fff', activeBorder }) {
  return (
    <button
      onClick={onClick}
      style={{
        flexShrink: 0, padding: '5px 10px', borderRadius: '20px', fontSize: '12px',
        fontWeight: active ? '700' : '400',
        background: active ? activeBg : '#1e331e',
        color: active ? activeColor : '#a8c5a0',
        border: active && !activeBorder ? 'none' : `1px solid ${active ? activeBorder : '#2d4a2d'}`,
        cursor: 'pointer', whiteSpace: 'nowrap',
      }}
    >
      {children}
    </button>
  );
}

function PlantTile({
  plant, variant = 'grid', lastWateredTs, lastCheckedTs, lastWasRain, multiSelect, isSelected,
  onLongPress, onClick, onWater, onHoldWater, suggestion, onApplySuggestion, onDismissSuggestion,
}) {
  const [doctorOpen, setDoctorOpen] = useState(false);
  // Swallows the click that ends a hold, so entering multi-select doesn't
  // immediately un-select the plant that was held.
  const hold = useLongPress(() => onLongPress(), 600)();
  const holdDrop = useLongPress(() => onHoldWater?.(), 500, { isolate: true })();

  const status = wateringStatus(plant, lastWateredTs, lastCheckedTs, { rained: lastWasRain });
  const needsAttention = !plant.archived && (status.state === 'late' || status.state === 'never');

  const borderColor = plant.archived
    ? '#4a4020'
    : isSelected
      ? '#4caf50'
      : needsAttention
        ? CARE_COLORS.late
        : '#2d4a2d';

  const photo = plant.photoUrl ? (
    <img
      src={plant.photoUrl}
      alt=""
      style={{ width: '100%', height: '100%', objectFit: 'cover', filter: plant.archived ? 'grayscale(0.7)' : 'none', opacity: plant.archived ? 0.7 : 1 }}
    />
  ) : (
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: variant === 'list' ? '22px' : '40px', opacity: plant.archived ? 0.5 : 1 }}>🌿</div>
  );

  const selectDot = multiSelect && (
    <div style={{
      width: '22px', height: '22px', borderRadius: '50%', flexShrink: 0,
      background: isSelected ? '#4caf50' : 'rgba(0,0,0,0.5)',
      border: '2px solid #fff', boxSizing: 'border-box',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: '13px', color: '#fff',
    }}>
      {isSelected ? '✓' : ''}
    </div>
  );

  if (variant === 'list') {
    const expanded = !!suggestion && doctorOpen;
    const row = (
      <div
        onClick={onClick}
        {...hold}
        style={{
          ...noSelect,
          display: 'flex', alignItems: 'center', gap: '12px',
          background: '#1a2e1a', borderRadius: '12px', padding: '8px 12px 8px 8px', cursor: 'pointer',
          border: expanded ? 'none' : `1px solid ${borderColor}`,
          boxShadow: isSelected ? '0 0 0 1px #4caf50' : 'none',
        }}
      >
        <div style={{ width: '44px', height: '44px', borderRadius: '8px', overflow: 'hidden', background: '#2d4a2d', flexShrink: 0 }}>
          {photo}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: plant.archived ? '#a8c5a0' : '#fff', fontWeight: '600', fontSize: '15px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {plant.name}
          </div>
          {plant.location && (
            <div style={{ color: '#a8c5a0', fontSize: '12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {plant.location}
            </div>
          )}
          {suggestion && !expanded && (
            <button
              onClick={e => { e.stopPropagation(); setDoctorOpen(true); }}
              style={{
                marginTop: '4px', maxWidth: '100%', border: 'none', cursor: 'pointer',
                fontSize: '11px', fontWeight: '600', color: '#e0a060', background: '#3a3018',
                borderRadius: '6px', padding: '3px 8px', textAlign: 'left',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block',
              }}
            >
              💡 {suggestion.chip}
            </button>
          )}
        </div>
        <span style={{
          fontSize: '12px', fontWeight: '600', whiteSpace: 'nowrap', flexShrink: 0,
          color: plant.archived ? '#e0c070' : status.color,
          maxWidth: '45%', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>
          {plant.archived ? archiveReasonLabel(plant) : `${status.icon} ${status.shortLabel}`}
        </span>
        {!plant.archived && !multiSelect && onWater && (
          <button
            aria-label={`Water ${plant.name} (hold for more)`}
            {...holdDrop}
            onClick={e => { e.stopPropagation(); onWater(); }}
            style={{
              ...noSelect,
              width: '44px', height: '44px', borderRadius: '22px', flexShrink: 0, marginRight: '-4px',
              display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
              background: status.daysAgo === 0 ? CARE_COLORS.water : 'transparent',
              color: status.daysAgo === 0 ? '#0f1f0f' : CARE_COLORS.water,
              border: `1px solid ${status.daysAgo === 0 ? CARE_COLORS.water : '#2d4a2d'}`,
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 2.7s-6 6.6-6 11.3a6 6 0 0 0 12 0c0-4.7-6-11.3-6-11.3z" />
            </svg>
          </button>
        )}
        {selectDot}
      </div>
    );
    if (!expanded) return row;
    return (
      <div style={{ background: '#1a2e1a', border: '1px solid #8a7030', borderRadius: '12px', overflow: 'hidden' }}>
        {row}
        <div style={{ background: '#2a2614', borderTop: '1px solid #4a4020', padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e0c070" strokeWidth="2" aria-hidden="true" style={{ flexShrink: 0, marginTop: '1px' }}>
              <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3" />
            </svg>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ fontSize: '14px', fontWeight: '700', color: '#e0c070' }}>{suggestion.title}</div>
              <div style={{ fontSize: '13px', color: '#d8d0b0', lineHeight: 1.45 }}>{suggestion.reason}</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              onClick={() => { setDoctorOpen(false); onApplySuggestion(suggestion.interval); }}
              style={{ flex: 1, height: '44px', borderRadius: '10px', border: 'none', background: '#e0c070', color: '#2a2614', fontWeight: '700', fontSize: '14px', cursor: 'pointer' }}
            >
              Apply · every {suggestion.interval} days
            </button>
            <button
              onClick={() => { setDoctorOpen(false); onDismissSuggestion(); }}
              style={{ height: '44px', padding: '0 16px', borderRadius: '10px', border: '1px solid #4a4020', background: 'transparent', color: '#d8d0b0', fontSize: '14px', cursor: 'pointer' }}
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={onClick}
      {...hold}
      style={{
        ...noSelect,
        background: '#1a2e1a', borderRadius: '16px', overflow: 'hidden', cursor: 'pointer',
        border: `1px solid ${borderColor}`,
        boxShadow: isSelected ? '0 0 0 2px #4caf50' : needsAttention ? `0 0 0 1px ${CARE_COLORS.late}44` : 'none',
        transition: 'box-shadow 0.15s',
      }}
    >
      <div style={{ aspectRatio: '1', overflow: 'hidden', background: '#2d4a2d', position: 'relative' }}>
        {photo}
        {multiSelect && <div style={{ position: 'absolute', top: '8px', right: '8px' }}>{selectDot}</div>}
      </div>
      <div style={{ padding: '10px' }}>
        <div style={{ color: plant.archived ? '#a8c5a0' : '#fff', fontWeight: '600', fontSize: '14px', marginBottom: '4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {plant.name}
        </div>
        {plant.location && (
          <div style={{ color: '#a8c5a0', fontSize: '12px', marginBottom: '6px' }}>📍 {plant.location}</div>
        )}
        {plant.archived ? (
          <div style={{
            display: 'inline-block', background: '#3a301844', color: '#e0c070',
            borderRadius: '6px', padding: '2px 6px', fontSize: '11px', fontWeight: '600',
            maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {archiveReasonLabel(plant)}
          </div>
        ) : (
          <div style={{
            display: 'inline-block', background: status.color + '22', color: status.color,
            borderRadius: '6px', padding: '2px 6px', fontSize: '11px', fontWeight: '600',
          }}>
            {status.icon} {status.label}
          </div>
        )}
      </div>
    </div>
  );
}

function ViewToggle({ view, onChange }) {
  const btn = active => ({
    width: '34px', height: '28px', border: 'none', borderRadius: '7px',
    background: active ? '#2d4a2d' : 'transparent', color: active ? '#a8e080' : '#a8c5a0',
    display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0,
  });
  return (
    <div
      role="group"
      aria-label="View"
      style={{
        flexShrink: 0, display: 'flex', gap: '2px', padding: '2px',
        background: '#1a2e1a', border: '1px solid #2d4a2d', borderRadius: '10px',
      }}
    >
      <button aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => onChange('grid')} style={btn(view === 'grid')}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" />
        </svg>
      </button>
      <button aria-label="List view" aria-pressed={view === 'list'} onClick={() => onChange('list')} style={btn(view === 'list')}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
        </svg>
      </button>
    </div>
  );
}

const iconBtn = {
  background: '#1e331e', border: '1px solid #2d4a2d', borderRadius: '10px',
  padding: '6px 10px', cursor: 'pointer', fontSize: '16px', color: '#a8c5a0', lineHeight: 1,
};
