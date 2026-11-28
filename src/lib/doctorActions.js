// Plant doctor writes, shared by Home's list view and the wall dashboard.
// Apply sets the suggested interval; Dismiss mutes the plant's suggestions for
// both of you for a month.
import { doc, updateDoc, deleteField, Timestamp } from 'firebase/firestore';
import { db } from './firebase';
import { MUTE_DAYS } from './doctor';

export async function applySuggestion(plant, interval) {
  try {
    await updateDoc(doc(db, 'plants', plant.id), { waterIntervalDays: interval, doctorMutedUntil: deleteField() });
  } catch (err) {
    console.error('Apply suggestion failed', err);
  }
}

export async function dismissSuggestion(plant) {
  const until = new Date();
  until.setDate(until.getDate() + MUTE_DAYS);
  try {
    await updateDoc(doc(db, 'plants', plant.id), { doctorMutedUntil: Timestamp.fromDate(until) });
  } catch (err) {
    console.error('Dismiss suggestion failed', err);
  }
}
