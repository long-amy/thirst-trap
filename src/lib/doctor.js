// Plant doctor: simple rules over your own logs that suggest a better watering
// interval. They run on the phone, cost nothing, and always say why. Nothing
// changes until someone taps Apply; Dismiss mutes that plant for 30 days.

import { toDate, calendarDaysBetween } from './dates';

export const MUTE_DAYS = 30;
export const WINDOW_DAYS = 90; // only recent habits count
const MIN_GAPS = 3; // need at least this many gaps between waterings
const MAX_GAPS = 5;

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const list = nums => (nums.length > 1 ? `${nums.slice(0, -1).join(', ')} and ${nums[nums.length - 1]}` : `${nums[0]}`);

/**
 * waterings: [{ date }] newest first (rain included: the plant still got water).
 * checks: [Date] newest first.
 * Returns null or { interval, chip, title, reason }.
 */
export function suggestInterval(plant, waterings = [], checks = []) {
  const current = plant?.waterIntervalDays;
  if (!current || plant.archived) return null;

  const muted = toDate(plant.doctorMutedUntil);
  const now = new Date();
  if (muted && muted > now) return null;

  const recent = waterings.filter(w => calendarDaysBetween(w.date, now) <= WINDOW_DAYS);
  const gaps = [];
  for (let i = 0; i + 1 < recent.length && gaps.length < MAX_GAPS; i++) {
    const g = calendarDaysBetween(recent[i + 1].date, recent[i].date);
    if (g > 0) gaps.push(g); // same-day double logs aren't a gap
  }
  if (gaps.length < MIN_GAPS) return null;

  const typical = Math.round(median(gaps));
  const shown = [...gaps].reverse(); // oldest first reads more naturally

  // Longer: waterings keep running past the interval, and checks in between
  // show someone looked and decided it didn't need water yet.
  if (typical >= current + 2 && typical >= current * 1.2) {
    const oldest = recent[gaps.length].date;
    const checksBetween = checks.filter(c => c > oldest).length;
    if (checksBetween < 2) return null; // could just be someone running late
    return {
      interval: typical,
      chip: `Water every ${typical} days?`,
      title: `Water every ${typical} days instead of ${current}?`,
      reason: `It was checked ${checksBetween} times without needing water, and the last ${gaps.length + 1} waterings were ${list(shown)} days apart.`,
    };
  }

  // Shorter: it keeps getting watered before it's due.
  if (typical <= current - 2 && typical <= current * 0.8) {
    const interval = Math.max(1, typical);
    return {
      interval,
      chip: `Thirstier than set · every ${interval} days?`,
      title: `Water every ${interval} days instead of ${current}?`,
      reason: `The last ${gaps.length + 1} waterings were ${list(shown)} days apart, so it's been getting watered before it's due.`,
    };
  }

  return null;
}
