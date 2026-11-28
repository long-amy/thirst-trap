// Writing, editing and undoing care logs, shared by Home, the plant Care tab,
// the Thirst Quencher and the tablet dashboard so every entry point writes the
// same shape. src/lib/careLogs.js binds these to the app's Firestore instance;
// tests bind them to the emulator.
//
// Each plant also carries denormalized lastWateredAt / lastWateredRain /
// lastCheckedAt / lastFertilizedAt, so screens and the reminder function never
// read a plant's whole log history. Every create, edit, delete and undo here
// keeps them in step, in the same batch as the log write. `null` means "never";
// a missing field means "not backfilled yet" (scripts/backfill-last-care.mjs).
//
// Every write returns an "undo" record that undoCare() plays back: logs it
// created are deleted, logs it deleted are restored under their original ids,
// last-care fields are recomputed, and a "check pushed this out" override it
// cleared is put back (unless someone has changed it since).

import { collection, doc, writeBatch, deleteField, Timestamp, getDocs, getDoc, query, where } from 'firebase/firestore';
import { isSameDay } from 'date-fns';
import { toDate } from './dates.js';

export const LOG_KINDS = {
  water: { collection: 'wateringLogs', dateField: 'wateredAt' },
  rain: { collection: 'wateringLogs', dateField: 'wateredAt', extra: { source: 'rain' } },
  fertilizer: { collection: 'fertilizerLogs', dateField: 'fertilizedAt' },
  check: { collection: 'checkLogs', dateField: 'checkedAt' },
};

/** The plant field that mirrors the newest log in each collection. */
const LAST_FIELD = {
  wateringLogs: 'lastWateredAt',
  checkLogs: 'lastCheckedAt',
  fertilizerLogs: 'lastFertilizedAt',
};
const DATE_FIELD = { wateringLogs: 'wateredAt', checkLogs: 'checkedAt', fertilizerLogs: 'fertilizedAt' };

/** Watering and rain both reset the schedule; nothing else does. */
export const resetsSchedule = kind => kind === 'water' || kind === 'rain';

export const loggedByFor = user => ({
  userId: user.uid,
  displayName: user.displayName?.split(' ')[0] || 'Someone',
});

/** Midday on that calendar day, the same stamp the app uses for back-dated logs. */
export function noonOf(date) {
  return Timestamp.fromDate(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0));
}

/**
 * The stamp for a log. Picking *today* stamps now: noon would be in the future
 * before 12:00, and make a check later that morning look older than the watering.
 */
export function stampFor(when) {
  if (!when || isSameDay(when, new Date())) return Timestamp.now();
  return noonOf(when);
}

const millis = ts => (ts && typeof ts.toMillis === 'function' ? ts.toMillis() : null);
function later(a, b) {
  const ma = millis(a), mb = millis(b);
  if (ma === null) return b ?? null;
  if (mb === null) return a ?? null;
  return ma >= mb ? a : b;
}

const emptyUndo = () => ({ created: [], deleted: [], overrides: [], touched: [] });

