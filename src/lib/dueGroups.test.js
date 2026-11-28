import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { groupByRoom, groupByDay, todayPlan, upcomingDays, isWateredToday, ELSEWHERE } from './dueGroups.js';

// Saturday 28 Nov 2026, mid-morning
const NOW = new Date(2026, 10, 28, 10, 0, 0);
const day = offset => new Date(2026, 10, 28 + offset, 9, 0, 0);

let n = 0;
function plant(name, { location, interval = 7, watered = -3, checked, ...rest } = {}) {
  return {
    id: `p${++n}`, name, location, waterIntervalDays: interval,
    lastWateredAt: watered === null ? null : day(watered),
    lastCheckedAt: checked ? day(checked) : null,
    ...rest,
  };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

describe('groupByRoom', () => {
  it('sorts rooms A to Z with Elsewhere last, thirstiest first inside', () => {
    const groups = groupByRoom([
      plant('Fern', { location: 'Study', watered: -2 }),
      plant('Cactus'),
      plant('Aloe', { location: 'Kitchen', watered: -1 }),
      plant('Basil', { location: 'Kitchen', watered: -9 }),
    ]);
    expect(groups.map(g => g.key)).toEqual(['room-Kitchen', 'room-Study', `room-${ELSEWHERE}`]);
    expect(groups[0].plants.map(p => p.name)).toEqual(['Basil', 'Aloe']);
    expect(groups[0].title).toBe('📍 Kitchen');
  });

  it('supports stable A to Z rows', () => {
    const [g] = groupByRoom([
      plant('Zed', { location: 'Hall', watered: -9 }),
      plant('Amy', { location: 'Hall', watered: -1 }),
    ], { sort: 'name' });
    expect(g.plants.map(p => p.name)).toEqual(['Amy', 'Zed']);
  });
});

describe('groupByDay', () => {
  it('buckets overdue, today, tomorrow, later and unscheduled in order', () => {
    const groups = groupByDay([
      plant('Later', { watered: 0, interval: 20 }),
      plant('Tomorrow', { watered: -6 }),
      plant('Today', { watered: -7 }),
      plant('Late', { watered: -10 }),
      plant('Never', { watered: null }),
      plant('NoSched', { interval: null }),
      plant('In3', { watered: -4 }),
    ]);
    expect(groups.map(g => g.key)).toEqual(['overdue', 'd0', 'd1', 'd3', 'later', 'none']);
    expect(groups.find(g => g.key === 'overdue').plants.map(p => p.name).sort()).toEqual(['Late', 'Never']);
    expect(groups.find(g => g.key === 'd1').title).toBe('Tomorrow');
    expect(groups.find(g => g.key === 'd3').title).toBe('Tuesday');
  });

  it('walks rooms inside a day', () => {
    const [g] = groupByDay([
      plant('B', { location: 'Study', watered: -7 }),
      plant('A', { location: 'Kitchen', watered: -7 }),
      plant('C', { watered: -7 }),
    ]);
    expect(g.plants.map(p => p.name)).toEqual(['A', 'B', 'C']);
  });
});

describe('isWateredToday', () => {
  it('compares local calendar dates', () => {
    expect(isWateredToday({ lastWateredAt: new Date(2026, 10, 28, 0, 5) })).toBe(true);
    expect(isWateredToday({ lastWateredAt: new Date(2026, 10, 27, 23, 55) })).toBe(false);
    expect(isWateredToday({})).toBe(false);
  });
});

describe('todayPlan', () => {
  it('includes overdue, due today and already-watered plants, grouped by room', () => {
    const plan = todayPlan([
      plant('Late', { location: 'Kitchen', watered: -10 }),
      plant('Due', { location: 'Kitchen', watered: -7 }),
      plant('Done', { location: 'Study', watered: 0 }),
      plant('Fine', { location: 'Study', watered: -2 }),
      plant('Gone', { location: 'Study', watered: -10, archived: true }),
      plant('Never', { watered: null }),
    ]);
    expect(plan.groups.map(g => g.key)).toEqual(['room-Kitchen', 'room-Study', `room-${ELSEWHERE}`]);
    expect(plan.groups[0].plants.map(p => p.name)).toEqual(['Due', 'Late']);
    expect(plan.groups[1].plants.map(p => p.name)).toEqual(['Done']);
    expect(plan.total).toBe(4);
    expect(plan.watered).toBe(1);
  });

  it('is empty when nothing is due', () => {
    expect(todayPlan([plant('Fine', { watered: -1 })])).toEqual({ groups: [], total: 0, watered: 0 });
  });
});

describe('upcomingDays', () => {
  it('lists water and feed jobs from tomorrow, skipping today, overdue and archived', () => {
    const days = upcomingDays([
      plant('Tomorrow', { watered: -6, location: 'Study' }),
      plant('Overdue', { watered: -10 }),
      plant('Fed', { watered: -1, fertilizerIntervalDays: 30, lastFertilizedAt: day(-29) }),
      plant('Gone', { watered: -6, archived: true }),
    ]);
    expect(days[0].title).toBe('Tomorrow');
    expect(days[0].iso).toBe('2026-11-29');
    expect(days[0].items.map(i => `${i.plant.name}:${i.kind}`)).toEqual(['Tomorrow:water', 'Fed:feed']);
    // Overdue plants project from today at their interval: next one lands 7 days out
    const last = days[days.length - 1];
    expect(last.iso).toBe('2026-12-05');
    expect(last.items.map(i => i.plant.name)).toContain('Overdue');
    expect(days.flatMap(d => d.items).some(i => i.plant.name === 'Gone')).toBe(false);
  });

  it('omits empty days', () => {
    expect(upcomingDays([plant('Far', { watered: 0, interval: 30 })])).toEqual([]);
  });
});

describe('custom status accessors', () => {
  it('groups by the supplied status, e.g. the Quencher\'s frozen snapshot', () => {
    const fresh = plant('Fresh', { watered: 0 });
    const groups = groupByDay([fresh], { statusOf: () => ({ state: 'late', daysUntil: -2 }), scoreOf: () => 1 });
    expect(groups.map(g => g.key)).toEqual(['overdue']);
    expect(groups[0].color).toBeTruthy();
  });
});
