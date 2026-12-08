const STORAGE_KEY = 'royal_shop_exchange_rates_v1';

function phpPerUsd(value) {
  const rate = Number(value);
  if (!(rate > 0)) return '';
  // Earlier versions saved USD per PHP. Convert those device settings in memory.
  return rate < 1 ? 1 / rate : rate;
}

export function readShopExchangeRates() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      reference: saved.reference ? { ...saved.reference, usd: phpPerUsd(saved.reference.usd) } : null,
      krw: Number(saved.krw) > 0 ? Number(saved.krw) : '',
      usd: phpPerUsd(saved.usd),
    };
  } catch {
    return { reference: null, krw: '', usd: '' };
  }
}

export function saveShopExchangeRates(rates) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(rates));
  window.dispatchEvent(new Event('shop-exchange-rates-changed'));
}

export async function fetchReferenceExchangeRates() {
  const response = await fetch('https://api.frankfurter.dev/v1/latest?base=PHP&symbols=KRW,USD');
  if (!response.ok) throw new Error('Reference rates are unavailable.');
  const data = await response.json();
  const krw = Number(data?.rates?.KRW);
  const usd = Number(data?.rates?.USD);
  if (!(krw > 0 && usd > 0) || !data?.date) throw new Error('Invalid reference rates.');
  return { krw, usd: 1 / usd, date: data.date };
}
