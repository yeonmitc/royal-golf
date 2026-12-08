export function convertPhpPaymentAmount(phpAmount, currency, rate) {
  const amount = Number(phpAmount);
  const exchangeRate = Number(rate);
  if (!Number.isFinite(amount) || amount < 0) return null;
  if (currency === 'PHP') return amount;
  if (!(exchangeRate > 0)) return null;
  if (currency === 'USD') return Math.ceil(amount / exchangeRate);
  if (currency === 'KRW') return Math.ceil((amount * exchangeRate) / 1000) * 1000;
  return null;
}
