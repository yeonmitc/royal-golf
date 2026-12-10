const colorHex = {
  black: '#000', white: '#fff', navy: '#1e3a8a', beige: '#d4b996',
  lightgray: '#d1d5db', darkgray: '#333', blue: '#3b82f6', brown: '#9c4d1f',
  darkbrown: '#471d07', deepgreen: '#0b1a01', gold: '#d5bb26', gray: '#6b7280',
  green: '#22c55e', ivory: '#fffff0', khaki: '#57534e', mint: '#6fffcb',
  oatmeal: '#e3dac3', orange: '#f97316', pink: '#ec4899', purple: '#a855f7',
  red: '#ef4444', silver: '#c0c0c0', skin: '#f2bb90', skyblue: '#0ea5e9',
  yellow: '#fed96a', wine: '#881337', lavender: '#e9d5ff',
};

export const colorValue = (label) => {
  const normalized = normalize(label);
  if (normalized === 'mix') return 'linear-gradient(135deg, #0b0f36, #6b21a8 40%, #ec4899 70%, #3b82f6)';
  if (normalized === 'military') return 'radial-gradient(circle at 30% 40%, #5C6647 35%, transparent 36%), radial-gradient(circle at 80% 70%, #302E26 30%, transparent 31%), #C5CBB2';
  return colorHex[normalized] || 'transparent';
};

const priority = ['white', 'black', 'navy', 'beige', 'lightgray', 'darkgray'];
const normalize = (value) => String(value || '').toLowerCase().replace(/[\s._-]/g, '');

export default function ColorTileGrid({ colors, selectedColors, onToggle, maxSelections = 1, compact = false, disableAtMax = true, buttonStyle, containerStyle }) {
  const ordered = [...colors].sort((a, b) => {
    const left = priority.indexOf(normalize(a.label));
    const right = priority.indexOf(normalize(b.label));
    if (left !== right) return (left < 0 ? 100 : left) - (right < 0 ? 100 : right);
    return String(a.label || '').localeCompare(String(b.label || ''));
  });

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: compact ? 6 : 8, ...containerStyle }}>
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
              minHeight: 32,
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              padding: '6px 11px', borderRadius: 999,
              border: selected ? '1px solid var(--gold)' : '1px solid var(--gold)',
              background: selected ? 'var(--gold)' : 'transparent',
              color: selected ? '#000' : '#fff', fontWeight: selected ? 700 : 400,
              opacity: disabled ? 0.5 : 1, cursor: disabled ? 'not-allowed' : 'pointer',
              ...buttonStyle,
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: compact ? 12 : 18,
                height: compact ? 12 : 18,
                flex: '0 0 auto',
                borderRadius: '50%',
                marginRight: 6,
                border: ['white', 'ivory', 'silver', 'lightgray', 'transparent'].includes(normalize(label))
                  ? '1px solid rgba(255,255,255,.65)'
                  : '1px solid rgba(0,0,0,.25)',
                background: colorValue(label),
              }}
            />
            <span style={{ fontSize: compact ? 12 : 13, lineHeight: 1.1, overflowWrap: 'anywhere', ...buttonStyle?.label }}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
