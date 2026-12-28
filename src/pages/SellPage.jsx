// src/pages/SellPage.jsx
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BarcodeListener from '../components/common/BarcodeListener';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import DataTable from '../components/common/DataTable';
import Input from '../components/common/Input';
import Modal from '../components/common/Modal';
import { useToast } from '../context/ToastContext';
import { getGuides } from '../features/guides/guideApi';
import {
  getGuideSelectOptions,
  normalizeGuideName,
  KAKAO_FRIEND_ID,
  MR_MOON_DISCOUNT_GUIDE_ID,
  MR_MOON_CASH_DISCOUNT_ID,
  PETER_DISCOUNT_GUIDE_ID,
  PETER_CASH_DISCOUNT_ID,
  NOWTRAVEL_ID,
  LOCAL_GUIDE_ID,
  ONLINE_ID,
} from '../features/guides/guideSelectOptions';
import { useProductInventoryList } from '../features/products/productHooks';
import { getInventoryByCode, getProductByCode } from '../features/products/productApi';
import ProductScanResult from '../features/products/components/ProductScanResult';
import { hasFixedWhiteSaleColor, hasNoMixColorSelection } from '../features/products/mixColorRules';
import { useCheckoutCartMutation } from '../features/sales/salesHooks';
import { convertPhpPaymentAmount } from '../features/sales/paymentConversion';
import { getShopExchangeRatesLocalFirst, readShopExchangeRates } from '../features/sales/shopExchangeRates';
import { copyTextToClipboard, formatSaleCopyLine } from '../features/sales/salesClipboard';
import { useCartStore } from '../store/cartStore';
import { normalizeAppError } from '../utils/errorHandler';
import {
  buildRentalSig,
  formatRentalLabel,
  RENTAL_CODE,
  saveRentalMetaForSoldAt,
} from '../utils/rentalMeta';
import { formatSizeDisplay } from '../utils/sizeMapper';
import { isBrowserOnline } from '../features/offline/offlineDB';

function calculateGuidePrice(price, { isPeter, isMrMoon, isKakaoFriend, isNowtravel }) {
  const amount = Number(price || 0);
  if (amount <= 1000) return amount;
  if (isPeter) return Math.ceil((amount * 0.8) / 100) * 100;
  if (isNowtravel) return Math.ceil((amount * 0.85) / 100) * 100;
  if (isMrMoon || isKakaoFriend) return Math.ceil((amount * 0.9) / 100) * 100;
  return amount;
}

function hasMixColorRequiringChange(items) {
  return items.some((item) => {
    if (hasFixedWhiteSaleColor(item.code)) return false;
    if (hasNoMixColorSelection(item.code)) return false;
    if (String(item.code || '').trim().split('-')[3]?.toUpperCase() !== 'MX') return false;
    const selected = String(item.color || '').trim();
    return !selected;
  });
}

