import { colorValue, useColorPalette } from '../../features/colors/colorPalette';

const priority = ['white', 'black', 'navy', 'beige', 'lightgray', 'darkgray'];
const normalize = (value) => String(value || '').toLowerCase().replace(/[\s._-]/g, '');

export default function ColorTileGrid({ colors, selectedColors, onToggle, maxSelections = 1, compact = false, disableAtMax = true, buttonStyle, containerStyle, sortAlphabetically = false }) {
  const palette = useColorPalette();
  const ordered = [...colors].sort((a, b) => {
    if (sortAlphabetically) return String(a.label || '').localeCompare(String(b.label || ''), 'en', { sensitivity: 'base' });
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
                background: colorValue(label, palette),
              }}
            />
            <span style={{ fontSize: compact ? 12 : 13, lineHeight: 1.1, overflowWrap: 'anywhere', ...buttonStyle?.label }}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
