// DEV-ONLY: renders the wall dashboard with made-up plants so it can be eyeballed
// without Firebase. Open /dev/dashboard-fixture.html on `npm run dev`. Not part of
// the production build (vite only builds index.html) and refuses to run outside dev.
import { createRoot } from 'react-dom/client';
import { DashboardView } from '../src/screens/DashboardScreen';

if (!import.meta.env.DEV) throw new Error('dashboard fixture is dev-only');

const at = (days, h = 9) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(h, 0, 0, 0);
  return d;
};

const mk = (id, name, location, interval, watered, extra = {}) => ({
  id, name, location, waterIntervalDays: interval, lastWateredAt: watered === null ? null : at(watered), ...extra,
});

const plants = [
  mk('1', 'Monstera', 'Living room', 7, -9),
  mk('2', 'Fiddle leaf fig', 'Living room', 7, -7),
  mk('3', 'Snake plant', 'Living room', 14, -14, { fertilizerIntervalDays: 30, lastFertilizedAt: at(-29) }),
  mk('4', 'Pothos', 'Living room', 5, 0, { lastWateredAt: new Date(Date.now() - 2 * 60000) }),
  mk('5', 'Basil', 'Kitchen', 3, -3),
  mk('6', 'Mint', 'Kitchen', 2, -5),
  mk('7', 'Aloe', 'Kitchen', 10, -1),
  mk('8', 'Calathea', 'Bedroom', 6, -6),
  mk('9', 'Peace lily', 'Bedroom', 7, -5, { fertilizerIntervalDays: 14, lastFertilizedAt: at(-13) }),
  mk('10', 'ZZ plant', 'Bedroom', 21, -3),
  mk('11', 'Orchid', 'Bathroom', 7, -2),
  mk('12', 'Ferny', null, 4, -4),
];

const suggestions = {
  6: {
    id: 'shorter:1', kind: 'shorter', proposedDays: 1, chip: 'Water more often',
    title: 'Mint may need water more often',
    reason: 'You have watered it about every 2 days lately but its schedule says 2. It is always overdue by the time you get to it.',
  },
  1: { id: 'overdue:', kind: 'overdue', chip: 'Long overdue', title: 'Monstera is long overdue', reason: 'Nine days since the last drink.' },
};

const user = { displayName: 'Alex Rivera', email: 'alex@example.com' };
const household = { id: 'fixture', name: 'Fixture' };

createRoot(document.getElementById('root')).render(
  <DashboardView
    plants={plants} user={user} household={household}
    suggestions={suggestions} onHideSuggestion={() => {}} onOpenApp={() => {}}
  />,
);