export function createCareLogs(db) {
  /**
   * Newest log for a plant in one collection, after excluding `exclude` ids and
   * adding `extra` docs ({id, data}) that are about to be written.
   */
  async function newest(coll, householdId, plantId, { exclude = [], extra = [] } = {}) {
    const field = DATE_FIELD[coll];
    const snap = await getDocs(query(
      collection(db, coll),
      where('householdId', '==', householdId),
      where('plantId', '==', plantId),
    ));
    let best = null;
    const consider = data => {
      const ts = data[field];
      if (ts && later(best?.[field] ?? null, ts) === ts) best = data;
    };
    snap.forEach(d => { if (!exclude.includes(d.id)) consider(d.data()); });
    extra.forEach(e => consider(e.data));
    return best;
  }

  /** Plant fields for the newest log in `coll` (or nulls when none is left). */
  function lastFields(coll, log) {
    const at = log ? log[DATE_FIELD[coll]] : null;
    const fields = { [LAST_FIELD[coll]]: at };
    if (coll === 'wateringLogs') fields.lastWateredRain = !!log && log.source === 'rain';
    return fields;
  }

  /**
   * Log care for one or more plants in a single write.
   * items: [{ plant, kind, when }] where `when` is a Date (back-dated) or null (now).
   * `plant` is the live plant object; its last-care fields are compared, not re-read.
   *
   * Resolves as soon as the write is queued (Firestore applies it locally at
   * once), so Undo works with no signal in the garden. undo.committed is the
   * server acknowledgement for callers that need it.
   */
  async function logCare(items, { user, householdId }) {
    const batch = writeBatch(db);
    const undo = emptyUndo();
    const plantUpdates = new Map();

    items.forEach(({ plant, kind, when = null }) => {
      const meta = LOG_KINDS[kind];
      const stamp = stampFor(when);
      const ref = doc(collection(db, meta.collection));
      batch.set(ref, {
        plantId: plant.id,
        householdId,
        [meta.dateField]: stamp,
        loggedBy: loggedByFor(user),
        ...(meta.extra || {}),
      });
      undo.created.push(ref);

      const lastField = LAST_FIELD[meta.collection];
      const update = plantUpdates.get(plant.id) || {};
      const current = lastField in update ? update[lastField] : (plant[lastField] ?? null);
      const newestStamp = later(current, stamp);
      update[lastField] = newestStamp;
      undo.touched.push({ plantId: plant.id, collection: meta.collection });

      // Watering or rain resets the schedule, but only when it is now the latest
      // watering: back-dating an old one mustn't clear a check made since.
      if (resetsSchedule(kind) && newestStamp === stamp) {
        update.lastWateredRain = kind === 'rain';
        if (plant.nextWateringOverride && !('nextWateringOverride' in update)) {
          undo.overrides.push({ plantId: plant.id, value: plant.nextWateringOverride });
        }
        update.nextWateringOverride = deleteField();
      }
      plantUpdates.set(plant.id, update);
    });

    plantUpdates.forEach((update, plantId) => batch.update(doc(db, 'plants', plantId), update));
    undo.householdId = householdId;
    undo.committed = batch.commit();
    undo.committed.catch(err => console.error('Care log failed to sync', err));
    return undo;
  }

  /** log: { kind, id, data } as read from Firestore. */
  async function deleteLog(log) {
    const meta = LOG_KINDS[log.kind];
    const { plantId, householdId } = log.data;
    const remaining = await newest(meta.collection, householdId, plantId, { exclude: [log.id] });
    const batch = writeBatch(db);
    batch.delete(doc(db, meta.collection, log.id));
    batch.update(doc(db, 'plants', plantId), lastFields(meta.collection, remaining));
    await batch.commit();
    const undo = emptyUndo();
    undo.householdId = householdId;
    undo.deleted.push({ collection: meta.collection, id: log.id, data: log.data });
    undo.touched.push({ plantId, collection: meta.collection });
    return undo;
  }

  /**
   * Change what a log says happened, and/or its day. Keeping the same day keeps
   * the original time; a new day is stamped like other back-dated logs.
   * Changing between collections (say Watered → Fed) moves the document.
   */
  async function editLog(log, { kind, date }) {
    const from = LOG_KINDS[log.kind];
    const to = LOG_KINDS[kind];
    const { plantId, householdId } = log.data;
    const oldStamp = log.data[from.dateField];
    const oldDate = toDate(oldStamp);
    const stamp = oldDate && isSameDay(oldDate, date) ? oldStamp : stampFor(date);

    // eslint-disable-next-line no-unused-vars
    const { source, [from.dateField]: _old, ...rest } = log.data;
    const next = { ...rest, [to.dateField]: stamp, ...(to.extra || {}) };

    const batch = writeBatch(db);
    const plantUpdate = {};
    let newId = log.id;
    if (from.collection === to.collection) {
      batch.set(doc(db, from.collection, log.id), next);
      const top = await newest(to.collection, householdId, plantId, { exclude: [log.id], extra: [{ id: log.id, data: next }] });
      Object.assign(plantUpdate, lastFields(to.collection, top));
      if (resetsSchedule(kind) && top === next) plantUpdate.nextWateringOverride = deleteField();
    } else {
      const ref = doc(collection(db, to.collection));
      newId = ref.id;
      batch.delete(doc(db, from.collection, log.id));
      batch.set(ref, next);
      const fromTop = await newest(from.collection, householdId, plantId, { exclude: [log.id] });
      const toTop = await newest(to.collection, householdId, plantId, { extra: [{ id: ref.id, data: next }] });
      Object.assign(plantUpdate, lastFields(from.collection, fromTop), lastFields(to.collection, toTop));
      if (resetsSchedule(kind) && toTop === next) plantUpdate.nextWateringOverride = deleteField();
    }
    batch.update(doc(db, 'plants', plantId), plantUpdate);
    await batch.commit();
    return newId;
  }

  async function undoCare(undo) {
    const batch = writeBatch(db);
    const createdIds = undo.created.map(ref => ref.id);
    undo.created.forEach(ref => batch.delete(ref));
    undo.deleted.forEach(({ collection: name, id, data }) => batch.set(doc(db, name, id), data));

    // Recompute each touched plant's last-care fields from what will remain, so
    // a log the other household member made in the meantime isn't lost.
    const seen = new Set();
    for (const { plantId, collection: coll } of undo.touched) {
      const key = `${plantId}/${coll}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const restored = undo.deleted.filter(d => d.collection === coll && d.data.plantId === plantId);
      const top = await newest(coll, undo.householdId, plantId, { exclude: createdIds, extra: restored });
      const update = lastFields(coll, top);
      // Put a cleared override back only if nobody has set a new one since.
      const cleared = undo.overrides.find(o => o.plantId === plantId);
      if (cleared && coll === 'wateringLogs') {
        const now = (await getDoc(doc(db, 'plants', plantId))).get('nextWateringOverride');
        if (!now) update.nextWateringOverride = cleared.value;
      }
      batch.update(doc(db, 'plants', plantId), update);
    }
    await batch.commit();
  }

  return { logCare, deleteLog, editLog, undoCare };
}
