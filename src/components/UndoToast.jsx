import { useEffect, useRef, useState } from 'react';
import { undoCare } from '../lib/careLogs';

/**
 * "Watered Mint · UNDO" bar. Pass `toast` = { text, undo } to show one; it
 * hides itself after a few seconds. `style` overrides the placement (the wall
 * dashboard docks it to a corner). `undo` is a record from lib/careLogs;
 * `onUndone` runs once it has been taken back.
 */
export default function UndoToast({ toast, onDone, onUndone, bottom = 84, style }) {
  const [undoing, setUndoing] = useState(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => onDoneRef.current(), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!toast) return null;

  async function undo() {
    if (undoing) return;
    setUndoing(true);
    try {
      await undoCare(toast.undo);
      onUndone?.();
    } catch (err) {
      console.error('Undo failed', err);
    }
    setUndoing(false);
    onDoneRef.current();
  }

  return (
    <div
      role="status"
      style={{
        position: 'fixed', left: '12px', right: '12px', bottom: `${bottom}px`, zIndex: 300,
        background: '#e8f2e0', color: '#0f1f0f', borderRadius: '12px',
        padding: '0 8px 0 16px', minHeight: '52px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
        boxShadow: '0 8px 24px rgba(0,0,0,.4)', fontFamily: 'system-ui, -apple-system, sans-serif',
        ...style,
      }}
    >
      <span style={{ fontSize: '14px', fontWeight: '600', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {toast.text}
      </span>
      {toast.undo && (
        <button
          onClick={undo}
          disabled={undoing}
          style={{
            height: '44px', padding: '0 14px', border: 'none', background: 'transparent',
            color: '#2e7d32', fontWeight: '700', fontSize: '14px', cursor: 'pointer', flexShrink: 0,
          }}
        >
          {undoing ? '…' : 'UNDO'}
        </button>
      )}
    </div>
  );
}
