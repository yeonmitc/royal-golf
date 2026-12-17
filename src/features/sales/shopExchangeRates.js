import { sbRpc, sbSelect } from '../../db/supabaseRest';
import { isBrowserOnline } from '../offline/networkUtils';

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

export async function getShopExchangeRatesLocalFirst() {
  const { readFileDatabase } = await import('../offline/fileDatabase');
  const snapshot = await readFileDatabase().catch(() => null);
  if (Number(snapshot?.exchangeRates?.krw) > 0 && Number(snapshot?.exchangeRates?.usd) > 0) {
    return snapshot.exchangeRates;
  }
  const cached = readShopExchangeRates();
  if ((cached.krw > 0 && cached.usd > 0) || !isBrowserOnline()) return cached;
  return fetchShopExchangeRates();
}

export function saveShopExchangeRates(rates) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rates));
  } catch {
    // Shared rates remain usable when browser storage is unavailable.
  }
  window.dispatchEvent(new Event('shop-exchange-rates-changed'));
}

export async function fetchShopExchangeRates() {
  const rows = await sbSelect('shop_exchange_rates', {
    select: 'krw_per_php,php_per_usd',
    filters: [{ column: 'id', op: 'eq', value: true }],
    limit: 1,
  });
  const row = rows?.[0];
  const krw = Number(row?.krw_per_php);
  const usd = Number(row?.php_per_usd);
  if (!(krw > 0 && usd > 0)) throw new Error('Shop exchange rates are unavailable.');
  const next = { ...readShopExchangeRates(), krw, usd };
  saveShopExchangeRates(next);
  return next;
}

export async function updateShopExchangeRates(krw, usd, password) {
  await sbRpc('set_shop_exchange_rates', {
    p_krw_per_php: krw,
    p_php_per_usd: usd,
    p_password: password,
  });
  return fetchShopExchangeRates();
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
