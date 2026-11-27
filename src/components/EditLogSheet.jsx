import { useState } from 'react';
import { format } from 'date-fns';
import { ENTRY_META, toDate } from '../lib/dates';
import { LOG_KINDS, editLog, deleteLog } from '../lib/careLogs';
import { useBackGuard } from '../hooks/useBackGuard';

const KIND_ORDER = ['water', 'rain', 'check', 'fertilizer'];

/**
 * Edit one care log: change what happened or which day, or delete it.
 * `log` is { kind, id, data }. Deleting hands an undo record to `onDeleted`
 * so the caller can offer Undo. The next-due date needs no fixing up: it's
 * always worked out from whatever logs remain.
 */
export default function EditLogSheet({ log, onClose, onDeleted }) {
  const original = toDate(log.data[LOG_KINDS[log.kind].dateField]) || new Date();
  const [kind, setKind] = useState(log.kind);
  const [day, setDay] = useState(format(original, 'yyyy-MM-dd'));
  const [saving, setSaving] = useState(null); // 'save' | 'delete'
  const [error, setError] = useState('');

  useBackGuard(true, onClose);

  const by = log.data.loggedBy?.displayName || 'Someone';
  const unchanged = kind === log.kind && day === format(original, 'yyyy-MM-dd');

  async function save() {
    if (saving || !day) return;
    if (unchanged) return onClose();
    setSaving('save');
    setError('');
    try {
      const [y, m, d] = day.split('-').map(Number);
      await editLog(log, { kind, date: new Date(y, m - 1, d) });
      onClose();
    } catch (err) {
      console.error('Edit log failed', err);
      setError('Could not save. Try again.');
      setSaving(null);
    }
  }

  async function remove() {
    if (saving) return;
    setSaving('delete');
    setError('');
    try {
      const undo = await deleteLog(log);
      onDeleted?.(undo, ENTRY_META[log.kind]);
      onClose();
    } catch (err) {
      console.error('Delete log failed', err);
      setError('Could not delete. Try again.');
      setSaving(null);
    }
  }

  return (
    <div
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 250, display: 'flex', alignItems: 'flex-end' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Edit log"
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%', boxSizing: 'border-box', background: '#1a2e1a', borderTop: '1px solid #2d4a2d',
          borderRadius: '20px 20px 0 0', padding: '10px 16px 24px',
          display: 'flex', flexDirection: 'column', gap: '16px',
          fontFamily: 'system-ui, -apple-system, sans-serif', color: '#e8f2e0',
        }}
      >
        <div style={{ width: '40px', height: '4px', borderRadius: '2px', background: '#3a5a3a', alignSelf: 'center' }} />
        <div>
          <h3 style={{ margin: 0, fontSize: '18px', fontWeight: '700' }}>Edit log</h3>
          <div style={{ fontSize: '12px', color: '#a8c5a0', marginTop: '2px' }}>
            Logged by {by} · {format(original, "EEE MMM d, h:mm a")}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '12px', color: '#a8c5a0', fontWeight: '600' }}>What happened</span>
          <div role="group" aria-label="Kind" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '6px' }}>
            {KIND_ORDER.map(k => {
              const meta = ENTRY_META[k];
              const on = kind === k;
              return (
                <button
                  key={k}
                  aria-pressed={on}
                  onClick={() => setKind(k)}
                  style={{
                    height: '44px', borderRadius: '10px', fontSize: '13px', cursor: 'pointer',
                    border: `1px solid ${on ? meta.color : '#2d4a2d'}`,
                    background: on ? `${meta.color}26` : 'transparent',
                    color: on ? meta.color : '#a8c5a0', fontWeight: on ? '700' : '400',
                  }}
                >
                  {meta.past}
                </button>
              );
            })}
          </div>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '12px', color: '#a8c5a0', fontWeight: '600' }}>Date</span>
          <input
            type="date"
            value={day}
            max={format(new Date(), 'yyyy-MM-dd')}
            onChange={e => setDay(e.target.value)}
            style={{
              height: '44px', borderRadius: '10px', border: '1px solid #2d4a2d', background: '#0f1f0f',
              color: '#e8f2e0', padding: '0 12px', fontSize: '16px', colorScheme: 'dark', boxSizing: 'border-box',
            }}
          />
        </label>

        {error && <div style={{ color: '#ff6b6b', fontSize: '14px' }}>{error}</div>}

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            onClick={remove}
            disabled={!!saving}
            style={{
              height: '48px', padding: '0 16px', borderRadius: '12px', border: '1px solid #7a3a2a',
              background: 'transparent', color: '#f08a6a', fontWeight: '600', fontSize: '15px', cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: '8px',
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
            </svg>
            {saving === 'delete' ? 'Deleting…' : 'Delete'}
          </button>
          <button
            onClick={save}
            disabled={!!saving || !day}
            style={{
              flex: 1, height: '48px', borderRadius: '12px', border: 'none', background: '#4caf50',
              color: '#0f1f0f', fontWeight: '700', fontSize: '15px', cursor: 'pointer',
            }}
          >
            {saving === 'save' ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
