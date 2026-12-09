export const FIXED_WHITE_MIX_PRODUCT_CODE = 'GA-OT-EX-MX-02';

export function hasFixedWhiteSaleColor(code) {
  return String(code || '').trim().toUpperCase() === FIXED_WHITE_MIX_PRODUCT_CODE;
}
