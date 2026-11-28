import { useState } from 'react';
import { CARE_COLORS, todayISO } from '../lib/dates';
import { useLongPress } from '../hooks/useLongPress';
import { useBackGuard } from '../hooks/useBackGuard';

/**
 * Round 💧 button: tap waters, long-press (or right-click) opens the care menu.
 * `size` is the diameter in px; `done` shows a tick (tap does nothing, hold still
 * opens the menu) for plants already watered.
 */
export function WaterButton({ plant, onWater, onMenu, size = 44, done = false }) {
  const { handlers, consumeClick } = useLongPress(onMenu, { ms: 450, contextMenu: true });
  return (
    <button
      type="button"
      aria-label={done ? `${plant.name} watered` : `Water ${plant.name}`}
      aria-haspopup="menu"
      title="Tap to water, hold for more"
      {...handlers}
      // Keep the row from starting its own long-press or opening the plant
      onPointerDown={e => { e.stopPropagation(); handlers.onPointerDown(e); }}
      onClick={e => {
        e.stopPropagation();
        if (!consumeClick() && !done) onWater();
      }}
      onKeyDown={e => e.stopPropagation()}
      style={{
        width: `${size}px`, height: `${size}px`, flexShrink: 0, borderRadius: '50%', padding: 0,
        background: done ? `${CARE_COLORS.ok}33` : `${CARE_COLORS.water}22`,
        border: `1.5px solid ${done ? CARE_COLORS.ok : CARE_COLORS.water}`,
        color: CARE_COLORS.ok, fontWeight: '700',
        fontSize: `${Math.round(size * 0.45)}px`, lineHeight: 1, cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        userSelect: 'none', WebkitTouchCallout: 'none', touchAction: 'manipulation',
      }}
    >
      {done ? '✓' : '💧'}
    </button>
  );
}

/** Bottom sheet: Check / Feed / water on a past date. `bottom` lifts it clear of a nav bar. */
export function CareMenu({ plant, onClose, onPick, bottom = 76 }) {
  const [pastDate, setPastDate] = useState(null); // null = menu, string = date picker
  const [openedAt] = useState(() => Date.now());
  useBackGuard(true, onClose);

  // The press that opened the menu is often still being released over the backdrop
  const dismiss = () => { if (Date.now() - openedAt > 400) onClose(); };

  const items = [
    { kind: 'check', label: '✓  Check', color: CARE_COLORS.check },
    { kind: 'feed', label: '🌿  Feed', color: CARE_COLORS.fertilizer },
  ];

  return (
    <div
      onClick={dismiss}
      style={{ position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(0,0,0,0.55)' }}
    >
      <div
        role="menu"
        aria-label={`Log care for ${plant.name}`}
        onClick={e => e.stopPropagation()}
        style={{
          position: 'fixed', left: '16px', right: '16px', bottom: `${bottom}px`, maxWidth: '448px', margin: '0 auto',
          background: '#1a2e1a', border: '1px solid #2d4a2d', borderRadius: '16px', padding: '14px',
          boxSizing: 'border-box', fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div style={{ color: '#a8c5a0', fontSize: '13px', margin: '0 4px 10px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {plant.name}
        </div>

        {pastDate === null ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {items.map(it => (
              <button key={it.kind} type="button" role="menuitem" onClick={() => onPick(it.kind, null)} style={{ ...menuBtn, color: it.color }}>
                {it.label}
              </button>
            ))}
            <button type="button" role="menuitem" onClick={() => setPastDate(todayISO())} style={{ ...menuBtn, color: CARE_COLORS.water }}>
              💧  Water on a past date…
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <input
              type="date"
              aria-label="Date watered"
              value={pastDate}
              max={todayISO()}
              onChange={e => setPastDate(e.target.value)}
              style={{
                minHeight: '44px', background: '#0f1f0f', border: '1px solid #2d4a2d', borderRadius: '10px',
                padding: '0 12px', color: '#fff', fontSize: '16px', boxSizing: 'border-box', outline: 'none',
              }}
            />
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                disabled={!pastDate || pastDate > todayISO()}
                onClick={() => {
                  const [y, m, d] = pastDate.split('-').map(Number);
                  onPick('water', new Date(y, m - 1, d));
                }}
                style={{ ...menuBtn, flex: 1, background: CARE_COLORS.water, color: '#fff', border: 'none', justifyContent: 'center', opacity: pastDate ? 1 : 0.5 }}
              >
                Log watering
              </button>
              <button type="button" onClick={() => setPastDate(null)} style={{ ...menuBtn, flex: 1, justifyContent: 'center', color: '#a8c5a0' }}>
                Back
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const menuBtn = {
  display: 'flex', alignItems: 'center', minHeight: '48px', padding: '0 14px', boxSizing: 'border-box',
  background: '#0f1f0f', border: '1px solid #2d4a2d', borderRadius: '12px',
  fontSize: '15px', fontWeight: '600', cursor: 'pointer', textAlign: 'left',
};
