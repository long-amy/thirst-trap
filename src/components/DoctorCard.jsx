/**
 * The amber plant-doctor card: why a different watering interval is suggested,
 * with Apply and Dismiss. `style` frames it (Home's list row and the dashboard
 * border it differently).
 */
export default function DoctorCard({ suggestion, onApply, onDismiss, style }) {
  return (
    <div style={{ background: '#2a2614', padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px', ...style }}>
      <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e0c070" strokeWidth="2" aria-hidden="true" style={{ flexShrink: 0, marginTop: '1px' }}>
          <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3" />
        </svg>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <div style={{ fontSize: '14px', fontWeight: '700', color: '#e0c070' }}>{suggestion.title}</div>
          <div style={{ fontSize: '13px', color: '#d8d0b0', lineHeight: 1.45 }}>{suggestion.reason}</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          onClick={onApply}
          style={{ flex: 1, height: '44px', borderRadius: '10px', border: 'none', background: '#e0c070', color: '#2a2614', fontWeight: '700', fontSize: '14px', cursor: 'pointer' }}
        >
          Apply · every {suggestion.interval} days
        </button>
        <button
          onClick={onDismiss}
          style={{ height: '44px', padding: '0 16px', borderRadius: '10px', border: '1px solid #4a4020', background: 'transparent', color: '#d8d0b0', fontSize: '14px', cursor: 'pointer' }}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
