import { useQuery } from '@tanstack/react-query';
import { useState, useEffect } from 'react';
import codePartsSeed from '../../db/seed/seed-code-parts.json';
import { fetchCodePartByType } from '../../features/codes/codeApi';
import { colorValue, useColorPalette } from '../../features/colors/colorPalette';
import Button from '../common/Button';
import Modal from '../common/Modal';

export default function ColorChangeModal({ isOpen, onClose, saleItem, onSave }) {
  const palette = useColorPalette();
  const [selectedColor, setSelectedColor] = useState(saleItem?.color || '');

  // Fetch colors from DB, fallback to seed if empty or error
  const { data: dbColors = [] } = useQuery({
    queryKey: ['codeParts', 'color'],
    queryFn: () => fetchCodePartByType('color'),
    enabled: isOpen, // Only fetch when modal is open
  });

  // Merge DB colors with seed colors (or prefer DB colors)
  // If DB has colors, use them. Otherwise use seed.
  // Actually, let's combine them to be safe, or just use DB if available.
  // The user said "I added colors to the DB", so DB is the source of truth.
  // However, we should ensure we don't break if DB is empty.
  const unsortedColors = dbColors.length > 0 ? dbColors : codePartsSeed.color || [];
  const norm = (s) => String(s || '').toLowerCase().replace(/[\s._-]/g, '');
  const priority = new Map([
    ['white', 0],
    ['black', 1],
    ['navy', 2],
    ['beige', 3],
    ['lightgray', 4],
    ['darkgray', 5],
  ]);
  const lowest = new Map([
    ['mix', 100],
    ['military', 101],
    ['transparent', 102],
  ]);
  const colors = [...unsortedColors].sort((a, b) => {
    const al = String(a.label || '');
    const bl = String(b.label || '');
    const ak = norm(al);
    const bk = norm(bl);
    const ar = lowest.get(ak) ?? priority.get(ak) ?? 50;
    const br = lowest.get(bk) ?? priority.get(bk) ?? 50;
    if (ar !== br) return ar - br;
    return al.localeCompare(bl);
  });

  // Update selected color when saleItem changes
  useEffect(() => {
    if (isOpen && saleItem) {
      setSelectedColor(saleItem.color || '');
    }
  }, [isOpen, saleItem]);

  const handleSave = () => {
    onSave(selectedColor);
    onClose();
  };

  return (
    <Modal open={isOpen} onClose={onClose} title="Change Color" size="lg">
      <div className="p-4 flex flex-col gap-4">
        <div className="text-sm text-gray-400">
          Select a new color for <span className="text-white font-bold">{saleItem?.code}</span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(6, 1fr)',
            gap: '8px',
            maxHeight: '400px',
            overflowY: 'auto',
            paddingRight: '8px',
          }}
        >
          {colors.map((c) => {
            const isSelected = selectedColor === c.label;
            return (
              <label
                key={c.code}
                className="cursor-pointer transition-all"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '12px',
                  borderRadius: '8px',
                  border: isSelected ? '2px solid var(--gold)' : '1px solid #333',
                  backgroundColor: isSelected ? 'var(--gold)' : '#000',
                  color: isSelected ? '#000' : '#fff',
                  fontWeight: isSelected ? 'bold' : 'normal',
                }}
              >
                <input
                  type="radio"
                  name="color"
                  value={c.label}
                  checked={isSelected}
                  onChange={() => setSelectedColor(c.label)}
                  className="hidden"
                />
                <div
                  style={{
                    width: '24px',
                    height: '24px',
                    borderRadius: '50%',
                    border:
                      c.label === 'Transparent' ? '2px solid #eab308' : '1px solid rgba(0,0,0,0.2)',
                    marginBottom: '8px',
                    background: colorValue(c.label, palette),
                  }}
                />
                <span style={{ fontSize: '12px' }}>{c.label}</span>
              </label>
            );
          })}
        </div>

        <div className="flex justify-end gap-2 mt-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}
