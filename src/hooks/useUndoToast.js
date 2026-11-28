import { useState, useRef, useCallback } from 'react';
import { undoCare } from '../lib/logging';

/**
 * State for an <UndoToast>. `show({ message, token? | undo? })` stamps a fresh id
 * (which restarts the toast timer); `undo(toast)` runs the toast's own `undo`
 * or reverses its care-log `token`.
 */
export function useUndoToast() {
  const [toast, setToast] = useState(null);
  const seq = useRef(0);

  const show = useCallback(t => setToast({ ...t, id: ++seq.current }), []);
  const dismiss = useCallback(() => setToast(null), []);
  const undo = useCallback(async t => {
    setToast(null);
    try { await (t.undo ? t.undo() : undoCare(t.token)); } catch (err) { console.error('Undo failed', err); }
  }, []);

  return { toast, show, dismiss, undo };
}
