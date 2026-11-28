import { useState } from 'react';
import { format } from 'date-fns';
import { ENTRY_META } from '../lib/dates';
import { useBackGuard } from '../hooks/useBackGuard';

const KINDS = ['water', 'rain', 'check', 'fertilizer'];

/**
 * What holding a row's water drop opens: log something other than "watered
 * just now", i.e. a check, a feed, rain, or any of those on a past day.
 * Calls onLog(kind, when) with `when` null for today.
 */
export default function QuickLogSheet({ plant, onLog, onClose }) {
  const today = format(new Date(), 'yyyy-MM-dd');
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState(false);

  useBackGuard(true, onClose);

  async function log(kind) {
    if (busy || !day) return;
    setBusy(true);
    const [y, m, d] = day.split('-').map(Number);
    await onLog(kind, day === today ? null : new Date(y, m - 1, d));
    onClose();
  }

  return (
    <div
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 250, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={`Log care for ${plant.name}`}
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%', maxWidth: '520px', boxSizing: 'border-box', background: '#1a2e1a', borderTop: '1px solid #2d4a2d',
          borderRadius: '20px 20px 0 0', padding: '10px 16px 24px',
          display: 'flex', flexDirection: 'column', gap: '14px',
          fontFamily: 'system-ui, -apple-system, sans-serif', color: '#e8f2e0',
        }}
      >
        <div style={{ width: '40px', height: '4px', borderRadius: '2px', background: '#3a5a3a', alignSelf: 'center' }} />
        <h3 style={{ margin: 0, fontSize: '18px', fontWeight: '700' }}>{plant.name}</h3>

        <label style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span style={{ fontSize: '13px', color: '#a8c5a0', fontWeight: '600' }}>When</span>
          <input
            type="date"
            value={day}
            max={today}
            onChange={e => setDay(e.target.value)}
            style={{
              flex: 1, height: '44px', borderRadius: '10px', border: '1px solid #2d4a2d', background: '#0f1f0f',
              color: '#e8f2e0', padding: '0 12px', fontSize: '16px', colorScheme: 'dark', boxSizing: 'border-box',
            }}
          />
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          {KINDS.map(kind => {
            const meta = ENTRY_META[kind];
            return (
              <button
                key={kind}
                onClick={() => log(kind)}
                disabled={busy}
                style={{
                  height: '52px', borderRadius: '12px', border: `1px solid ${meta.color}`,
                  background: `${meta.color}1f`, color: meta.color, fontWeight: '700', fontSize: '15px',
                  cursor: 'pointer', opacity: busy ? 0.6 : 1,
                }}
              >
                {meta.icon} {meta.past}
              </button>
            );
          })}
        </div>
        <button
          onClick={onClose}
          style={{ height: '44px', borderRadius: '12px', border: '1px solid #2d4a2d', background: 'transparent', color: '#a8c5a0', fontSize: '15px', cursor: 'pointer' }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
