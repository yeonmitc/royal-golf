import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'royal_golf_color_palette_v1';
const defaults = {
  black: '#000000', white: '#ffffff', navy: '#1e3a8a', beige: '#d4b996',
  lightgray: '#d1d5db', darkgray: '#333333', blue: '#3b82f6', brown: '#9c4d1f',
  darkbrown: '#471d07', deepgreen: '#0b1a01', gold: '#d5bb26', gray: '#6b7280',
  green: '#22c55e', ivory: '#fffff0', khaki: '#57534e', mint: '#6fffcb',
  oatmeal: '#e3dac3', orange: '#f97316', pink: '#ec4899', purple: '#a855f7',
  red: '#ef4444', silver: '#c0c0c0', skin: '#f2bb90', skyblue: '#0ea5e9',
  yellow: '#fed96a', yollow: '#fed96a', wine: '#881337', lavender: '#e9d5ff',
};

export const normalizeColor = (value) => String(value || '').toLowerCase().replace(/[\s._-]/g, '');
const validHex = (value) => /^#[0-9a-f]{6}$/i.test(value);
const readPalette = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return Object.fromEntries(Object.entries(saved).filter(([key, value]) => key && validHex(value)));
  } catch {
    return {};
  }
};

let palette = typeof window === 'undefined' ? {} : readPalette();
const emptyPalette = {};
const listeners = new Set();
const notify = () => listeners.forEach((listener) => listener());

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      palette = readPalette();
      notify();
    }
  });
}

export const useColorPalette = () => useSyncExternalStore(
  (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  () => palette,
  () => emptyPalette,
);

export function saveColorPalette(next) {
  const cleaned = Object.fromEntries(Object.entries(next).filter(([key, value]) => key && validHex(value)));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
  palette = cleaned;
  notify();
}

export function colorValue(label, selectedPalette = palette) {
  const key = normalizeColor(label);
  if (selectedPalette[key]) return selectedPalette[key];
  if (key === 'mix') return 'linear-gradient(135deg, #0b0f36, #6b21a8 40%, #ec4899 70%, #3b82f6)';
  if (key === 'extra') return 'linear-gradient(135deg, #ef4444, #f97316, #eab308, #22c55e, #3b82f6, #a855f7)';
  if (key === 'military') return 'radial-gradient(circle at 30% 40%, #5C6647 35%, transparent 36%), radial-gradient(circle at 80% 70%, #302E26 30%, transparent 31%), #C5CBB2';
  return defaults[key] || 'transparent';
}

export const editableColorValue = (label, selectedPalette = palette) => {
  const value = colorValue(label, selectedPalette);
  return validHex(value) ? value : '#000000';
};
