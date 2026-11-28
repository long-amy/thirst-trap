// Runs src/lib/careLogsCore.js against the Firestore emulator *with the real
// security rules*, as a signed-in household member. Run via `npm run test:care`.
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, getDocs, collection, updateDoc, Timestamp } from 'firebase/firestore';
import { readFileSync } from 'fs';
import { createCareLogs } from '../src/lib/careLogsCore.js';

const H = 'HOUSE1';
let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  PASS  ${name}`); pass++; }
  catch (e) { console.log(`  FAIL  ${name}\n        ${String(e).split('\n')[0]}`); fail++; }
}
function eq(a, b, msg) { if (a !== b) throw new Error(`${msg}: expected ${b}, got ${a}`); }
const ms = ts => (ts ? ts.toMillis() : null);
const day = (y, m, d) => new Date(y, m - 1, d);
const noon = (y, m, d) => new Date(y, m - 1, d, 12).getTime();

const [emuHost, emuPort] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const env = await initializeTestEnvironment({
  projectId: 'thirst-trap-test',
  firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: emuHost, port: Number(emuPort) },
});
await env.clearFirestore();
const override = Timestamp.fromDate(day(2030, 1, 1));
await env.withSecurityRulesDisabled(async ctx => {
  const a = ctx.firestore();
  await setDoc(doc(a, 'users/amy'), { householdId: H });
  await setDoc(doc(a, 'households', H), { members: ['amy', 'partner'] });
  await setDoc(doc(a, 'users/partner'), { householdId: H });
  await setDoc(doc(a, 'plants/p1'), { householdId: H, name: 'Mint', waterIntervalDays: 7, lastWateredAt: null, nextWateringOverride: override });
  await setDoc(doc(a, 'plants/p2'), { householdId: H, name: 'Basil', waterIntervalDays: 3, lastWateredAt: null });
});

const db = env.authenticatedContext('amy').firestore();
const partnerDb = env.authenticatedContext('partner').firestore();
const care = createCareLogs(db);
const partnerCare = createCareLogs(partnerDb);
const user = { uid: 'amy', displayName: 'Amy L' };
const ctx = { user, householdId: H };

// Assertions read through an admin context (rules correctly deny listing a whole
// collection or reading a doc that no longer exists).
const admin = async fn => { let out; await env.withSecurityRulesDisabled(async c => { out = await fn(c.firestore()); }); return out; };
const plant = id => admin(async a => ({ id, ...(await getDoc(doc(a, 'plants', id))).data() }));
const logsOf = coll => admin(async a => (await getDocs(collection(a, coll))).docs
  .map(d => ({ id: d.id, data: d.data() })).filter(l => l.data.householdId === H));
const raw = (coll, id) => admin(async a => getDoc(doc(a, coll, id)));
const log = async (items, c = ctx, impl = care) => { const u = await impl.logCare(items, c); await u.committed; return u; };

console.log('\n--- logCare / undoCare ---');
let undo;
await check('water two plants in one batch sets lastWateredAt and clears the override', async () => {
  undo = await log([{ plant: await plant('p1'), kind: 'water' }, { plant: await plant('p2'), kind: 'water' }]);
  eq((await logsOf('wateringLogs')).length, 2, 'log count');
  const p1 = await plant('p1');
  if (!p1.lastWateredAt) throw new Error('lastWateredAt not set');
  eq(p1.lastWateredRain, false, 'rain flag');
  eq(p1.nextWateringOverride, undefined, 'override cleared');
});
await check('undo deletes the logs, nulls lastWateredAt, restores the override', async () => {
  await care.undoCare(undo);
  eq((await logsOf('wateringLogs')).length, 0, 'log count');
  const p1 = await plant('p1');
  eq(p1.lastWateredAt, null, 'lastWateredAt');
  eq(ms(p1.nextWateringOverride), ms(override), 'override restored');
});
await check('rain counts as the latest watering and is flagged', async () => {
  await log([{ plant: await plant('p2'), kind: 'rain' }]);
  const p2 = await plant('p2');
  if (!p2.lastWateredAt) throw new Error('lastWateredAt not set');
  eq(p2.lastWateredRain, true, 'rain flag');
});
await check('back-dating an OLDER watering keeps lastWateredAt and a newer override', async () => {
  await log([{ plant: await plant('p1'), kind: 'water', when: day(2026, 11, 20) }]);
  eq(ms((await plant('p1')).lastWateredAt), noon(2026, 11, 20), 'first');
  await admin(a => updateDoc(doc(a, 'plants/p1'), { nextWateringOverride: override }));
  await log([{ plant: await plant('p1'), kind: 'water', when: day(2026, 11, 10) }]);
  const p1 = await plant('p1');
  eq(ms(p1.lastWateredAt), noon(2026, 11, 20), 'still the 20th');
  eq(ms(p1.nextWateringOverride), ms(override), 'override kept');
});
await check('logging "today" with a date stamps now, not a future noon', async () => {
  const u = await log([{ plant: await plant('p2'), kind: 'fertilizer', when: new Date() }]);
  const l = (await raw('fertilizerLogs', u.created[0].id)).data();
  if (ms(l.fertilizedAt) > Date.now() + 1000) throw new Error('stamped in the future');
  if (!(await plant('p2')).lastFertilizedAt) throw new Error('lastFertilizedAt not set');
});

console.log('\n--- deleteLog / editLog ---');
let delUndo;
await check('deleting the newest watering falls back to the previous one', async () => {
  const newest = (await logsOf('wateringLogs')).find(l => ms(l.data.wateredAt) === noon(2026, 11, 20));
  delUndo = await care.deleteLog({ kind: 'water', ...newest });
  eq(ms((await plant('p1')).lastWateredAt), noon(2026, 11, 10), 'fell back to the 10th');
});
await check('undoing the delete restores the doc and lastWateredAt', async () => {
  await care.undoCare(delUndo);
  eq((await raw('wateringLogs', delUndo.deleted[0].id)).exists(), true, 'doc back');
  eq(ms((await plant('p1')).lastWateredAt), noon(2026, 11, 20), 'back to the 20th');
});
await check('re-dating a watering recomputes lastWateredAt', async () => {
  const l = (await logsOf('wateringLogs')).find(x => ms(x.data.wateredAt) === noon(2026, 11, 20));
  await care.editLog({ kind: 'water', ...l }, { kind: 'water', date: day(2026, 11, 22) });
  eq(ms((await raw('wateringLogs', l.id)).data().wateredAt), noon(2026, 11, 22), 'log date');
  eq(ms((await plant('p1')).lastWateredAt), noon(2026, 11, 22), 'plant field');
});
await check('turning the newest watering into rain flips the rain flag', async () => {
  const l = (await logsOf('wateringLogs')).find(x => ms(x.data.wateredAt) === noon(2026, 11, 22));
  await care.editLog({ kind: 'water', ...l }, { kind: 'rain', date: day(2026, 11, 22) });
  eq((await plant('p1')).lastWateredRain, true, 'rain flag');
});
await check('changing a watering to a check moves it and fixes both fields', async () => {
  const l = (await logsOf('wateringLogs')).find(x => ms(x.data.wateredAt) === noon(2026, 11, 22));
  const newId = await care.editLog({ kind: 'rain', ...l }, { kind: 'check', date: day(2026, 11, 22) });
  eq((await raw('wateringLogs', l.id)).exists(), false, 'old doc gone');
  const moved = (await raw('checkLogs', newId)).data();
  eq(ms(moved.checkedAt), noon(2026, 11, 22), 'kept its date');
  eq(moved.loggedBy.userId, 'amy', 'kept original author');
  const p1 = await plant('p1');
  eq(ms(p1.lastWateredAt), noon(2026, 11, 10), 'water falls back');
  eq(ms(p1.lastCheckedAt), noon(2026, 11, 22), 'check moves forward');
});
await check('editing a check into a watering that becomes newest clears the override', async () => {
  await admin(a => updateDoc(doc(a, 'plants/p1'), { nextWateringOverride: override }));
  const l = (await logsOf('checkLogs')).find(x => ms(x.data.checkedAt) === noon(2026, 11, 22));
  await care.editLog({ kind: 'check', ...l }, { kind: 'water', date: day(2026, 11, 22) });
  eq((await plant('p1')).nextWateringOverride, undefined, 'override cleared');
});

console.log('\n--- two people ---');
await check('undo keeps the partner\'s later watering as lastWateredAt', async () => {
  const mine = await log([{ plant: await plant('p2'), kind: 'water' }]);
  await new Promise(r => setTimeout(r, 5));
  await log([{ plant: await plant('p2'), kind: 'water' }], { user: { uid: 'partner', displayName: 'P' }, householdId: H }, partnerCare);
  const theirs = ms((await plant('p2')).lastWateredAt);
  await care.undoCare(mine);
  eq(ms((await plant('p2')).lastWateredAt), theirs, 'partner watering kept');
});
await check('undo does not restore an override over one set since', async () => {
  await admin(a => updateDoc(doc(a, 'plants/p1'), { nextWateringOverride: override }));
  const u = await log([{ plant: await plant('p1'), kind: 'water' }]);
  const theirs = Timestamp.fromDate(day(2031, 5, 5));
  await admin(a => updateDoc(doc(a, 'plants/p1'), { nextWateringOverride: theirs }));
  await care.undoCare(u);
  eq(ms((await plant('p1')).nextWateringOverride), ms(theirs), 'newer override kept');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
await env.cleanup();
process.exit(fail ? 1 : 0);
