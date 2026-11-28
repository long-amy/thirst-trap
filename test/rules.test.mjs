import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { readFileSync } from 'fs';

const HOUSE_A = 'AAA111';
const HOUSE_B = 'BBB222';

let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  PASS  ${name}`); pass++; }
  catch (e) { console.log(`  FAIL  ${name}\n        ${String(e).split('\n')[0]}`); fail++; }
}

// emulators:exec sets FIRESTORE_EMULATOR_HOST; fall back to the default port.
const [emuHost, emuPort] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const env = await initializeTestEnvironment({
  projectId: 'thirst-trap-test',
  firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: emuHost, port: Number(emuPort) },
});

// Seed: amy in household A, stranger in household B, one plant in each.
await env.withSecurityRulesDisabled(async ctx => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'users/amy'), { householdId: HOUSE_A });
  await setDoc(doc(db, 'users/pujan'), { householdId: HOUSE_A });
  await setDoc(doc(db, 'users/stranger'), { householdId: HOUSE_B });
  await setDoc(doc(db, 'households', HOUSE_A), { name: 'Amy', members: ['amy', 'pujan'] });
  await setDoc(doc(db, 'households', HOUSE_B), { name: 'Other', members: ['stranger'] });
  await setDoc(doc(db, 'households', 'FULL10'), { name: 'Full', members: Array.from({ length: 10 }, (_, i) => 'm' + i) });
  await setDoc(doc(db, 'plants/plantA'), { householdId: HOUSE_A, name: 'Alma' });
  await setDoc(doc(db, 'plants/plantB'), { householdId: HOUSE_B, name: 'Bruno' });
  await setDoc(doc(db, 'wateringLogs/logA'), { householdId: HOUSE_A, plantId: 'plantA' });
  await setDoc(doc(db, 'familyEvents/evA'), { householdId: HOUSE_A, plantId: 'plantA', type: 'repot' });
});

const amy = env.authenticatedContext('amy').firestore();
const stranger = env.authenticatedContext('stranger').firestore();
const anon = env.unauthenticatedContext().firestore();

console.log('\n--- own household ---');
await check('amy reads her own plant', () => assertSucceeds(getDoc(doc(amy, 'plants/plantA'))));
await check('amy lists her household plants', () =>
  assertSucceeds(getDocs(query(collection(amy, 'plants'), where('householdId', '==', HOUSE_A)))));
await check('amy writes a watering log in her household', () =>
  assertSucceeds(setDoc(doc(amy, 'wateringLogs/new1'), { householdId: HOUSE_A, plantId: 'plantA' })));
await check('amy lists logs by household+plant (the app query)', () =>
  assertSucceeds(getDocs(query(collection(amy, 'wateringLogs'),
    where('householdId', '==', HOUSE_A), where('plantId', '==', 'plantA')))));
await check('amy lists familyEvents by household+plant', () =>
  assertSucceeds(getDocs(query(collection(amy, 'familyEvents'),
    where('householdId', '==', HOUSE_A), where('plantId', '==', 'plantA')))));
await check('amy reads her own user doc', () => assertSucceeds(getDoc(doc(amy, 'users/amy'))));

console.log('\n--- THE OLD HOLE: cross-household access must be denied ---');
await check('stranger CANNOT read amy\'s plant', () => assertFails(getDoc(doc(stranger, 'plants/plantA'))));
await check('stranger CANNOT list amy\'s plants', () =>
  assertFails(getDocs(query(collection(stranger, 'plants'), where('householdId', '==', HOUSE_A)))));
await check('stranger CANNOT list ALL plants', () =>
  assertFails(getDocs(collection(stranger, 'plants'))));
await check('stranger CANNOT overwrite amy\'s plant', () =>
  assertFails(updateDoc(doc(stranger, 'plants/plantA'), { name: 'pwned' })));
await check('stranger CANNOT delete amy\'s plant', () =>
  assertFails(deleteDoc(doc(stranger, 'plants/plantA'))));
await check('stranger CANNOT read amy\'s watering logs', () =>
  assertFails(getDoc(doc(stranger, 'wateringLogs/logA'))));
await check('stranger CANNOT read amy\'s user doc', () => assertFails(getDoc(doc(stranger, 'users/amy'))));
await check('stranger CANNOT plant a doc INTO amy\'s household', () =>
  assertFails(setDoc(doc(stranger, 'plants/evil'), { householdId: HOUSE_A, name: 'evil' })));
await check('stranger CANNOT move amy\'s plant into their household', () =>
  assertFails(updateDoc(doc(stranger, 'plants/plantA'), { householdId: HOUSE_B })));

console.log('\n--- anonymous ---');
await check('signed-out CANNOT read plants', () => assertFails(getDoc(doc(anon, 'plants/plantA'))));
await check('signed-out CANNOT read households', () => assertFails(getDoc(doc(anon, 'households/' + HOUSE_A))));

console.log('\n--- invite-code join flow still works ---');
const newbie = env.authenticatedContext('newbie').firestore();
await check('a signed-in user can GET a household by its invite code', () =>
  assertSucceeds(getDoc(doc(newbie, 'households/' + HOUSE_B))));
await check('but CANNOT enumerate households', () =>
  assertFails(getDocs(collection(newbie, 'households'))));
await check('newbie can join a household with room (adds self)', () =>
  assertSucceeds(updateDoc(doc(newbie, 'households/' + HOUSE_B), { members: ['stranger', 'newbie'] })));
await check('newbie CANNOT join a FULL (10-member) household', () =>
  assertFails(updateDoc(doc(newbie, 'households/FULL10'),
    { members: [...Array.from({ length: 10 }, (_, i) => 'm' + i), 'newbie'] })));
await check('newbie can create their own household', () =>
  assertSucceeds(setDoc(doc(newbie, 'households/CCC333'), { name: 'New', members: ['newbie'] })));
await check('newbie CANNOT create a household owned by someone else', () =>
  assertFails(setDoc(doc(newbie, 'households/DDD444'), { name: 'X', members: ['amy'] })));

console.log('\n--- household membership can\'t be hijacked ---');
await env.withSecurityRulesDisabled(async ctx => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'households/SOLO01'), { name: 'Solo', members: ['owner'] });
  await setDoc(doc(db, 'households/SOLO02'), { name: 'Solo2', members: ['owner2'] });
});
const intruder = env.authenticatedContext('intruder').firestore();
const pujan = env.authenticatedContext('pujan').firestore();
await check('joiner CANNOT replace the only member of a 1-member household', () =>
  assertFails(updateDoc(doc(intruder, 'households/SOLO01'), { members: ['intruder'] })));
await check('joiner CANNOT change other fields while joining', () =>
  assertFails(updateDoc(doc(intruder, 'households/SOLO01'), { members: ['owner', 'intruder'], name: 'Mine' })));
await check('joiner can join a 1-member household normally (append self)', () =>
  assertSucceeds(updateDoc(doc(intruder, 'households/SOLO02'), { members: ['owner2', 'intruder'] })));
await check('member CANNOT remove the other member', () =>
  assertFails(updateDoc(doc(amy, 'households/' + HOUSE_A), { members: ['amy'] })));
await check('member can still rename the household', () =>
  assertSucceeds(updateDoc(doc(amy, 'households/' + HOUSE_A), { name: 'Amy & Pujan' })));
await check('member can remove themselves (leave)', () =>
  assertSucceeds(updateDoc(doc(pujan, 'households/' + HOUSE_A), { members: ['amy'] })));

console.log('\n--- user doc: householdId must be a household that lists you ---');
const sneak = env.authenticatedContext('sneak').firestore();
await check('sneak CANNOT point their user doc at a household they are not in', () =>
  assertFails(setDoc(doc(sneak, 'users/sneak'), { householdId: HOUSE_A, displayName: 'X' })));
await check('so sneak still CANNOT read that household\'s plants', () =>
  assertFails(getDoc(doc(sneak, 'plants/plantA'))));
await check('amy CANNOT switch her user doc to a household she is not in', () =>
  assertFails(updateDoc(doc(amy, 'users/amy'), { householdId: 'FULL10' })));
await check('amy can update her notification settings', () =>
  assertSucceeds(updateDoc(doc(amy, 'users/amy'), { 'notifications.enabled': true, 'notifications.time': 'morning' })));
await check('amy CANNOT add arbitrary keys to her user doc', () =>
  assertFails(updateDoc(doc(amy, 'users/amy'), { isAdmin: true })));
await check('newbie can set householdId to a household they joined', () =>
  assertSucceeds(setDoc(doc(newbie, 'users/newbie'), { householdId: HOUSE_B, displayName: 'N', email: 'n@x', photoURL: null })));
await check('pujan (who left household A) can no longer read its plants', () =>
  assertFails(getDoc(doc(pujan, 'plants/plantA'))));

console.log('\n--- household cap is 10 ---');
const ten = env.authenticatedContext('ten').firestore();
await env.withSecurityRulesDisabled(async ctx => {
  await setDoc(doc(ctx.firestore(), 'households', 'NINE9'), { name: 'Nine', members: Array.from({ length: 9 }, (_, i) => 'n' + i) });
});
await check('a 10th person can join a 9-member household', () =>
  assertSucceeds(updateDoc(doc(ten, 'households/NINE9'), { members: [...Array.from({ length: 9 }, (_, i) => 'n' + i), 'ten'] })));

console.log('\n--- care log edits ---');
const { Timestamp } = await import('firebase/firestore');
await env.withSecurityRulesDisabled(async ctx => {
  await setDoc(doc(ctx.firestore(), 'wateringLogs/logEdit'),
    { householdId: HOUSE_A, plantId: 'plantA', wateredAt: Timestamp.now(), loggedBy: { userId: 'amy' } });
});
await check('amy can change the date of her household\'s log', () =>
  assertSucceeds(updateDoc(doc(amy, 'wateringLogs/logEdit'), { wateredAt: Timestamp.fromDate(new Date(2026, 0, 1, 12)) })));
await check('amy can turn a watering into rain', () =>
  assertSucceeds(updateDoc(doc(amy, 'wateringLogs/logEdit'), { source: 'rain' })));
await check('amy CANNOT re-point a log at another plant', () =>
  assertFails(updateDoc(doc(amy, 'wateringLogs/logEdit'), { plantId: 'plantB' })));
await check('amy CANNOT rewrite who logged it', () =>
  assertFails(updateDoc(doc(amy, 'wateringLogs/logEdit'), { loggedBy: { userId: 'pujan' } })));
await check('amy CANNOT set the date to a non-timestamp', () =>
  assertFails(updateDoc(doc(amy, 'wateringLogs/logEdit'), { wateredAt: 'yesterday' })));
await check('stranger CANNOT edit amy\'s log', () =>
  assertFails(updateDoc(doc(stranger, 'wateringLogs/logEdit'), { wateredAt: Timestamp.now() })));

console.log(`\n${pass} passed, ${fail} failed\n`);
await env.cleanup();
process.exit(fail ? 1 : 0);
