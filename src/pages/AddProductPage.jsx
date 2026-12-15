import { useEffect, useState, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import FormSection from '../components/common/FormSection';
import ColorTileGrid from '../components/sales/ColorTileGrid';
import Input from '../components/common/Input';
import Select from '../components/common/Select';
import { useCodeParts } from '../features/codes/codeHooks';
import {
  useUpdateInventoryMutation,
  useUpsertProductMutation,
} from '../features/products/productHooks';
import {
  useCreateExpenseMutation,
  useExpenseCategories,
} from '../features/expenses/expensesHooks';
import { getNextProductNo, getNextSerialForPrefix, isProductCodeExists } from '../features/products/productApi';
import { generateProductCode } from '../utils/codeGenerator';
import { getSizeOptionsByCode, formatSizeDisplay } from '../utils/sizeMapper';
import { useToast } from '../context/ToastContext';
import { normalizeAppError } from '../utils/errorHandler';
import { useAdminStore } from '../store/adminStore';

function toInputDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function copyTextToClipboard(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  }
}

export default function AddProductPage() {
  const navigate = useNavigate();
  const { showToast, showToastTyped } = useToast();
  const isAdmin = useAdminStore((s) => s.isAuthorized());
  const openLoginModal = useAdminStore((s) => s.openLoginModal);

  // Fetch code parts from Supabase (or Dexie fallback)
  const { data: allCodeParts = [] } = useCodeParts();
  const restoredRef = useRef(false);

  const [category, setCategory] = useState('');
  const [kind, setKind] = useState('');
  const [type, setType] = useState('');
  const [brand, setBrand] = useState('');
  const [color, setColor] = useState('');
  const [mixColorCount, setMixColorCount] = useState(1);
  const [mixColors, setMixColors] = useState([]);
  const [serial, setSerial] = useState('01');
  const [productNo, setProductNo] = useState('');

  const [nameKo, setNameKo] = useState('');
  const [priceCny, setPriceCny] = useState('');
  const [salePricePhp, setSalePricePhp] = useState('');
  const [salePriceManual, setSalePriceManual] = useState(false);

  const [codePreview, setCodePreview] = useState('');
  const [duplicate, setDuplicate] = useState(false);
  const [checking, setChecking] = useState(false);

  const { mutateAsync: saveProduct, isPending } = useUpsertProductMutation();
  const { mutateAsync: updateInv } = useUpdateInventoryMutation();
  const { mutateAsync: createExpense, isPending: isExpensePending } = useCreateExpenseMutation();
  const { data: expenseCategories = [] } = useExpenseCategories();

  const categoryOptions = allCodeParts
    .filter((p) => p.group === 'category')
    .sort((a, b) => (a.label || '').localeCompare(b.label || ''));
  const kindOptions = allCodeParts
    .filter((p) => p.group === 'kind')
    .sort((a, b) => (a.label || '').localeCompare(b.label || ''));
  const typeOptions = allCodeParts
    .filter((p) => p.group === 'type')
    .sort((a, b) => (a.label || '').localeCompare(b.label || ''));
  const brandOptions = allCodeParts
    .filter((p) => p.group === 'brand')
    .sort((a, b) => (a.label || '').localeCompare(b.label || ''));
  const colorOptions = allCodeParts
    .filter((p) => p.group === 'color')
    .sort((a, b) => (a.label || '').localeCompare(b.label || ''));
  const isMix = colorOptions.find((item) => item.code === color)?.label?.toLowerCase() === 'mix' || color === 'MX';

  const sizeOptions = useMemo(() => getSizeOptionsByCode(codePreview), [codePreview]);

  const [sizeInputs, setSizeInputs] = useState({});

  // Reset sizeInputs when codePreview changes (prefix may change)
  useEffect(() => {
    setSizeInputs((prev) => {
      const next = {};
      for (const opt of sizeOptions) {
        next[opt.key] = prev[opt.key] ?? '';
      }
      return next;
    });
  }, [sizeOptions]);

  async function refreshProductNo() {
    try {
      const next = await getNextProductNo();
      setProductNo(String(Number(next) || ''));
    } catch {
      setProductNo('');
    }
  }

  useEffect(() => {
    refreshProductNo();
  }, []);

  function getLabel(group, code) {
    const found = allCodeParts.find((p) => p.group === group && p.code === code);
    return (found?.label || found?.labelKo || code || '').trim();
  }

  /** Resolve a stored value (which may be label or code) to the canonical code_part code. */
  function canonicalCode(group, value) {
    const v = String(value || '').trim();
    if (!v) return '';
    // 1) Already a valid code?
    const byCode = allCodeParts.find((p) => p.group === group && p.code === v);
    if (byCode) return byCode.code;
    // 2) Match by label (case-insensitive) — handles legacy label-as-code stores
    const byLabel = allCodeParts.find(
      (p) => p.group === group && String(p.label || '').toLowerCase() === v.toLowerCase()
    );
    if (byLabel) return byLabel.code;
    return v; // unknown — pass through to preserve existing behavior
  }

  function ceilToUnit(value, unit) {
    const v = Number(value);
    const u = Number(unit);
    if (!Number.isFinite(v) || !Number.isFinite(u) || u <= 0) return 0;
    return Math.ceil(v / u) * u;
  }

  const cnyValue = String(priceCny ?? '').trim();
  const cnyNumber = Number(cnyValue);
  const computedKrwPrice =
    cnyValue === '' ? '' : String(Math.round((Number.isFinite(cnyNumber) ? cnyNumber : 0) * 220));
  const computedP1PricePhp =
    computedKrwPrice === ''
      ? ''
      : String(Math.round(Number(computedKrwPrice) / 25));
  const computedP2PricePhp =
    computedKrwPrice === ''
      ? ''
      : String(ceilToUnit((Number(computedKrwPrice) * 2) / 25, 100));
  const computedP3PricePhp =
    computedKrwPrice === ''
      ? ''
      : String(ceilToUnit((Number(computedKrwPrice) * 3) / 25, 100));

  const effectiveSalePricePhp = salePriceManual ? salePricePhp : computedP3PricePhp;
  const p1PriceForDb = computedP1PricePhp;
  const p3PriceForDb = computedP3PricePhp;
  const totalQty = Object.values(sizeInputs).reduce((sum, v) => sum + (Number(v || 0) || 0), 0);
  const expenseAmountKrw = (Number(priceCny || 0) || 0) * totalQty * 223;

  async function recomputeCode(next = {}) {
    // Canonicalize: resolve labels to codes (handles legacy localStorage stores)
    const c = canonicalCode('category', next.category ?? category);
    const g = canonicalCode('kind', next.kind ?? kind);
    const t = canonicalCode('type', next.type ?? type);
    const b = canonicalCode('brand', next.brand ?? brand);
    const k = canonicalCode('color', next.color ?? color);

    if (!(c && g && t && b && k)) {
      setCodePreview('');
      setDuplicate(false);
      return;
    }

    const prefix = `${c}${g}-${t}-${b}-${k}`;

    let nextSerial = serial;
    try {
      setChecking(true);
      nextSerial = await getNextSerialForPrefix(prefix);
      setSerial(nextSerial);
    } finally {
      setChecking(false);
    }

    const preview = generateProductCode({
      category1: c,
      category2: g,
      type: t,
      brand: b,
      color: k,
      serial: nextSerial,
    });
    setCodePreview(preview);

    const exists = preview ? await isProductCodeExists(preview) : false;
    setDuplicate(exists);

    const name = `${getLabel('category', c)}-${getLabel('kind', g)}-${getLabel(
      'brand',
      b
    )}-${getLabel('color', k)}-${nextSerial}`;
    setNameKo(name);
  }

  useEffect(() => {
    if (allCodeParts.length > 0 && !restoredRef.current) {
      restoredRef.current = true;
      try {
        const saved = localStorage.getItem('royal_golf_last_selection');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.category || parsed.kind || parsed.type || parsed.brand || parsed.color) {
            setCategory(parsed.category || '');
            setKind(parsed.kind || '');
            setType(parsed.type || '');
            setBrand(parsed.brand || '');
            setColor(parsed.color || '');

            recomputeCode({
              category: parsed.category,
              kind: parsed.kind,
              type: parsed.type,
              brand: parsed.brand,
              color: parsed.color,
            });
          }
        }
      } catch {
        // ignore
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allCodeParts]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!isAdmin) {
      openLoginModal();
      showToast('Admin required.');
      return;
    }
    if (!codePreview) {
      showToast('Code not generated. Please select all options.');
      return;
    }
    if (duplicate) {
      showToast('Code already exists. Please change options.');
      return;
    }
    if (!nameKo.trim()) {
      showToast('Please enter product name.');
      return;
    }
    if (isMix && mixColors.length !== mixColorCount) {
      showToast(`Select ${mixColorCount} Mix colors.`);
      return;
    }

    const changes = Object.fromEntries(
      Object.entries(sizeInputs).map(([k, v]) => [k, Number(v || 0) || 0])
    );
    const payload = {
      code: codePreview,
      nameKo: nameKo.trim(),
      priceCny: Number(priceCny || 0) || 0,
      salePricePhp: Number(effectiveSalePricePhp || 0) || 0,
      qty: totalQty,
      mixColors: isMix ? mixColors : [],
      kprice: Number(computedKrwPrice || 0) || 0,
      cprice: Number(priceCny || 0) || 0,
      p1price: Number(p1PriceForDb || 0) || 0,
      p2price: Number(computedP2PricePhp || 0) || 0,
      p3price: Number(p3PriceForDb || 0) || 0,
    };
    const noValue = Number(productNo) || 0;
    if (noValue > 0) payload.no = noValue;

    try {
      const savedCode = await saveProduct(payload);

      // Save last selection for consecutive adds
      localStorage.setItem('royal_golf_last_selection', JSON.stringify({
        category,
        kind,
        type,
        brand,
        color,
      }));

      await updateInv({ code: savedCode, changes });
      const copied = await copyTextToClipboard(savedCode);

      setPriceCny('');
      setSalePricePhp('');
      setSalePriceManual(false);
      setSizeInputs(() => {
        const next = {};
        for (const opt of sizeOptions) {
          next[opt.key] = '';
        }
        return next;
      });
      setMixColors([]);

      await refreshProductNo();
      await recomputeCode({});

      showToast(copied ? `Saved and copied: ${savedCode}` : `Saved: ${savedCode}`);
    } catch (err) {
      const msg = String(err?.message || err);
      if (msg === 'ADMIN_REQUIRED') {
        openLoginModal();
        showToast('Admin required.');
        return;
      }
      showToastTyped(normalizeAppError(err, {
        code: 'PRODUCT_CREATE_FAILED',
        fallbackMessage: 'Product could not be created.',
      }));
    }
  }

  function handleRecalcClick() {
    // 현재 state 기준으로 다시 계산
    refreshProductNo();
    recomputeCode({});
  }

  async function handleAddExpense() {
    if (!isAdmin) {
      openLoginModal();
      showToast('Admin required.');
      return;
    }
    if (!codePreview) {
      showToast('Code not generated. Please select all options.');
      return;
    }
    if (totalQty <= 0) {
      showToast('Quantity must be greater than 0.');
      return;
    }
    const category = (expenseCategories || []).find((c) => String(c?.name || '').includes('의류'));
    if (!category?.id) {
      showToast('Expense category "의류 사입비" not found.');
      return;
    }

    try {
      await createExpense({
        category_id: Number(category.id),
        title: codePreview,
        amount_krw: expenseAmountKrw,
        amount_php: 0,
        amount_cny: 0,
        method: 'bankTranse',
        expense_date: toInputDate(new Date()),
        note: '',
      });
      showToast(`Expense added: ${codePreview}`);
    } catch (err) {
      const msg = String(err?.message || err || '');
      if (msg === 'ADMIN_REQUIRED') {
        openLoginModal();
        showToast('Admin required.');
        return;
      }
      showToastTyped(normalizeAppError(err, {
        code: 'EXPENSE_CREATE_FAILED',
        fallbackMessage: 'Expense could not be added.',
      }));
    }
  }

  return (
    <div className="page-root">
      <div className="page-header">
        <div>
          <div className="page-title">Add Product</div>
          <div className="page-subtitle">
            Auto code generation and duplicate check based on Supabase code-parts
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="page-form">
        <div
          className="stack-mobile"
          style={{
            display: 'flex',
            flexDirection: 'row',
            gap: 16,
            width: '100%',
            minHeight: 0,
            flexWrap: 'nowrap',
            alignItems: 'stretch',
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <Card
              title="Code Setup"
              subtitle="Selecting Category/Kind/Type/Brand/Color generates code automatically."
            >
              <FormSection columns={3}>
                <div style={{ marginBottom: 8 }}>
                  <Select
                    label="Category"
                    value={category}
                    onChange={(e) => {
                      setCategory(e.target.value);
                      recomputeCode({ category: e.target.value });
                    }}
                  >
                    <option value="">Select</option>
                    {categoryOptions.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div style={{ marginBottom: 8 }}>
                  <Select
                    label="Kind"
                    value={kind}
                    onChange={(e) => {
                      setKind(e.target.value);
                      recomputeCode({ kind: e.target.value });
                    }}
                  >
                    <option value="">Select</option>
                    {kindOptions.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div style={{ marginBottom: 8 }}>
                  <Select
                    label="Type"
                    value={type}
                    onChange={(e) => {
                      setType(e.target.value);
                      recomputeCode({ type: e.target.value });
                    }}
                  >
                    <option value="">Select</option>
                    {typeOptions.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </FormSection>

              <FormSection columns={2}>
                <div style={{ marginBottom: 8 }}>
                  <Select
                    label="Brand"
                    value={brand}
                    onChange={(e) => {
                      setBrand(e.target.value);
                      recomputeCode({ brand: e.target.value });
                    }}
                  >
                    <option value="">Select</option>
                    {brandOptions.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div style={{ marginBottom: 8 }}>
                  <Select
                    label="Color"
                    value={color}
                    onChange={(e) => {
                      setColor(e.target.value);
                      setMixColors([]);
                      recomputeCode({ color: e.target.value });
                    }}
                  >
                    <option value="">Select</option>
                    {colorOptions.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </FormSection>

              <FormSection columns={2}>
                <Input label="Serial" value={serial} readOnly />
                <Input label="Product No" value={productNo} readOnly />
                <div
                  className={`code-box ${duplicate ? 'code-box-error' : 'code-box-ok'}`}
                  style={{ gridColumn: '1 / -1' }}
                >
                  Code: {codePreview || '-'}
                </div>
              </FormSection>

              <div style={{ marginTop: 5 }}>
                <div style={{ display: 'flex', justifyContent: 'center' }}>
                  <Button type="button" variant="outline" size="sm" onClick={handleRecalcClick}>
                    Recalculate Code
                  </Button>
                </div>
                {checking && (
                  <div className="muted" style={{ marginTop: 6 }}>
                    Checking duplicates and calculating serial…
                  </div>
                )}
                {codePreview && !checking && (
                  <div
                    className={`muted ${duplicate ? 'code-status-error' : 'code-status-ok'}`}
                    style={{ marginTop: 6 }}
                  >
                    {duplicate ? 'Code already exists.' : 'Code is available.'}
                  </div>
                )}
              </div>
            </Card>
          </div>

          <div style={{ flex: 2, minWidth: 0 }}>
            {/* 카드 2 : 가격 / 수량 */}
            <Card title="Price & Inventory">
              <FormSection columns={2}>
                <div style={{ flex: 1 }}>
                  <Input
                    label="Cost (CNY)"
                    type="number"
                    value={priceCny}
                    onChange={(e) => {
                      setPriceCny(e.target.value);
                    }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <Input
                    label="KRW Price"
                    type="number"
                    value={computedKrwPrice}
                    readOnly
                  />
                </div>
              </FormSection>

              <FormSection columns={3}>
                <div style={{ flex: 1 }}>
                  <Input
                    label="P1 Price"
                    type="number"
                    value={computedP1PricePhp}
                    readOnly
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <Input
                    label="P2 Price"
                    type="number"
                    value={computedP2PricePhp}
                    readOnly
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <Input
                    label="P3 Price"
                    type="number"
                    value={computedP3PricePhp}
                    readOnly
                  />
                </div>
              </FormSection>

              <FormSection columns={2}>
                <div style={{ flex: 1 }}>
                  <Input
                    label="Sale Price (PHP)"
                    type="number"
                    value={effectiveSalePricePhp}
                    readOnly={!salePriceManual}
                    onChange={(e) => setSalePricePhp(e.target.value)}
                  />
                  <div style={{ marginTop: 6, display: 'flex', justifyContent: 'flex-end' }}>
                    <Button
                      type="button"
                      variant={salePriceManual ? 'primary' : 'outline'}
                      size="sm"
                      onClick={() => {
                        setSalePriceManual((v) => {
                          const next = !v;
                          if (next) setSalePricePhp((prev) => (String(prev ?? '').trim() ? prev : computedP3PricePhp));
                          return next;
                        });
                      }}
                    >
                      {salePriceManual ? 'Manual' : 'Auto'}
                    </Button>
                  </div>
                </div>
                <div style={{ flex: 1 }}>
                  <Input
                    label="Product Name"
                    value={nameKo}
                    onChange={(e) => setNameKo(e.target.value)}
                  />
                </div>
              </FormSection>

              <FormSection title="" columns={7}>
                {sizeOptions.map((opt) => (
                  <div key={opt.key}>
                    <Input
                      className="size-label"
                      label={formatSizeDisplay(codePreview, opt.key)}
                      type="number"
                      min={0}
                      value={sizeInputs[opt.key] ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const num = Number(raw);
                        const next = raw === '' ? '' : Math.max(0, Number.isNaN(num) ? 0 : num);
                        setSizeInputs((prev) => ({ ...prev, [opt.key]: next }));
                      }}
                    />
                  </div>
                ))}
              </FormSection>
              {isMix && (
                <div style={{ marginTop: 12, marginBottom: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold-soft)', marginBottom: 7 }}>
                    Mix colors · {mixColors.length}/{mixColorCount} selected
                  </div>
                  <div role="group" aria-label="Number of Mix colors" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                    {[1, 2, 3, 4, 5, 6, 7].map((count) => (
                      <Button
                        key={count}
                        type="button"
                        variant={mixColorCount === count ? 'primary' : 'outline'}
                        size="sm"
                        aria-pressed={mixColorCount === count}
                        onClick={() => {
                          setMixColorCount(count);
                          setMixColors((current) => current.slice(0, count));
                        }}
                        style={{ minWidth: 38, padding: '4px 10px' }}
                      >
                        {count}
                      </Button>
                    ))}
                  </div>
                  <ColorTileGrid
                    colors={colorOptions.filter((item) => item.label?.toLowerCase() !== 'mix')}
                    sortAlphabetically
                    selectedColors={mixColors}
                    maxSelections={mixColorCount}
                    compact
                    onToggle={(label) => setMixColors((current) => current.includes(label)
                      ? current.filter((value) => value !== label)
                      : current.length < mixColorCount ? [...current, label] : current)}
                  />
                </div>
              )}
              <div style={{ flex: 1 }} />
              <div
                style={{
                  marginTop: 12,
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: 10,
                  alignItems: 'stretch',
                }}
              >
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  onClick={() => navigate('/inventory')}
                  style={{ width: '100%' }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={isExpensePending || !codePreview || totalQty <= 0}
                  onClick={handleAddExpense}
                  style={{ width: '100%' }}
                >
                  {isExpensePending ? 'Adding Expense...' : 'Add Expense'}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={isPending || !codePreview || duplicate}
                  style={{ width: '100%' }}
                >
                  Save
                </Button>
              </div>
            </Card>
          </div>
        </div>
      </form>
    </div>
  );
}
