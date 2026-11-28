import { useEffect, useState } from 'react';
import { collection, query, where, getDocs, Timestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { WINDOW_DAYS } from '../lib/doctor';
import { toDate, isRainLog } from '../lib/dates';

const TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // householdId -> { at, data } (module scope, shared by Home and the dashboard)
const inflight = new Map(); // householdId -> Promise

/**
 * One-off household-wide read of the last 90 days of waterings (rain included)
 * and checks, which is all the plant doctor looks at. Cached for ten minutes,
 * so it's not a live listener on the whole history.
 * @returns { waterHistory: plantId -> [{ date, rain }] newest first, checkHistory: plantId -> [Date] newest first }
 */
function fetchHistory(householdId) {
  const hit = cache.get(householdId);
  if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.data);
  if (inflight.has(householdId)) return inflight.get(householdId);

  const since = Timestamp.fromMillis(Date.now() - WINDOW_DAYS * 86400000);
  const read = (name, field) => getDocs(query(
    collection(db, name),
    where('householdId', '==', householdId),
    where(field, '>=', since),
  )).then(snap => snap.docs.map(d => d.data()));

  const promise = Promise.all([read('wateringLogs', 'wateredAt'), read('checkLogs', 'checkedAt')])
    .then(([waters, checks]) => {
      const waterHistory = {};
      const checkHistory = {};
      for (const log of waters) {
        const date = toDate(log.wateredAt);
        if (date) (waterHistory[log.plantId] ||= []).push({ date, rain: isRainLog(log) });
      }
      for (const log of checks) {
        const date = toDate(log.checkedAt);
        if (date) (checkHistory[log.plantId] ||= []).push(date);
      }
      Object.values(waterHistory).forEach(list => list.sort((a, b) => b.date - a.date));
      Object.values(checkHistory).forEach(list => list.sort((a, b) => b - a));
      const data = { waterHistory, checkHistory };
      cache.set(householdId, { at: Date.now(), data });
      return data;
    })
    .finally(() => inflight.delete(householdId));
  inflight.set(householdId, promise);
  return promise;
}

const EMPTY = { waterHistory: {}, checkHistory: {} };

/** Recent log history for the plant doctor. Fetches only while `enabled`. */
export function useDoctorHistory(householdId, enabled = true) {
  const [state, setState] = useState({ householdId: null, data: EMPTY });

  useEffect(() => {
    if (!enabled || !householdId) return undefined;
    let live = true;
    fetchHistory(householdId).then(
      data => { if (live) setState({ householdId, data }); },
      err => console.warn('Plant doctor unavailable', err),
    );
    return () => { live = false; };
  }, [householdId, enabled]);

  return state.householdId === householdId ? state.data : EMPTY;
}
