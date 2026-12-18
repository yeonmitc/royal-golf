export const FIXED_WHITE_MIX_PRODUCT_CODE = 'GA-OT-EX-MX-02';
export const NO_MIX_COLOR_SELECTION_CODES = new Set([
  'GA-OT-EX-MX-02',
  'GA-GT-EX-MX-01',
]);

export function hasFixedWhiteSaleColor(code) {
  return String(code || '').trim().toUpperCase() === FIXED_WHITE_MIX_PRODUCT_CODE;
}

export function hasNoMixColorSelection(code) {
  return NO_MIX_COLOR_SELECTION_CODES.has(String(code || '').trim().toUpperCase());
}