function formatCalculatorInput(value) {
  const [whole, fraction] = String(value || '').split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

function roundPhpToTen(value) {
  return Math.ceil(value / 100) * 100;
}

function reverseKrwToPhp(krwAmount, krwRate) {
  const kw = Number(krwAmount);
  if (!Number.isFinite(kw) || kw <= 0 || !(krwRate > 0)) return '';
  return String(roundPhpToTen(kw / krwRate));
}

function reverseUsdToPhp(usdAmount, usdRate) {
  const ud = Number(usdAmount);
  if (!Number.isFinite(ud) || ud <= 0 || !(usdRate > 0)) return '';
  return String(roundPhpToTen(ud * usdRate));
}

const CALCULATOR_RATES_KEY = 'royal_calculator_rates_v1';

function readCalculatorOverrides() {
  try {
    const saved = JSON.parse(localStorage.getItem(CALCULATOR_RATES_KEY) || '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

function readCalculatorRates(shared = readShopExchangeRates()) {
  const saved = readCalculatorOverrides();
  return {
    krw: Number(saved.krw) > 0 ? Number(saved.krw) : shared.krw,
    usd: Number(saved.usd) > 0 ? Number(saved.usd) : shared.usd,
  };
}

function saveCalculatorRate(currency, rate) {
  try {
    localStorage.setItem(CALCULATOR_RATES_KEY, JSON.stringify({ ...readCalculatorOverrides(), [currency]: rate }));
  } catch {
    // The current calculator session still works when storage is unavailable.
  }
}

export default function SellPage({ calculatorRoute = false }) {
  const [code, setCode] = useState('');
  const [editingCartItem, setEditingCartItem] = useState(null);
  const [calculatorOpen, setCalculatorOpen] = useState(calculatorRoute);
  const [calculatorMobile, setCalculatorMobile] = useState(() => window.matchMedia('(max-width: 640px)').matches);
  const [calculatorPhp, setCalculatorPhp] = useState('');
  const [calculatorRates, setCalculatorRates] = useState(readCalculatorRates);
  const [calculatorRateDraft, setCalculatorRateDraft] = useState('');
  const [calculatorRateEditor, setCalculatorRateEditor] = useState('');
  const [paymentCurrency, setPaymentCurrency] = useState('PHP');
  const [shopRates, setShopRates] = useState(readShopExchangeRates);
  const [calculatorKrwInput, setCalculatorKrwInput] = useState('');
  const [calculatorUsdInput, setCalculatorUsdInput] = useState('');
  useEffect(() => {
    setCalculatorOpen(calculatorRoute);
  }, [calculatorRoute]);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 640px)');
    const onChange = () => setCalculatorMobile(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  useEffect(() => {
    getShopExchangeRatesLocalFirst().then((rates) => {
      setShopRates(rates);
      if (calculatorRoute) setCalculatorRates(readCalculatorRates(rates));
    }).catch(() => {});
  }, [calculatorRoute]);
  const calculatorAmount = Number(calculatorPhp) || 0;
  const calculatorKrw = convertPhpPaymentAmount(calculatorAmount, 'KRW', calculatorRates.krw);
  const calculatorUsd = convertPhpPaymentAmount(calculatorAmount, 'USD', calculatorRates.usd);

  const syncCalculatorInputs = (amount, rates) => {
    const krw = convertPhpPaymentAmount(amount, 'KRW', rates.krw);
    const usd = convertPhpPaymentAmount(amount, 'USD', rates.usd);
    setCalculatorKrwInput(krw != null ? String(krw) : '');
    setCalculatorUsdInput(usd != null ? String(usd) : '');
  };

  const handlePhpChange = (next) => {
    setCalculatorPhp(next);
    const amt = Number(next) || 0;
    syncCalculatorInputs(amt, calculatorRates);
  };

  const handleKrwInputChange = (next) => {
    setCalculatorKrwInput(next);
    const clean = next.replace(/,/g, '');
    if (clean === '') { setCalculatorPhp(''); setCalculatorUsdInput(''); return; }
    if (!/^\d+$/.test(clean)) return;
    const php = reverseKrwToPhp(clean, calculatorRates.krw);
    if (!php) return;
    setCalculatorPhp(php);
    const usd = convertPhpPaymentAmount(Number(php), 'USD', calculatorRates.usd);
    setCalculatorUsdInput(usd != null ? String(usd) : '');
  };

  const handleUsdInputChange = (next) => {
    setCalculatorUsdInput(next);
    const clean = next.replace(/,/g, '');
    if (clean === '') { setCalculatorPhp(''); setCalculatorKrwInput(''); return; }
    if (!/^\d+$/.test(clean)) return;
    const php = reverseUsdToPhp(clean, calculatorRates.usd);
    if (!php) return;
    setCalculatorPhp(php);
    const krw = convertPhpPaymentAmount(Number(php), 'KRW', calculatorRates.krw);
    setCalculatorKrwInput(krw != null ? String(krw) : '');
  };

  const toggleCalculatorRateEditor = (currency) => {
    if (calculatorRateEditor === currency) {
      setCalculatorRateEditor('');
      return;
    }
    setCalculatorRateDraft(String(calculatorRates[currency] || ''));
    setCalculatorRateEditor(currency);
  };
  const applyCalculatorRate = (currency) => {
    const rate = Number(calculatorRateDraft.replace(/,/g, ''));
    if (!Number.isFinite(rate) || rate <= 0) {
      showToast('환율은 0보다 커야 합니다.');
      return;
    }
    saveCalculatorRate(currency, rate);
    const nextRates = { ...calculatorRates, [currency]: rate };
    setCalculatorRates(nextRates);
    setCalculatorRateEditor('');
    // Re-sync all fields with new rates (keep Php as source)
    const phpAmt = Number(calculatorPhp) || 0;
    syncCalculatorInputs(phpAmt, nextRates);
  };
  const openCalculator = () => {
    const rates = readCalculatorRates();
    setCalculatorRates(rates);
    setCalculatorRateDraft('');
    setCalculatorRateEditor('');
    setCalculatorKrwInput('');
    setCalculatorUsdInput('');
    setCalculatorPhp('');
    setCalculatorOpen(true);
    getShopExchangeRatesLocalFirst()
      .then((latest) => {
        setShopRates(latest);
        setCalculatorRates(readCalculatorRates(latest));
      })
      .catch(() => {});
  };
  const pressCalculatorKey = (key) => {
    if (key === 'C') return handlePhpChange('');
    if (key === '⌫') return handlePhpChange(String(calculatorPhp || '').slice(0, -1));
    const next = (() => {
      const current = String(calculatorPhp || '');
      if (key === '.' && current.includes('.')) return current;
      const candidate = `${current}${key}`;
      return /^\d{0,9}(?:\.\d{0,2})?$/.test(candidate) ? candidate : current;
    })();
    handlePhpChange(next);
  };
  const navigate = useNavigate();
  const { showToast, showAppError } = useToast();

  const { data: guides } = useQuery({
    queryKey: ['guides'],
    queryFn: getGuides,
    networkMode: 'always',
    staleTime: 1000 * 60 * 5,
  });

  const cartItems = useCartStore((s) => s.items);
  const setItemColor = useCartStore((s) => s.setItemColor);
  useEffect(() => {
    cartItems.filter((item) => hasFixedWhiteSaleColor(item.code) && item.color !== 'White')
      .forEach((item) => setItemColor(item.code, item.size, 'White'));
  }, [cartItems, setItemColor]);
  const clearCart = useCartStore((s) => s.clearCart);
  const totalQty = useCartStore((s) => s.totalQty);
  const togglePromo = useCartStore((s) => s.togglePromo);
  const removeItem = useCartStore((s) => s.removeItem);
  const setQty = useCartStore((s) => s.setQty);
  const setRentalInfo = useCartStore((s) => s.setRentalInfo);
  const guideId = useCartStore((s) => s.guideId);
  const setGuideId = useCartStore((s) => s.setGuideId);
  const localGuideName = useCartStore((s) => s.localGuideName);
  const setLocalGuideName = useCartStore((s) => s.setLocalGuideName);

  const { data: inventoryList } = useProductInventoryList();

  // Build stock map: code → size → stockQty
  const stockMap = useMemo(() => {
    const map = new Map();
    if (!inventoryList) return map;
    for (const p of inventoryList) {
      const code = String(p.code || '').trim();
      if (!code || !Array.isArray(p.sizes)) continue;
      const sizeMap = new Map();
      for (const s of p.sizes) {
        const sizeKey = String(s.size || 'Free').trim() || 'Free';
        sizeMap.set(sizeKey, Number(s.stockQty ?? 0) || 0);
      }
      map.set(code, sizeMap);
    }
    return map;
  }, [inventoryList]);

  // Cold Offline Guard: if offline AND product cache has never been loaded, block sell.
  const isOfflineNoCache = useMemo(() => {
    if (isBrowserOnline()) return false;
    // inventoryList from offline fallback = product_cache; if empty/null, cache never loaded
    if (!inventoryList || inventoryList.length === 0) return true;
    return false;
  }, [inventoryList]);

  const guideKey = String(guideId || '');
  const isKakaoFriendSelected = guideKey === KAKAO_FRIEND_ID;
  const isNowtravelSelected = guideKey === NOWTRAVEL_ID;
  const isOnlineSelected = guideKey === ONLINE_ID;
  const isLocalGuideSelected = guideKey === LOCAL_GUIDE_ID;
  const selectedGuide =
    isLocalGuideSelected || isKakaoFriendSelected || isOnlineSelected
      ? null
      : (guides || []).find((g) => String(g.id) === String(guideId));
  const selectedGuideNameNorm = selectedGuide
    ? String(selectedGuide.name || '')
        .toLowerCase()
        .replace(/[\s.]/g, '')
    : '';

  const isMrMoonSelected = guideKey === MR_MOON_DISCOUNT_GUIDE_ID || selectedGuideNameNorm.includes('mrmoon');
  const isPeterSelected = guideKey === PETER_DISCOUNT_GUIDE_ID || selectedGuideNameNorm.includes('peter');

  const guideOptions = getGuideSelectOptions(guides);

  // Local guides list for the modal Select
  const localGuides = useMemo(() => {
    return (guides || [])
      .filter((g) => g.guide_type === 'local')
      .sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
  }, [guides]);

  const [localGuideModalOpen, setLocalGuideModalOpen] = useState(false);
  const [localGuideDraft, setLocalGuideDraft] = useState('');
  const [localGuideErr, setLocalGuideErr] = useState('');
  const [selectedLocalGuideId, setSelectedLocalGuideId] = useState(''); // existing local guide ID

  // Calculate item price with cash discount logic
  // Mr.Moon: 10%, Sir Peter: 20%, Kakao: 10%, nowtravel: 15%
  // 정상가 1,000 PHP 이하: 할인 없음
  // 정상가 1,000 PHP 초과: 할인 적용 후 100 PHP 단위 올림
  const calculateItemPrice = (price) =>
    calculateGuidePrice(price, {
      isPeter: isPeterSelected,
      isMrMoon: isMrMoonSelected,
      isKakaoFriend: isKakaoFriendSelected,
      isNowtravel: isNowtravelSelected,
    });

  // Calculate total based on displayed prices
  const displayTotalPrice = cartItems.reduce((sum, item) => {
    return sum + calculateItemPrice(item.unitPricePhp) * item.qty;
  }, 0);
  const selectedRate = Number(shopRates[paymentCurrency.toLowerCase()]);
  const convertForDisplay = (phpAmount) => {
    const amount = convertPhpPaymentAmount(phpAmount, paymentCurrency, selectedRate);
    return amount == null ? '—' : amount.toLocaleString('en-US');
  };
  const displayPaymentTotal = paymentCurrency === 'PHP'
    ? displayTotalPrice
    : cartItems.reduce((sum, item) => sum + (convertPhpPaymentAmount(
      calculateItemPrice(item.unitPricePhp) * item.qty,
      paymentCurrency,
      selectedRate
    ) || 0), 0);
  const hasUnchangedMixColor = hasMixColorRequiringChange(cartItems, inventoryList);

  const { mutateAsync: checkoutCart, isPending: isCheckoutPending } = useCheckoutCartMutation();
  const checkoutInFlightRef = useRef(false);
  const checkoutIdRef = useRef(null);
  const checkoutFingerprintRef = useRef(null);

  const handleCheckout = async () => {
    if (isCheckoutPending) return;
    const currentItems = useCartStore.getState().items.map((item) =>
      hasFixedWhiteSaleColor(item.code) ? { ...item, color: 'White' } : item);
    const currentGuideId = useCartStore.getState().guideId;
    const currentLocalGuideName = useCartStore.getState().localGuideName;
    if (currentItems.length === 0) return;
    if (hasMixColorRequiringChange(currentItems, inventoryList)) {
      showToast('Check color');
      return;
    }

    if (isBrowserOnline()) {
      try {
        const mixCodes = [...new Set(currentItems
          .filter((item) => String(item.code || '').trim().split('-')[3]?.toUpperCase() === 'MX' && !hasNoMixColorSelection(item.code))
          .map((item) => String(item.code || '').trim()))];
        const freshProducts = await Promise.all(mixCodes.map((code) => getProductByCode(code)));
        const colorsByCode = new Map(freshProducts.filter(Boolean).map((product) => [product.code, product.mixColors || []]));
        const normalize = (color) => String(color || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const hasInvalidColor = currentItems.some((item) => {
          const code = String(item.code || '').trim();
          if (!mixCodes.includes(code)) return false;
          const allowed = colorsByCode.get(code) || [];
          return !allowed.some((color) => normalize(color) === normalize(item.color));
        });
        if (hasInvalidColor) {
          showToast('Check color');
          return;
        }
      } catch {
        showToast('Could not verify product colors. Please try again.');
        return;
      }
    }

    // Check the current SKU directly: the full inventory list can be stale or incomplete.
    const currentStock = new Map();
    if (isBrowserOnline()) {
      try {
        await Promise.all([...new Set(currentItems.map((item) => String(item.code || '').trim()))]
          .map(async (code) => {
            const rows = await getInventoryByCode(code);
            currentStock.set(code, new Map(rows.map((row) => [
              String(row.size || 'Free').trim() || 'Free', Number(row.stockQty ?? 0) || 0,
            ])));
          }));
      } catch {
        showToast('Could not verify current stock. Please try again.');
        return;
      }
    }

    // Stock validation before checkout
    for (const item of currentItems) {
      const codeKey = String(item.code || '').trim();
      const sizeKey = String(item.size || 'Free').trim() || 'Free';
      const available = (currentStock.get(codeKey) || stockMap.get(codeKey))?.get(sizeKey) ?? 0;
      if (item.qty > available) {
        showToast(
          `Stock changed for ${item.nameKo || item.code} (${sizeKey}). Maximum available quantity is ${available}.`
        );
        return;
      }
    }

    const currentGuideKey = String(currentGuideId || '');
    const isNamedGuide = currentGuideKey && ![
      LOCAL_GUIDE_ID,
      KAKAO_FRIEND_ID,
      MR_MOON_DISCOUNT_GUIDE_ID,
      PETER_DISCOUNT_GUIDE_ID,
      NOWTRAVEL_ID,
      ONLINE_ID,
    ].includes(currentGuideKey);
    const checkoutGuide = (guides || []).find((g) => String(g.id) === currentGuideKey);
    if (isNamedGuide && !checkoutGuide) {
      showToast('Guide is still loading. Please try again.');
      return;
    }
    const checkoutGuideName = normalizeGuideName(
      checkoutGuide?.name
    );
    const checkoutPricing = {
      isPeter: currentGuideKey === PETER_DISCOUNT_GUIDE_ID || checkoutGuideName.includes('peter'),
      isMrMoon: currentGuideKey === MR_MOON_DISCOUNT_GUIDE_ID || checkoutGuideName.includes('mrmoon'),
      isKakaoFriend: currentGuideKey === KAKAO_FRIEND_ID,
      isNowtravel: currentGuideKey === NOWTRAVEL_ID,
    };
    const checkoutItemPrice = (price) => calculateGuidePrice(price, checkoutPricing);
    if (currentGuideKey === LOCAL_GUIDE_ID) {
      const name = String(currentLocalGuideName || '').trim();
      if (!name) {
        setLocalGuideErr('Please enter Local Guide name.');
        setLocalGuideDraft('');
        setLocalGuideModalOpen(true);
        return;
      }
    }

    if (checkoutInFlightRef.current) return;
    const fingerprint = JSON.stringify({ items: currentItems, guideId: currentGuideId, localGuideName: currentLocalGuideName });
    let retryCheckout = Boolean(checkoutIdRef.current);
    if (checkoutFingerprintRef.current !== fingerprint) {
      let saved = null;
      try { saved = JSON.parse(sessionStorage.getItem('sell_pending_checkout') || 'null'); } catch { /* storage unavailable */ }
      checkoutIdRef.current = saved?.fingerprint === fingerprint ? saved.id : null;
      retryCheckout = Boolean(checkoutIdRef.current);
      checkoutFingerprintRef.current = fingerprint;
    }
    if (checkoutIdRef.current && !isBrowserOnline()) {
      showToast('Previous sale status is uncertain. Reconnect and check Sales List before retrying.');
      return;
    }
    checkoutInFlightRef.current = true;
    checkoutIdRef.current ||= crypto.randomUUID();
    try { sessionStorage.setItem('sell_pending_checkout', JSON.stringify({ id: checkoutIdRef.current, fingerprint })); } catch { /* storage unavailable */ }
    try {
      const result = await checkoutCart({
        checkoutId: checkoutIdRef.current,
        retryCheckout,
        items: currentItems,
        guideId:
          currentGuideKey === LOCAL_GUIDE_ID ||
          currentGuideKey === KAKAO_FRIEND_ID ||
          currentGuideKey === MR_MOON_DISCOUNT_GUIDE_ID ||
          currentGuideKey === PETER_DISCOUNT_GUIDE_ID ||
          currentGuideKey === NOWTRAVEL_ID ||
          currentGuideKey === ONLINE_ID
            ? null
            : currentGuideId,
        localGuideName:
          currentGuideKey === LOCAL_GUIDE_ID
            ? String(currentLocalGuideName || '').trim()
            : currentGuideKey === KAKAO_FRIEND_ID
              ? KAKAO_FRIEND_ID
              : currentGuideKey === MR_MOON_DISCOUNT_GUIDE_ID
                ? MR_MOON_CASH_DISCOUNT_ID
              : currentGuideKey === PETER_DISCOUNT_GUIDE_ID
                ? PETER_CASH_DISCOUNT_ID
              : currentGuideKey === NOWTRAVEL_ID
                ? NOWTRAVEL_ID
                : currentGuideKey === ONLINE_ID
                  ? ONLINE_ID
                  : '',
        ...checkoutPricing,
      });

      const receiptItems = currentItems.map((item) => {
        const finalPrice = checkoutItemPrice(item.unitPricePhp);
        return {
          code: item.code,
          name: item.name || item.nameKo,
          color: item.color,
          size: item.sizeDisplay || formatSizeDisplay(item.code, item.size),
          qty: item.qty,
          price: finalPrice,
        };
      });

      const rentalEntries = receiptItems
        .filter((i) => i.code === RENTAL_CODE)
        .map((i) => {
          const src = currentItems.find(
            (c) => c.code === i.code && String(c.sizeDisplay || c.size) === String(i.size)
          );
          const sig = buildRentalSig({
            soldAt: result.soldAt,
            code: i.code,
            size: i.size,
            qty: i.qty,
            unitPrice: i.price,
          });
          return {
            sig,
            rentalNo: src?.rentalNo || '',
            customerName: src?.rentalCustomerName || '',
            customerContact: src?.rentalCustomerContact || '',
          };
        });
      if (rentalEntries.length) {
        saveRentalMetaForSoldAt(result.soldAt, rentalEntries);
      }

      clearCart();
      checkoutIdRef.current = null;
      checkoutFingerprintRef.current = null;
      try { sessionStorage.removeItem('sell_pending_checkout'); } catch { /* storage unavailable */ }
      if (result && result.isOffline) {
        showToast(navigator.onLine
          ? 'Sale saved locally. Server sync started.'
          : 'Sale saved on this device. This sale will be synced when the internet connection is restored.');
      }

      // A clipboard write after async sale persistence may lose the mobile browser's
      // user-activation permission. Keep the sale flow independent of that best-effort copy.
      const saleLines = receiptItems.map((item) => formatSaleCopyLine({
        soldAt: result.soldAt,
        code: item.code,
        sizeDisplay: item.size,
        color: item.color,
        qty: item.qty,
        price: item.price * item.qty,
      }));
      copyTextToClipboard(saleLines.join('\n'))
        .then(() => {
          showToast(`Copied ${receiptItems.length} item(s) to clipboard.`);
        })
        .catch((copyError) => {
          console.error('Sale saved, but clipboard copy failed.', copyError);
        });
      navigate('/sales');
    } catch (e) {
      console.error(e);
      const {
        code: errCode,
        rawCode,
        message,
      } = normalizeAppError(e, {
        code: e?.isOffline ? 'OFFLINE_SAVE_FAILED' : 'SALE_INSERT_FAILED',
        fallbackMessage: 'The sale could not be saved. Please try again.',
      });
      showAppError({ code: errCode, rawCode, message });
    } finally {
      checkoutInFlightRef.current = false;
    }
  };

  const openLocalGuideModal = () => {
    setLocalGuideDraft(String(localGuideName || ''));
    setSelectedLocalGuideId('');
    setLocalGuideErr('');
    setLocalGuideModalOpen(true);
  };

  const handleLocalGuideSave = () => {
    // If an existing local guide was selected from the dropdown
    if (selectedLocalGuideId) {
      const existing = localGuides.find((g) => String(g.id) === selectedLocalGuideId);
      if (existing) {
        setLocalGuideName(existing.name);
        setGuideId(LOCAL_GUIDE_ID);
        setLocalGuideModalOpen(false);
        setLocalGuideErr('');
        return;
      }
    }
    // Otherwise use the typed name
    const name = String(localGuideDraft || '').trim();
    if (!name) {
      setLocalGuideErr('Please enter Local Guide name.');
      return;
    }
    setLocalGuideName(name);
    setGuideId(LOCAL_GUIDE_ID);
    setLocalGuideModalOpen(false);
    setLocalGuideErr('');
  };

  return (
    <div className="page-root">
      {/* Header */}
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="page-title">Sell</div>
            <Button type="button" variant="outline" size="sm" icon="calculator" aria-label="Calculator USD / KRW" title="Calculator USD / KRW" onClick={openCalculator} />
          </div>
          <div className="page-subtitle">scan for sale product</div>
        </div>

        <div className="page-actions gap-2">
          <BarcodeListener onCode={(nextCode) => { setEditingCartItem(null); setCode(nextCode); }} />
          <Input
            label={null}
            value={code}
            onChange={(e) => { setEditingCartItem(null); setCode(e.target.value); }}
            placeholder="Scan barcode or enter code"
            className="w-[320px] max-w-full"
          />
        </div>
      </div>

      {/* Cold Offline Guard */}
      {isOfflineNoCache && (
        <div
          style={{
            background: '#7f1d1d',
            border: '1px solid #ef4444',
            borderRadius: 12,
            padding: '20px 24px',
            margin: '0 0 16px',
            color: '#fca5a5',
            fontSize: 14,
            lineHeight: 1.6,
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 8, color: '#fee2e2' }}>
            Offline Sales Unavailable
          </div>
          This terminal has not synced product and inventory data yet. Offline sales require at
          least one successful sync while connected to the internet.
          <br />
          <strong>Connect to the internet once to initialize this terminal, then try again.</strong>
        </div>
      )}

      {/* Body: scan result + cart (row layout, stacked on mobile) */}
      <div className="stack-mobile" style={{ display: 'flex', flexDirection: 'row', gap: 16 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Card title="Scan Result">
            <ProductScanResult code={code} editingCartItem={editingCartItem} onFinishCartEdit={() => setEditingCartItem(null)} />
          </Card>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <Card title="Cart">
            {cartItems.length === 0 ? (
              <div className="text-sm text-[var(--text-muted)]">Cart is empty.</div>
            ) : (
              <div style={{ marginBottom: 16 }}>
                <DataTable
                  columns={[
                    { key: 'name', header: 'Item' },
                    { key: 'size', header: 'Size' },
                    { key: 'color', header: 'Color' },
                    {
                      key: 'qty',
                      header: 'Qty',
                      className: 'text-right',
                      tdClassName: 'text-right',
                    },
                    {
                      key: 'amount',
                      header: 'Amount',
                      className: 'text-right',
                      tdClassName: 'text-right',
                    },
                    {
                      key: 'action',
                      header: 'Action',
                      className: 'text-center',
                      tdClassName: 'text-center',
                    },
                  ]}
                  rows={cartItems.map((item, idx) => {
                    const isFree = item.unitPricePhp === 0;
                    const isRental = item.code === RENTAL_CODE;
                    const rentalLabel = formatRentalLabel({
                      rentalNo: item.rentalNo,
                      customerName: item.rentalCustomerName,
                      customerContact: item.rentalCustomerContact,
                    });
                    return {
                      id: `${item.code}-${item.size}-${idx}`,
                      name: (
                        <div style={{ display: 'grid', gap: 8 }}>
                          <div className="flex items-center gap-2">
                            <span>{item.nameKo || item.code}</span>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                togglePromo(item.code, item.size);
                              }}
                              className="heart-toggle-btn"
                              style={{
                                margin: '0 5px',
                                background: 'transparent',
                                border: 'none',
                                padding: 0,
                                lineHeight: 1,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                              title="Toggle Free Gift"
                            >
                              <span
                                style={{
                                  color: isFree ? 'var(--gold-soft)' : '#ef4444',
                                  lineHeight: 0,
                                }}
                              >
                                <svg
                                  width="16"
                                  height="16"
                                  viewBox="0 0 24 24"
                                  fill="currentColor"
                                  aria-hidden="true"
                                  focusable="false"
                                  style={{ display: 'block' }}
                                >
                                  <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                                </svg>
                              </span>
                            </button>
                          </div>

                          {isRental ? (
                            <div
                              style={{ display: 'grid', gridTemplateColumns: '88px 1fr', gap: 8 }}
                            >
                              <select
                                className="select-gold"
                                value={item.rentalNo || ''}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  setRentalInfo(item.code, item.size, { rentalNo: e.target.value });
                                }}
                                style={{
                                  width: '100%',
                                  padding: '6px 8px',
                                  borderRadius: 8,
                                  fontSize: 12,
                                }}
                              >
                                <option value="">Rental #</option>
                                {[1, 2, 3, 4, 5, 6].map((n) => (
                                  <option key={n} value={String(n)}>
                                    #{n}
                                  </option>
                                ))}
                              </select>
                              <input
                                className="input-field"
                                value={item.rentalCustomerName || ''}
                                placeholder="Customer name"
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  setRentalInfo(item.code, item.size, {
                                    rentalCustomerName: e.target.value,
                                  });
                                }}
                                style={{ height: 30, padding: '0 10px', borderRadius: 10 }}
                              />
                              <div />
                              <input
                                className="input-field"
                                value={item.rentalCustomerContact || ''}
                                placeholder="Contact"
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  setRentalInfo(item.code, item.size, {
                                    rentalCustomerContact: e.target.value,
                                  });
                                }}
                                style={{ height: 30, padding: '0 10px', borderRadius: 10 }}
                              />
                              {rentalLabel ? (
                                <>
                                  <div />
                                  <div
                                    style={{
                                      color: 'var(--gold-soft)',
                                      fontSize: 12,
                                      fontWeight: 700,
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                    title={rentalLabel}
                                  >
                                    {rentalLabel}
                                  </div>
                                </>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ),
                      size: item.sizeDisplay || formatSizeDisplay(item.code, item.size),
                      color: item.color || (String(item.code || '').split('-')[3]?.toUpperCase() === 'MX' && !hasNoMixColorSelection(item.code) ? 'Check color' : '—'),
                      qty: (() => {
                        const codeKey = String(item.code || '').trim();
                        const sizeKey = String(item.size || 'Free').trim() || 'Free';
                        const baseStock = stockMap.get(codeKey)?.get(sizeKey) ?? 0;
                        const maxQty = Math.max(item.qty, baseStock);
                        if (maxQty <= 1) return item.qty;
                        return (
                          <select
                            value={item.qty}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              e.stopPropagation();
                              const v = Number(e.target.value);
                              if (v >= 1 && v <= baseStock) {
                                setQty(item.code, item.size, v);
                              }
                            }}
                            style={{
                              padding: '2px 4px',
                              borderRadius: 6,
                              fontSize: 13,
                              border: '1px solid #2a2a35',
                              background: '#0b0b10',
                              color: '#fff',
                              textAlign: 'center',
                            }}
                          >
                            {Array.from({ length: maxQty }, (_, i) => i + 1).map((n) => (
                              <option key={n} value={n} disabled={n > baseStock}>
                                {n}
                              </option>
                            ))}
                          </select>
                        );
                      })(),
                      amount: (() => {
                        const originalUnit = Number(item.unitPricePhp || 0);
                        const finalUnit = calculateItemPrice(originalUnit);
                        const isDiscounted = finalUnit !== originalUnit;
                        const finalAmount = finalUnit * item.qty;

                        if (isDiscounted) {
                          return (
                            <span style={{ color: '#ef4444', fontWeight: 'bold' }}>
                              {convertForDisplay(finalAmount)} {paymentCurrency}
                            </span>
                          );
                        }
                        return `${convertForDisplay(finalAmount)} ${paymentCurrency}`;
                      })(),
                      action: (
                        <Button
                          variant="danger"
                          size="sm"
                          icon="trash"
                          iconSize={14}
                          onClick={(e) => {
                            e.stopPropagation();
                            removeItem(item.code, item.size);
                          }}
                          className="icon-only"
                          style={{ width: 28, height: 28, padding: 0 }}
                        />
                      ),
                    };
                  })}
                  onRowClick={(row) => {
                    const item = cartItems.find((cartItem, idx) => `${cartItem.code}-${cartItem.size}-${idx}` === row.id);
                    if (!item) return;
                    setEditingCartItem(item);
                    setCode(item.code);
                  }}
                  getRowProps={(row) => ({
                    className: editingCartItem && row.id === `${editingCartItem.code}-${editingCartItem.size}-${cartItems.indexOf(editingCartItem)}` ? 'bg-amber-900/20' : '',
                    title: 'Click to edit this cart item',
                  })}
                />
              </div>
            )}

            {cartItems.length > 0 && (
              <div className="mt-4" style={{ paddingBottom: 8 }}>
                <div className="mb-2 px-1" style={{ display: 'flex', alignItems: 'end', flexWrap: 'wrap', gap: 12 }}>
                  <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                  <label className="text-xs font-semibold text-gray-500 mb-1 block">Guide</label>
                  <select
                    className="w-full border rounded px-2 py-1.5 text-sm"
                    value={guideId || ''}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (!v) {
                        setGuideId(null);
                        setLocalGuideName('');
                        return;
                      }
                      if (v === KAKAO_FRIEND_ID) {
                        setGuideId(KAKAO_FRIEND_ID);
                        setLocalGuideName('');
                        return;
                      }
                      if (v === NOWTRAVEL_ID) {
                        setGuideId(NOWTRAVEL_ID);
                        setLocalGuideName('');
                        return;
                      }
                      if (v === ONLINE_ID) {
                        setGuideId(ONLINE_ID);
                        setLocalGuideName('');
                        return;
                      }
                      if (v === LOCAL_GUIDE_ID) {
                        openLocalGuideModal();
                        return;
                      }
                      setGuideId(v);
                      setLocalGuideName('');
                    }}
                    style={{ borderColor: 'var(--border-soft)' }}
                  >
                    {guideOptions.map((option) => (
                      <option
                        key={option.value || '__NO_GUIDE__'}
                        value={option.value}
                        style={option.style || undefined}
                      >
                        {option.label}
                      </option>
                    ))}
                  </select>
                  </div>
                  <div role="radiogroup" aria-label="Payment currency" style={{ display: 'flex', gap: 6, flex: '0 0 auto' }}>
                    {['PHP', 'USD', 'KRW'].map((currency) => (
                      <Button
                        key={currency}
                        type="button"
                        role="radio"
                        aria-checked={paymentCurrency === currency}
                        variant={paymentCurrency === currency ? 'primary' : 'outline'}
                        size="sm"
                        disabled={isCheckoutPending}
                        onClick={() => setPaymentCurrency(currency)}
                      >
                        {currency}
                      </Button>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                    alignItems: 'center',
                    gap: 12,
                    marginTop: 8,
                    paddingLeft: 16,
                    paddingRight: 16,
                    paddingBottom: 4,
                  }}
                >
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full whitespace-nowrap"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    onClick={clearCart}
                  >
                    Clear
                  </Button>
                  <span
                    className="text-sm"
                    style={{
                      padding: '6px 12px',
                      borderRadius: 999,
                      background: '#141420',
                      border: '1px solid var(--border-soft)',
                      color: 'var(--text-main)',
                      fontWeight: 600,
                      fontSize: 15,
                      minWidth: 0,
                      textAlign: 'center',
                      whiteSpace: 'normal',
                      overflowWrap: 'normal',
                      wordBreak: 'normal',
                      lineHeight: 1.35,
                    }}
                  >
                    <span style={{ display: 'block', whiteSpace: 'nowrap' }}>
                      Total <span style={{ color: 'var(--gold-soft)', fontWeight: 700 }}>{totalQty}</span> items
                    </span>
                    <span style={{ display: 'block', whiteSpace: 'nowrap', color: 'var(--gold-soft)', fontWeight: 700 }}>
                      {paymentCurrency !== 'PHP' && !(selectedRate > 0) ? '—' : displayPaymentTotal.toLocaleString('en-US')} {paymentCurrency}
                    </span>
                  </span>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                      minWidth: 0,
                    }}
                  >
                    {isCheckoutPending && (
                      <div
                        className="text-xs"
                        style={{
                          color: '#b45309',
                          textAlign: 'center',
                          fontWeight: 600,
                          overflowWrap: 'anywhere',
                        }}
                      >
                        Do not close this page while the sale is being saved.
                      </div>
                    )}
                    {hasUnchangedMixColor && <div role="alert" style={{ color: '#ef4444', fontWeight: 700, fontSize: 12 }}>Check color</div>}
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={hasUnchangedMixColor || isCheckoutPending}
                      className="w-full whitespace-nowrap"
                      style={{ width: '100%', minWidth: 0, boxSizing: 'border-box', transform: hasUnchangedMixColor ? 'none' : undefined }}
                      onClick={handleCheckout}
                    >
                      {isCheckoutPending ? 'Processing sale...' : 'Payment'}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </Card>
        </div>
      </div>
      <Modal
        open={calculatorOpen}
        onClose={() => { if (calculatorRoute) navigate('/sell'); else setCalculatorOpen(false); }}
        title="Calculator USD / KRW"
        size="content"
        footer={null}
        closeOnOverlayClick
        autoFocusFirst={!calculatorMobile}
        containerStyle={calculatorMobile
          ? { width: '90vw', maxWidth: 360, maxHeight: '90dvh', overflow: 'hidden' }
          : { width: 360, maxWidth: 'calc(100vw - 24px)', maxHeight: 'calc(100dvh - 24px)', overflowY: 'auto' }}
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <Input
            label="PHP"
            type={calculatorMobile ? 'number' : 'text'}
            inputMode="decimal"
            value={calculatorMobile ? calculatorPhp : formatCalculatorInput(calculatorPhp)}
            onChange={(e) => {
              const next = e.target.value.replace(/,/g, '');
              if (next === '' || /^\d{0,9}(?:\.\d{0,2})?$/.test(next)) handlePhpChange(next);
            }}
            placeholder="Enter PHP to convert to USD / KRW"
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div className="page-card" style={{ padding: 12, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'end', justifyContent: 'space-between', gap: 4, marginBottom: 6 }}>
                <span className="text-sm" style={{ color: 'var(--text-muted)' }}>KRW 원</span>
                <Button type="button" variant="ghost" size="sm" icon="edit" aria-label="Edit KRW rate" onClick={() => toggleCalculatorRateEditor('krw')} style={{ padding: '2px 6px', minWidth: 0 }} />
              </div>
              <Input
                label={null}
                type={calculatorMobile ? 'number' : 'text'}
                inputMode="decimal"
                value={calculatorMobile ? calculatorKrwInput : formatCalculatorInput(calculatorKrwInput)}
                onChange={(e) => {
                  const next = e.target.value.replace(/,/g, '');
                  if (next === '' || /^\d+$/.test(next)) handleKrwInputChange(next);
                }}
                placeholder="원"
              />
              {calculatorRateEditor === 'krw' && (
                <div style={{ display: 'flex', alignItems: 'end', gap: 4, marginTop: 8 }}>
                  <Input label="1 PHP = KRW" type={calculatorMobile ? 'number' : 'text'} inputMode="decimal" value={calculatorMobile ? calculatorRateDraft : formatCalculatorInput(calculatorRateDraft)} onChange={(e) => { const next = e.target.value.replace(/,/g, ''); if (/^\d{0,9}(?:\.\d{0,6})?$/.test(next)) setCalculatorRateDraft(next); }} onKeyDown={(e) => { if (e.key === 'Enter') applyCalculatorRate('krw'); }} containerStyle={{ flex: 1, minWidth: 0 }} />
                  <Button type="button" variant="primary" size="sm" icon="check" aria-label="KRW 환율 적용" onClick={() => applyCalculatorRate('krw')} style={{ width: 32, height: 32, minWidth: 32, padding: 0 }} />
                </div>
              )}
            </div>
            <div className="page-card" style={{ padding: 12, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'end', justifyContent: 'space-between', gap: 4, marginBottom: 6 }}>
                <span className="text-sm" style={{ color: 'var(--text-muted)' }}>USD 달러</span>
                <Button type="button" variant="ghost" size="sm" icon="edit" aria-label="Edit USD rate" onClick={() => toggleCalculatorRateEditor('usd')} style={{ padding: '2px 6px', minWidth: 0 }} />
              </div>
              <Input
                label={null}
                type={calculatorMobile ? 'number' : 'text'}
                inputMode="decimal"
                value={calculatorMobile ? calculatorUsdInput : formatCalculatorInput(calculatorUsdInput)}
                onChange={(e) => {
                  const next = e.target.value.replace(/,/g, '');
                  if (next === '' || /^\d+$/.test(next)) handleUsdInputChange(next);
                }}
                placeholder="$"
              />
              {calculatorRateEditor === 'usd' && (
                <div style={{ display: 'flex', alignItems: 'end', gap: 4, marginTop: 8 }}>
                  <Input label="1 USD = PHP" type={calculatorMobile ? 'number' : 'text'} inputMode="decimal" value={calculatorMobile ? calculatorRateDraft : formatCalculatorInput(calculatorRateDraft)} onChange={(e) => { const next = e.target.value.replace(/,/g, ''); if (/^\d{0,9}(?:\.\d{0,6})?$/.test(next)) setCalculatorRateDraft(next); }} onKeyDown={(e) => { if (e.key === 'Enter') applyCalculatorRate('usd'); }} containerStyle={{ flex: 1, minWidth: 0 }} />
                  <Button type="button" variant="primary" size="sm" icon="check" aria-label="USD 환율 적용" onClick={() => applyCalculatorRate('usd')} style={{ width: 32, height: 32, minWidth: 32, padding: 0 }} />
                </div>
              )}
            </div>
          </div>
          {!calculatorMobile && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gridTemplateRows: 'repeat(4, minmax(0, 1fr))', gap: 4, minHeight: 0 }}>
            {['7', '8', '9', '4', '5', '6', '1', '2', '3', 'C', '0', '⌫'].map((key) => (
              <Button key={key} type="button" variant={key === 'C' || key === '⌫' ? 'outline' : 'primary'} size="md" onClick={() => pressCalculatorKey(key)} style={{ width: '100%', height: calculatorMobile ? '100%' : 44, minHeight: 0, borderRadius: 4, boxShadow: 'none', transform: 'none' }}>
                {key}
              </Button>
            ))}
          </div>}
        </div>
      </Modal>
      <Modal
        open={localGuideModalOpen}
        onClose={() => {
          setLocalGuideModalOpen(false);
          setLocalGuideErr('');
        }}
        title="Local Guide"
        size="content"
        footer={
          <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
            <Button
              variant="outline"
              onClick={() => {
                setLocalGuideModalOpen(false);
                setLocalGuideErr('');
              }}
              style={{ width: 100 }}
            >
              Cancel
            </Button>
            <Button variant="primary" onClick={handleLocalGuideSave} style={{ width: 120 }}>
              Save
            </Button>
          </div>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          {/* Existing local guide Select */}
          {localGuides.length > 0 && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Select Existing Local Guide
              </label>
              <select
                className="w-full border rounded px-2 py-1.5 text-sm"
                value={selectedLocalGuideId}
                onChange={(e) => {
                  const v = e.target.value;
                  setSelectedLocalGuideId(v);
                  if (v) {
                    // Auto-fill the name field
                    const existing = localGuides.find((g) => String(g.id) === v);
                    if (existing) setLocalGuideDraft(existing.name);
                  }
                }}
                style={{ borderColor: 'var(--border-soft)' }}
              >
                <option value="">Select Existing Local Guide</option>
                {localGuides.map((g) => (
                  <option key={g.id} value={String(g.id)}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Manual name input */}
          <Input
            label="Local Guide Name"
            value={localGuideDraft}
            onChange={(e) => {
              setLocalGuideDraft(e.target.value);
              // Clear selection if user types manually
              if (selectedLocalGuideId) setSelectedLocalGuideId('');
            }}
            placeholder="Enter name"
            maxLength={50}
            error={localGuideErr || undefined}
          />
        </div>
      </Modal>
    </div>
  );
}
