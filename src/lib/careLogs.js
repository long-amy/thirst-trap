// Writing, editing and undoing care logs, shared by Home, the plant Care tab
// and the Thirst Quencher so every entry point writes the same shape.
//
// Every write returns an "undo" record that undoCare() can play back: the logs
// it created get deleted, logs it deleted get restored under their original ids,
// and any "check pushed this out" override it cleared is put back.

import { collection, doc, writeBatch, deleteField, Timestamp, serverTimestamp } from 'firebase/firestore';
import { isSameDay } from 'date-fns';
import { db } from './firebase';
import { toDate } from './dates';

export const LOG_KINDS = {
  water: { collection: 'wateringLogs', dateField: 'wateredAt' },
  rain: { collection: 'wateringLogs', dateField: 'wateredAt', extra: { source: 'rain' } },
  fertilizer: { collection: 'fertilizerLogs', dateField: 'fertilizedAt' },
  check: { collection: 'checkLogs', dateField: 'checkedAt' },
};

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

const emptyUndo = () => ({ created: [], deleted: [], overrides: [] });

/**
 * Log care for one or more plants in a single write.
 * items: [{ plant, kind, when }] where `when` is a Date (back-dated) or null (now).
 */
export async function logCare(items, { user, householdId }) {
  const batch = writeBatch(db);
  const undo = emptyUndo();
  items.forEach(({ plant, kind, when = null }) => {
    const meta = LOG_KINDS[kind];
    const ref = doc(collection(db, meta.collection));
    batch.set(ref, {
      plantId: plant.id,
      householdId,
      [meta.dateField]: when ? noonOf(when) : serverTimestamp(),
      loggedBy: loggedByFor(user),
      ...(meta.extra || {}),
    });
    undo.created.push(ref);
    if (resetsSchedule(kind)) {
      if (plant.nextWateringOverride) {
        undo.overrides.push({ plantId: plant.id, value: plant.nextWateringOverride });
      }
      batch.update(doc(db, 'plants', plant.id), { nextWateringOverride: deleteField() });
    }
  });
  await batch.commit();
  return undo;
}

/** log: { kind, id, data } as read from Firestore. */
export async function deleteLog(log) {
  const meta = LOG_KINDS[log.kind];
  const batch = writeBatch(db);
  batch.delete(doc(db, meta.collection, log.id));
  await batch.commit();
  const undo = emptyUndo();
  undo.deleted.push({ collection: meta.collection, id: log.id, data: log.data });
  return undo;
}

/**
 * Change what a log says happened, and/or its day. Keeping the same day keeps
 * the original time; a new day is stamped at midday like other back-dated logs.
 * Changing between collections (say Watered → Fed) moves the document.
 */
export async function editLog(log, { kind, date }) {
  const from = LOG_KINDS[log.kind];
  const to = LOG_KINDS[kind];
  const oldStamp = log.data[from.dateField];
  const oldDate = toDate(oldStamp);
  const stamp = oldDate && isSameDay(oldDate, date) ? oldStamp : noonOf(date);

  // eslint-disable-next-line no-unused-vars
  const { source, [from.dateField]: _old, ...rest } = log.data;
  const next = { ...rest, [to.dateField]: stamp, ...(to.extra || {}) };

  const batch = writeBatch(db);
  if (from.collection === to.collection) {
    batch.set(doc(db, from.collection, log.id), next);
  } else {
    batch.delete(doc(db, from.collection, log.id));
    batch.set(doc(collection(db, to.collection)), next);
  }
  await batch.commit();
}

export async function undoCare(undo) {
  const batch = writeBatch(db);
  undo.created.forEach(ref => batch.delete(ref));
  undo.deleted.forEach(({ collection: name, id, data }) => batch.set(doc(db, name, id), data));
  undo.overrides.forEach(({ plantId, value }) =>
    batch.update(doc(db, 'plants', plantId), { nextWateringOverride: value })
  );
  await batch.commit();
}
