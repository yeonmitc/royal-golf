const colorHex = {
  black: '#000', white: '#fff', navy: '#1e3a8a', beige: '#d4b996',
  lightgray: '#d1d5db', darkgray: '#333', blue: '#3b82f6', brown: '#9c4d1f',
  darkbrown: '#471d07', deepgreen: '#0b1a01', gold: '#d5bb26', gray: '#6b7280',
  green: '#22c55e', ivory: '#fffff0', khaki: '#57534e', mint: '#6fffcb',
  oatmeal: '#e3dac3', orange: '#f97316', pink: '#ec4899', purple: '#a855f7',
  red: '#ef4444', silver: '#c0c0c0', skin: '#f2bb90', skyblue: '#0ea5e9',
  yellow: '#fed96a', wine: '#881337', lavender: '#e9d5ff',
};

const priority = ['white', 'black', 'navy', 'beige', 'lightgray', 'darkgray'];
const normalize = (value) => String(value || '').toLowerCase().replace(/[\s._-]/g, '');

export default function ColorTileGrid({ colors, selectedColors, onToggle, maxSelections = 1, compact = false, disableAtMax = true }) {
  const ordered = [...colors].sort((a, b) => {
    const left = priority.indexOf(normalize(a.label));
    const right = priority.indexOf(normalize(b.label));
    if (left !== right) return (left < 0 ? 100 : left) - (right < 0 ? 100 : right);
    return String(a.label || '').localeCompare(String(b.label || ''));
  });

  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${compact ? 82 : 100}px, 1fr))`, gap: compact ? 5 : 8 }}>
      {ordered.map((color) => {
        const label = String(color.label || '').trim();
        const selected = selectedColors.includes(label);
        const disabled = disableAtMax && !selected && selectedColors.length >= maxSelections;
        return (
          <button
            key={color.code || label}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onToggle(label)}
            title={disabled ? `Maximum ${maxSelections} colors` : label}
            style={{
              minHeight: compact ? 49 : 70,
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              gap: compact ? 4 : 8, padding: compact ? 5 : 12, borderRadius: 8,
              border: selected ? '2px solid var(--gold)' : '1px solid #333',
              background: selected ? 'var(--gold)' : '#000',
              color: selected ? '#000' : '#fff', fontWeight: selected ? 700 : 400,
              opacity: disabled ? 0.5 : 1, cursor: disabled ? 'not-allowed' : 'pointer',
            }}
          >
            <span style={{ width: compact ? 16 : 24, height: compact ? 16 : 24, borderRadius: '50%', border: '1px solid rgba(255,255,255,.5)', background: colorHex[normalize(label)] || '#777' }} />
            <span style={{ fontSize: compact ? 10 : 12, lineHeight: 1.1, overflowWrap: 'anywhere' }}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
