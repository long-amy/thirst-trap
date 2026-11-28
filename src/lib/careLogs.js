// careLogsCore.js bound to the app's Firestore instance. UI code imports from here.
import { db } from './firebase';
import { createCareLogs } from './careLogsCore.js';

export { LOG_KINDS, resetsSchedule, loggedByFor, noonOf, stampFor } from './careLogsCore.js';

export const { logCare, deleteLog, editLog, undoCare } = createCareLogs(db);
