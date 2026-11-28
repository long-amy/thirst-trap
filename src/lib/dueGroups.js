// Pure grouping of plants by what's due, shared by the Thirst Quencher and the
// wall-tablet dashboard. Status comes from each plant's last-care fields
// (lastWateredAt / lastCheckedAt), so "now" is the real clock (tests pin it with
// fake timers). The Quencher passes its own `statusOf` / `scoreOf` so its
// sections stay put while you water through them.

import { addDays, format, isSameDay } from 'date-fns';
import {
  wateringStatus, thirstScore, startOfLocalDay, todayISO, toDate, CARE_COLORS,
  projectDueDates, projectFertilizerDates,
} from './dates.js';

export const ELSEWHERE = '📦 Elsewhere';
// Anything further out than this collapses into one "Later" group so the list
// doesn't turn into a wall of single-plant date headers.
export const HORIZON_DAYS = 7;

const defaultStatusOf = plant => wateringStatus(plant, plant.lastWateredAt, plant.lastCheckedAt, { rained: !!plant.lastWateredRain });
const defaultScoreOf = plant => thirstScore(plant, plant.lastWateredAt, plant.lastCheckedAt);

/** Thirstiest first (overdue, then due soonest). Does not mutate. */
export function sortByThirst(plants, scoreOf = defaultScoreOf) {
  return [...plants].sort((a, b) => scoreOf(b) - scoreOf(a));
}

const byRoomThenName = (a, b) =>
  (a.location || '￿').localeCompare(b.location || '￿') || a.name.localeCompare(b.name);

/**
 * One group per room (rooms A→Z, "Elsewhere" last). Within a room plants run
 * thirstiest-first, or A→Z with `sort: 'name'` (stable rows for a live screen).
 * @returns [{ key, room, title, subtitle, plants, urgent }]
 */
export function groupByRoom(plants, { sort = 'thirst', scoreOf } = {}) {
  const ordered = sort === 'name'
    ? [...plants].sort((a, b) => a.name.localeCompare(b.name))
    : sortByThirst(plants, scoreOf);
  const map = new Map();
  for (const plant of ordered) {
    const key = plant.location || ELSEWHERE;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(plant);
  }
  return [...map.keys()]
    .sort((a, b) => (a === ELSEWHERE ? 1 : b === ELSEWHERE ? -1 : a.localeCompare(b)))
    .map(key => ({
      key: `room-${key}`,
      room: key,
      title: key === ELSEWHERE ? ELSEWHERE : `📍 ${key}`,
      subtitle: null,
      plants: map.get(key),
      urgent: false,
    }));
}

/**
 * Overdue first, then one group per calendar day out to the horizon (day 0 =
 * today), then Later, then plants with no schedule. Empty groups are dropped.
 * @returns [{ key, title, subtitle, urgent, color?, plants }]
 */
export function groupByDay(plants, { horizonDays = HORIZON_DAYS, statusOf = defaultStatusOf, scoreOf } = {}) {
  const buckets = new Map();
  const push = (key, plant) => {
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(plant);
  };

  for (const plant of sortByThirst(plants, scoreOf)) {
    const { state, daysUntil } = statusOf(plant);
    if (state === 'unset') push('none', plant);
    else if (state === 'never' || state === 'late') push('overdue', plant);
    else if (daysUntil > horizonDays) push('later', plant);
    else push(`d${daysUntil}`, plant);
  }

  const today = startOfLocalDay(new Date());
  const dayTitle = n => (n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : format(addDays(today, n), 'EEEE'));

  const order = [
    { key: 'overdue', title: '⚠️ Overdue', subtitle: 'Should already have been watered', urgent: true, color: CARE_COLORS.late },
    ...Array.from({ length: horizonDays + 1 }, (_, n) => ({
      key: `d${n}`,
      title: dayTitle(n),
      subtitle: format(addDays(today, n), 'MMM d'),
      urgent: n === 0,
      color: n === 0 ? CARE_COLORS.water : null,
    })),
    { key: 'later', title: 'Later', subtitle: `More than ${horizonDays} days out`, urgent: false },
    { key: 'none', title: 'No schedule', subtitle: 'No watering interval set', urgent: false },
  ];

  return order
    .filter(g => buckets.has(g.key))
    // Within a day, walk room by room so you're not criss-crossing the house
    .map(g => ({ ...g, plants: [...buckets.get(g.key)].sort(byRoomThenName) }));
}

/** True when the plant's last watering (or rain) was on today's local date. */
export function isWateredToday(plant) {
  const at = toDate(plant.lastWateredAt);
  return !!at && isSameDay(at, new Date());
}

/**
 * The dashboard's TODAY list: active plants that are overdue or due today, plus
 * those already watered today (so the list doesn't empty as you work through it).
 * `total` is that whole set and `watered` the part watered today, which is
 * "Watered today X of Y".
 * @returns { groups, total, watered }  groups: groupByRoom output, A→Z rows
 */
export function todayPlan(plants) {
  const rows = plants.filter(plant => {
    if (plant.archived) return false;
    const { state } = defaultStatusOf(plant);
    return state === 'late' || state === 'never' || state === 'due' || isWateredToday(plant);
  });
  return {
    groups: groupByRoom(rows, { sort: 'name' }),
    total: rows.length,
    watered: rows.filter(isWateredToday).length,
  };
}

/**
 * Water and feed jobs for the `days` days after today, grouped by day (days with
 * nothing are omitted). Overdue items sit on today, so they're not repeated here.
 * @returns [{ iso, date, title, items: [{ plant, kind: 'water' | 'feed' }] }]
 */
export function upcomingDays(plants, { days = HORIZON_DAYS } = {}) {
  const today = startOfLocalDay(new Date());
  const first = addDays(today, 1);
  const last = addDays(today, days);
  const byDay = new Map();
  const add = (date, plant, kind) => {
    const iso = todayISO(date);
    if (!byDay.has(iso)) byDay.set(iso, { iso, date, items: [] });
    byDay.get(iso).items.push({ plant, kind });
  };
  for (const plant of plants) {
    if (plant.archived) continue;
    for (const d of projectDueDates(plant, plant.lastWateredAt, plant.lastCheckedAt, first, last)) add(d, plant, 'water');
    for (const d of projectFertilizerDates(plant, plant.lastFertilizedAt, first, last)) add(d, plant, 'feed');
  }
  return [...byDay.values()]
    .sort((a, b) => a.date - b.date)
    .map(day => ({
      ...day,
      title: day.date.getTime() === first.getTime() ? 'Tomorrow' : format(day.date, 'EEEE'),
      items: day.items.sort((a, b) => byRoomThenName(a.plant, b.plant) || (a.kind === 'water' ? -1 : 1)),
    }));
}
