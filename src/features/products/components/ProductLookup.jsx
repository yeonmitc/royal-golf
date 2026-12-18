import { useMemo, useState, useEffect, useRef } from 'react';
import BarcodeListener from '../../../components/common/BarcodeListener';
import Button from '../../../components/common/Button';
import ColorTileGrid from '../../../components/sales/ColorTileGrid';
import { colorValue, useColorPalette } from '../../colors/colorPalette';
import Input from '../../../components/common/Input';
import codePartsSeed from '../../../db/seed/seed-code-parts.json';
import { useCodeParts } from '../../codes/codeHooks';
import {
  useProductWithInventory,
  useUpdateInventoryMutation,
  useToggleSlimFixMutation,
  useUpsertProductMutation,
  useUpdateProductMixColorsMutation,
  useRenameProductCodeMutation,
  useUploadProductPhotoMutation,
  useDeleteProductPhotoMutation,
} from '../productHooks';
import { useToast } from '../../../context/ToastContext';
import { useAdminStore } from '../../../store/adminStore';
import { normalizeAppError } from '../../../utils/errorHandler';
import { validateProductCode, isProductCodeExists } from '../productApi';
import { getSizeOptionsByCode } from '../../../utils/sizeMapper';
import ProductPhoto from './ProductPhoto';
import { hasNoMixColorSelection } from '../mixColorRules';

const SLIM_SIZE_TARGET = { M: 'S', L: 'M', XL: 'L', '2XL': 'XL', '3XL': '2XL', '4XL': '3XL', '5XL': '4XL' };

export default function ProductLookup({
  code,
  onCodeChange,
  autoEdit = false,
  showEditToggle = true,
  onSaved,
  codeInputReadOnly = true,
  editMode,
  onEditToggle,
}) {
  const { data: prod, refetch } = useProductWithInventory(code);
  const palette = useColorPalette();
  const [editLocal, setEditLocal] = useState(Boolean(autoEdit));
  const edit = editMode !== undefined ? Boolean(editMode) : editLocal;
  const { showToast, showToastTyped } = useToast();
  const openLoginModal = useAdminStore((s) => s.openLoginModal);
  const isAdmin = useAdminStore((s) => s.isAuthorized());

  const [originalCode, setOriginalCode] = useState('');
  const [editCodeOpen, setEditCodeOpen] = useState(false);
  const [editCodeValue, setEditCodeValue] = useState('');
  const [editCodeError, setEditCodeError] = useState('');
  const [editCodeValid, setEditCodeValid] = useState(false);
  const [editCodeChecking, setEditCodeChecking] = useState(false);

  const [localName, setLocalName] = useState('');
  const [localMixColors, setLocalMixColors] = useState([]);
  const [localMixColorCount, setLocalMixColorCount] = useState(2);
  const [colorSettingOpen, setColorSettingOpen] = useState(false);
  const [localPrice, setLocalPrice] = useState('');
  const [localCprice, setLocalCprice] = useState('');
  const [localKprice, setLocalKprice] = useState('');
  const [localP1price, setLocalP1price] = useState('');
  const [localP2price, setLocalP2price] = useState('');
  const [localP3price, setLocalP3price] = useState('');

  const [sizeChanges, setSizeChanges] = useState({});
  const [isApplyingSlimFix, setIsApplyingSlimFix] = useState(false);
  const [photoDragOver, setPhotoDragOver] = useState(false);
  const [showAdminPricing, setShowAdminPricing] = useState(false);
  const { data: allCodeParts = [] } = useCodeParts();
  const mixColorOptions = allCodeParts.filter((part) => part.group === 'color' && String(part.label || '').toLowerCase() !== 'mix');
  const isMixColor = String(prod?.colorCode || '').toUpperCase() === 'MX';
  const skipsMixColorSelection = hasNoMixColorSelection(prod?.code);
  const usesMixColorsAsSizes = isMixColor && !skipsMixColorSelection && !['TP', 'BT', 'GG', 'DR', 'SH'].includes(String(prod?.typeCode || '').toUpperCase());
  const singleColor = !isMixColor && ((allCodeParts.find((part) => part.group === 'color' && String(part.code).toUpperCase() === String(prod?.colorCode || '').toUpperCase())
    || (codePartsSeed.color || []).find((part) => String(part.code).toUpperCase() === String(prod?.colorCode || '').toUpperCase()))?.label?.trim()
    || ({ YW: 'Yellow' })[String(prod?.colorCode || '').toUpperCase()]);
  const displayColors = isMixColor ? (prod?.mixColors || []) : singleColor ? [singleColor] : [];
  const sortedMixColors = usesMixColorsAsSizes
    ? [...displayColors].sort((a, b) => String(a).toLowerCase().localeCompare(String(b).toLowerCase(), 'en'))
    : [];
  const showSingleMixColorOnFree = usesMixColorsAsSizes
    && sortedMixColors.length === 1
    && (prod?.inventory || []).filter((row) => ['S', 'M', 'L', 'XL', '2XL', '3XL'].includes(String(row.size || '').trim().toUpperCase()))
      .every((row) => Number(row.stockQty || 0) === 0)
    && Number((prod?.inventory || []).find((row) => String(row.size || '').trim() === 'Free')?.stockQty || 0) > 0;

  useEffect(() => {
    if (!edit) setShowAdminPricing(false);
  }, [edit]);

  useEffect(() => {
    if (!edit) {
      const savedColors = Array.isArray(prod?.mixColors) ? prod.mixColors : [];
      setLocalMixColors(savedColors);
      setLocalMixColorCount(Math.max(1, Math.min(7, savedColors.length || 1)));
    }
  }, [edit, prod]);

  const { mutateAsync: updateInv, isPending: isInvPending } = useUpdateInventoryMutation();
  const { mutateAsync: toggleSlimFix } = useToggleSlimFixMutation();
  const { mutateAsync: upsertProd, isPending: isProdPending } = useUpsertProductMutation();
  const { mutateAsync: updateMixColors, isPending: isColorPending } = useUpdateProductMixColorsMutation();
  const { mutateAsync: renameCode, isPending: isRenamePending } = useRenameProductCodeMutation();
  const { mutateAsync: uploadPhoto, isPending: isPhotoUpPending } = useUploadProductPhotoMutation();
  const { mutateAsync: deletePhoto, isPending: isPhotoDelPending } = useDeleteProductPhotoMutation();

  const isPending = isInvPending || isProdPending || isRenamePending || isPhotoUpPending || isPhotoDelPending || editCodeChecking;

  async function saveColorSettings() {
    if (isColorPending) return;
    if (!isAdmin) {
      openLoginModal();
      return;
    }
    if (localMixColors.length !== localMixColorCount) {
      showToast(`Select ${localMixColorCount} Mix colors.`);
      return;
    }
    try {
      await updateMixColors({ code: prod.code, colors: localMixColors });
      const refreshed = await refetch();
      const savedColors = refreshed.data?.mixColors;
      if (!Array.isArray(savedColors) || savedColors.length !== localMixColors.length || savedColors.some((color, index) => color !== localMixColors[index])) {
        throw new Error('Saved color settings could not be verified. Refresh the product and try again.');
      }
      setColorSettingOpen(false);
      showToast('Color settings saved.');
    } catch (error) {
      showToastTyped(normalizeAppError(error, { code: 'PRODUCT_UPDATE_FAILED', fallbackMessage: 'Color settings could not be saved.' }));
    }
  }

  const photoInputRef = useRef(null);

  useEffect(() => {
    const c = String(code || '')
      .trim()
      .toUpperCase();
    if (c && prod && String(prod.code || '').toUpperCase() === c && !originalCode) {
      setOriginalCode(c);
    }
  }, [code, prod, originalCode]);

  useEffect(() => {
    if (prod) {
      setLocalName(prod.nameKo || '');
      setLocalMixColors(Array.isArray(prod.mixColors) ? prod.mixColors : []);
      setLocalMixColorCount(Math.max(1, Math.min(7, prod.mixColors?.length || 1)));
      setLocalPrice(prod.salePricePhp ?? 0);
      setLocalCprice(prod.cprice ?? prod.priceCny ?? 0);
      setLocalKprice(prod.kprice ?? 0);
      setLocalP1price(prod.p1price ?? 0);
      setLocalP2price(prod.p2price ?? 0);
      setLocalP3price(prod.p3price ?? 0);
    } else {
      setLocalName('');
      setLocalMixColors([]);
      setLocalMixColorCount(2);
      setLocalPrice('');
      setLocalCprice('');
      setLocalKprice('');
      setLocalP1price('');
      setLocalP2price('');
      setLocalP3price('');
    }
  }, [prod]);

  function handleCpriceChange(val) {
    setLocalCprice(val);
    const cnyValue = Number(val || 0);
    const kp = Math.round(cnyValue * 220);
    const p1 = Math.round(kp / 25);
    const p2 = Math.ceil(((kp / 25) * 2) / 100) * 100;
    const p3 = Math.ceil(((kp / 25) * 3) / 100) * 100;
    setLocalKprice(kp);
    setLocalP1price(p1);
    setLocalP2price(p2);
    setLocalP3price(p3);
  }

  const sizes = useMemo(() => {
    const codeForSize = String(prod?.code || code || '').trim();
    const sizeOpts = getSizeOptionsByCode(codeForSize);
    const labels = new Map(sizeOpts.map((opt) => [opt.key, opt.label]));
    const bySize = new Map(
      (prod?.inventory || []).map((r) => [String(r.size || 'Free').trim(), r])
    );
    return sizeOpts.map((opt) => {
      const r = bySize.get(opt.key);
      const slimDisplay = labels.get(SLIM_SIZE_TARGET[opt.key]) || null;
      return r
        ? {
            size: r.size ?? opt.key,
            display: opt.label,
            slimDisplay,
            qty: typeof r.stockQty === 'number' ? r.stockQty : Number(r.stockQty ?? 0) || 0,
          }
        : { size: opt.key, display: opt.label, slimDisplay, qty: 0 };
    });
  }, [prod, code]);

  function setQty(size, val) {
    setSizeChanges((prev) => ({ ...prev, [size]: String(val).trim() === '' ? 0 : Number(val) }));
  }

  async function handleSlimFix() {
    if (!isAdmin || isApplyingSlimFix || isPending || !prod) return;
    if (Object.keys(sizeChanges).length) {
      showToast('Save stock edits before changing Slim fit.');
      return;
    }
    setIsApplyingSlimFix(true);
    try {
      const enabled = await toggleSlimFix({ code: prod.code, currentValue: prod.slimFix });
      await refetch();
      showToast(enabled ? 'Slim fit enabled.' : 'Slim fit disabled.');
    } catch (error) {
      if (String(error?.message || error) === 'SLIM_FIX_STATE_CHANGED') {
        await refetch();
        showToast('Slim fit changed elsewhere. Current state refreshed.');
      } else {
        showToastTyped(normalizeAppError(error, { code: 'PRODUCT_UPDATE_FAILED', fallbackMessage: 'Slim fit could not be saved.' }));
      }
    } finally {
      setIsApplyingSlimFix(false);
    }
  }

  function handleMainCodeChange(val) {
    const upper = String(val || '')
      .trim()
      .toUpperCase();
    onCodeChange?.(upper);
  }

  function openEditCode() {
    if (!isAdmin) {
      openLoginModal();
      return;
    }
    const c = String(prod?.code || originalCode || code || '')
      .trim()
      .toUpperCase();
    setEditCodeValue(c);
    setEditCodeError('');
    setEditCodeValid(false);
    setEditCodeOpen(true);
  }

  function closeEditCode() {
    setEditCodeOpen(false);
    setEditCodeValue('');
    setEditCodeError('');
    setEditCodeValid(false);
  }

  async function checkEditCodeValid() {
    const val = String(editCodeValue || '')
      .trim()
      .toUpperCase();
    setEditCodeChecking(true);
    setEditCodeError('');
    setEditCodeValid(false);
    try {
      validateProductCode(val);
      const orig = String(prod?.code || originalCode || code || '').toUpperCase();
      if (val === orig) {
        setEditCodeError('기존 코드와 동일합니다.');
        setEditCodeChecking(false);
        return;
      }
      const dup = await isProductCodeExists(val);
      if (dup) {
        setEditCodeError(`이미 존재하는 상품 코드입니다: ${val}`);
        setEditCodeChecking(false);
        return;
      }
      setEditCodeValid(true);
      showToast('Code format valid.');
    } catch (ve) {
      setEditCodeError(String(ve.message || ve));
    } finally {
      setEditCodeChecking(false);
    }
  }

  async function applyEditCode() {
    const val = String(editCodeValue || '')
      .trim()
      .toUpperCase();
    const orig = String(prod?.code || originalCode || code || '').toUpperCase();
    if (val === orig) return;
    try {
      setEditCodeChecking(true);
      await renameCode({ oldCode: orig, newCode: val });
      setOriginalCode(val);
      onCodeChange?.(val);
      showToast('Update code.');
      closeEditCode();
      await refetch();
    } catch (e) {
      const msg = String(e?.message || e);
      if (msg === 'ADMIN_REQUIRED') openLoginModal();
      showToast(msg === 'ADMIN_REQUIRED' ? 'Admin required.' : `Update code failed: ${msg}`);
    } finally {
      setEditCodeChecking(false);
    }
  }

  async function saveChanges() {
    if (!code || isPending) return;
    if (!isAdmin) {
      openLoginModal();
      return;
    }

    try {
      const trimmedCode = String(code).trim().toUpperCase();

      const newName = localName.trim();
      const newPrice = Number(localPrice) || 0;
      if (String(prod?.colorCode || '').toUpperCase() === 'MX' && (localMixColors.length !== localMixColorCount || new Set(localMixColors).size !== localMixColors.length)) {
        showToast(`Select ${localMixColorCount} Mix colors.`);
        return;
      }

      if (Object.keys(sizeChanges).length > 0) {
        await updateInv({ code: trimmedCode, changes: sizeChanges });
      }

      await upsertProd({
        code: trimmedCode,
        nameKo: newName,
        salePricePhp: newPrice,
        cprice: Number(localCprice || 0),
        kprice: Number(localKprice || 0),
        p1price: Number(localP1price || 0),
        p2price: Number(localP2price || 0),
        p3price: Number(localP3price || 0),
      });

      if (String(prod?.colorCode || '').toUpperCase() === 'MX') {
        await updateMixColors({ code: trimmedCode, colors: localMixColors });
      }

      setEditLocal(false);
      setSizeChanges({});
      onSaved?.(trimmedCode);
      sessionStorage.setItem('lastLookupCode', trimmedCode);
      await refetch();
    } catch (e) {
      const msg = String(e?.message || e);
      if (msg === 'ADMIN_REQUIRED') {
        openLoginModal();
        return;
      }
      console.error(e);
      showToastTyped(normalizeAppError(e, { code: 'PRODUCT_UPDATE_FAILED', fallbackMessage: 'Product update failed.' }));
    }
  }

  async function handlePhotoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const c = String(code || '').trim();
      await uploadPhoto({ code: c, file });
      showToast('Photo uploaded.');
      await refetch();
    } catch (err) {
      showToastTyped(normalizeAppError(err, { code: 'PHOTO_UPLOAD_FAILED', fallbackMessage: 'Photo upload failed.' }));
    }
    // Reset input so same file can be re-uploaded
    if (photoInputRef.current) photoInputRef.current.value = '';
  }

  async function handlePhotoDelete() {
    if (isPhotoDelPending || isPhotoUpPending || !prod?.photoPath) return;
    if (!window.confirm(`Delete photo for ${prod.code}?`)) return;
    try {
      const c = String(code || '').trim();
      await deletePhoto(c);
      showToast('Photo deleted.');
      await refetch();
    } catch (err) {
      showToastTyped(normalizeAppError(err, { code: 'PHOTO_DELETE_FAILED', fallbackMessage: 'Photo delete failed.' }));
    }
  }

  function handlePhotoDragOver(e) {
    e.preventDefault();
    e.stopPropagation();
    setPhotoDragOver(true);
  }

  function handlePhotoDragLeave(e) {
    e.preventDefault();
    e.stopPropagation();
    setPhotoDragOver(false);
  }

  function renderProductMetadata() {
    if (!prod) return null;
    const findLabel = (group, value) => {
      const arr = codePartsSeed[group] || [];
      return (arr.find((item) => item.code === (value || ''))?.label || '-').trim();
    };
    const fields = [
      ['Category', findLabel('category', prod.categoryCode)],
      ['Kind', findLabel('gender', prod.genderCode)],
      ['Type', findLabel('type', prod.typeCode)],
      ['Brand', findLabel('brand', prod.brandCode)],
      ['Color', singleColor || findLabel('color', prod.colorCode)],
      ['Number', prod.modelNo || String(prod.code || '').split('-').pop()],
      ['DB No', prod.no],
    ];
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '5px 12px', fontSize: 10, lineHeight: 1.4 }}>
        {fields.map(([label, value]) => (
          <span key={label}>
            <strong style={{ color: 'var(--text-main)' }}>{label}</strong>{' '}
            <strong style={{ color: 'var(--gold-soft)' }}>{value}</strong>
          </span>
        ))}
        {String(prod.colorCode || '').toUpperCase() === 'MX' && (
          <span><strong style={{ color: 'var(--text-main)' }}>Mix colors</strong>{' '}
            <strong style={{ color: 'var(--gold-soft)' }}>{prod.mixColors?.join(', ') || 'Not set'}</strong>
          </span>
        )}
      </div>
    );
  }

  async function handlePhotoDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    setPhotoDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    try {
      const c = String(code || '').trim();
      await uploadPhoto({ code: c, file });
      showToast('Photo uploaded.');
      await refetch();
    } catch (err) {
      showToastTyped(normalizeAppError(err, { code: 'PHOTO_UPLOAD_FAILED', fallbackMessage: 'Photo upload failed.' }));
    }
  }

  return (
    <div>
      <BarcodeListener onCode={handleMainCodeChange} enabled={!codeInputReadOnly} />
      <div
        className="stack-mobile"
        style={{
          display: 'flex',
          gap: 16,
          width: '100%',
          minHeight: 0,
          flexWrap: 'nowrap',
          alignItems: 'stretch',
        }}
      >
        {/* Left card: lookup + metadata */}
        <section
          className="page-card"
          style={{ width: 290, maxWidth: '100%', flexShrink: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }}
        >
          <div className="mb-4">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div
                style={{
                  fontSize: 15,
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: 'var(--text-main)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                Product Lookup
                {prod?.slimFix && <span style={{ display: 'inline-flex', padding: '4px 9px', borderRadius: 999, background: 'var(--gold)', color: '#000', fontSize: 11, fontWeight: 700, letterSpacing: 0, textTransform: 'none' }}>Slim fit</span>}
              </div>
            </div>
            <div className="flex gap-2" style={{ marginTop: 12 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  onClick={async () => {
                    const v = String(code || '').trim();
                    if (!v) return;
                    try {
                      await navigator.clipboard.writeText(v);
                    } catch {
                      const ta = document.createElement('textarea');
                      ta.value = v;
                      ta.setAttribute('readonly', '');
                      ta.style.position = 'fixed';
                      ta.style.left = '-9999px';
                      document.body.appendChild(ta);
                      ta.select();
                      document.execCommand('copy');
                      document.body.removeChild(ta);
                    }
                    showToast('Code copied.');
                  }}
                  style={{
                    width: '100%',
                    minHeight: 42,
                    padding: '8px 12px',
                    border: '1.5px solid var(--gold-soft)',
                    borderRadius: 10,
                    backgroundColor: 'rgba(var(--gold-rgb, 212, 175, 55), 0.05)',
                    color: 'var(--gold-soft)',
                    fontSize: 12,
                    fontWeight: 800,
                    letterSpacing: '0.04em',
                    textAlign: 'center',
                    fontFamily: 'monospace',
                    wordBreak: 'break-all',
                    overflowWrap: 'anywhere',
                    lineHeight: 1.4,
                    userSelect: 'all',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                  title="Click to copy code"
                >
                  {String(code || '').trim() || '—'}
                </div>
                {!codeInputReadOnly && (
                  <div style={{ marginTop: 8 }}>
                    <Input
                      label={null}
                      value={code}
                      onChange={(e) => handleMainCodeChange(e.target.value)}
                      placeholder="Scan barcode or enter code"
                      readOnly={codeInputReadOnly}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          {prod && isAdmin && !editCodeOpen && !codeInputReadOnly && (
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
              <Button
                variant="outline"
                size="sm"
                onClick={openEditCode}
                disabled={isRenamePending}
                style={{
                  borderColor: 'var(--gold-soft)',
                  color: 'var(--gold-soft)',
                  minWidth: 100,
                }}
              >
                ✏️ Edit
              </Button>
            </div>
          )}

          {editCodeOpen && (
            <div
              style={{
                margin: '4px 0 14px 0',
                padding: 14,
                border: '1.5px dashed var(--gold-soft)',
                borderRadius: 10,
                backgroundColor: 'rgba(var(--gold-rgb, 212, 175, 55), 0.04)',
              }}
            >
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: 'var(--gold-soft)',
                  marginBottom: 8,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                }}
              >
                🔄 Change Product Code
              </div>
              <Input
                label={null}
                value={editCodeValue}
                onChange={(e) => {
                  const v = String(e.target.value || '')
                    .trim()
                    .toUpperCase();
                  setEditCodeValue(v);
                  setEditCodeValid(false);
                  setEditCodeError('');
                }}
                placeholder="Enter new code (CK-TY-BR-CL-NN)"
                style={{ fontFamily: 'monospace', letterSpacing: '0.05em' }}
              />
              {editCodeError && (
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: '#ef4444',
                    marginTop: 6,
                    lineHeight: 1.4,
                  }}
                >
                  {editCodeError}
                </div>
              )}
              {editCodeValid && (
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: '#10b981',
                    marginTop: 6,
                  }}
                >
                  ✅ Valid code format & not duplicated.
                </div>
              )}
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  marginTop: 10,
                  justifyContent: 'flex-end',
                }}
              >
                <Button
                  variant="outline"
                  size="sm"
                  onClick={closeEditCode}
                  disabled={editCodeChecking}
                >
                  Cancel
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={checkEditCodeValid}
                  disabled={editCodeChecking || !editCodeValue}
                >
                  {editCodeChecking ? 'Checking...' : 'Check Valid'}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={applyEditCode}
                  disabled={!editCodeValid || editCodeChecking}
                >
                  {editCodeChecking ? 'Updating...' : 'Update Code'}
                </Button>
              </div>
            </div>
          )}

          {prod && (
            <>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'center',
                  margin: '0 0 8px',
                }}
                onDragOver={handlePhotoDragOver}
                onDragLeave={handlePhotoDragLeave}
                onDrop={handlePhotoDrop}
              >
                <div
                  style={{
                    position: 'relative',
                    width: '100%',
                    maxWidth: 350,
                    aspectRatio: '350 / 500',
                    border: photoDragOver
                      ? '2px dashed var(--gold-soft)'
                      : '1px solid var(--border-soft)',
                    borderRadius: 10,
                    background: photoDragOver
                      ? 'rgba(var(--gold-rgb, 212, 175, 55), 0.08)'
                      : 'rgba(255,255,255,0.03)',
                    transition: 'border 0.15s, background 0.15s',
                  }}
                >
                  <ProductPhoto
                    code={prod.code}
                    photoPath={prod.photoPath}
                    photoUpdatedAt={prod.photoUpdatedAt}
                    alt="Product photo"
                    width="350"
                    height="500"
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'contain',
                      borderRadius: 10,
                      display: 'block',
                    }}
                  />
                  {(
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 10,
                        pointerEvents: 'none',
                        background: photoDragOver
                          ? 'rgba(var(--gold-rgb, 212, 175, 55), 0.1)'
                          : 'transparent',
                        transition: 'background 0.15s',
                      }}
                    >
                      {photoDragOver && (
                        <span
                          style={{
                            color: 'var(--gold-soft)',
                            fontSize: 13,
                            fontWeight: 700,
                            textShadow: '0 0 8px rgba(0,0,0,0.6)',
                          }}
                        >
                          Drop photo here
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {(
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', marginBottom: 12 }}>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/webp,.webp"
                    style={{ display: 'none' }}
                    id="photo-upload-input"
                    onChange={handlePhotoUpload}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap' }}
                    disabled={isPending}
                    onClick={() => photoInputRef.current?.click()}
                  >
                    {isPhotoUpPending ? 'Uploading...' : (prod.photoPath ? 'Change Photo' : 'Upload Photo')}
                  </Button>
                  {prod.photoPath && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isPending}
                      onClick={handlePhotoDelete}
                      title="Delete product photo"
                      style={{ color: '#ef4444', borderColor: '#ef4444', flex: 1, minWidth: 0, whiteSpace: 'nowrap' }}
                    >
                      {isPhotoDelPending ? 'Deleting...' : 'Delete Photo'}
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        {/* Right card: price + size stock */}
        <section className="page-card" style={{ flex: 2, minWidth: 0 }}>
          {prod ? (
            <>
              <div style={{ marginBottom: 12 }}>{renderProductMetadata()}</div>
              <div className="grid grid-cols-1 gap-3" style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, minWidth: 0 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Input
                      label="Product Name"
                      value={localName}
                      onChange={(e) => setLocalName(e.target.value)}
                      readOnly={!edit}
                    />
                  </div>
                  {onEditToggle && (
                    <Button variant={edit ? 'primary' : 'outline'} size="sm" onClick={onEditToggle} style={{ flex: '0 0 auto', minWidth: 88 }}>
                      {edit ? 'Done Editing' : 'Edit'}
                    </Button>
                  )}
                </div>
                <Input
                  label="Sale Price (PHP)"
                  type="number"
                  value={localPrice}
                  onChange={(e) => setLocalPrice(e.target.value)}
                  readOnly={!edit}
                />
              </div>
              {edit && (
                <button
                  type="button"
                  aria-label={showAdminPricing ? 'Hide Admin Pricing' : 'Show Admin Pricing'}
                  aria-expanded={showAdminPricing}
                  onClick={() => setShowAdminPricing((visible) => !visible)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 10, padding: '4px 8px', border: '1px solid var(--border-soft)', borderRadius: 8, background: 'transparent', color: 'var(--gold-soft)', cursor: 'pointer', fontSize: 11, fontWeight: 700 }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                    <circle cx="12" cy="12" r="3" />
                    {!showAdminPricing && <path d="M3 3l18 18" />}
                  </svg>
                  Admin Pricing
                </button>
              )}
              {edit && showAdminPricing && (
                <div
                  style={{
                    marginBottom: 10,
                    padding: 12,
                    border: '1px solid var(--border-color, #333)',
                    borderRadius: 6,
                  }}
                >
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: 'var(--gold-soft)',
                      marginBottom: 8,
                      textTransform: 'uppercase',
                    }}
                  >
                    Admin Pricing
                  </div>
                  <div className="grid grid-cols-5 gap-3">
                    <Input
                      label="Cost (CNY)"
                      type="number"
                      value={localCprice}
                      onChange={(e) => handleCpriceChange(e.target.value)}
                    />
                    <Input label="KRW Price" value={localKprice} readOnly />
                    <Input
                      label="P1 Price"
                      type="number"
                      value={localP1price}
                      onChange={(e) => setLocalP1price(e.target.value)}
                    />
                    <Input label="P2 Price" value={localP2price} readOnly />
                    <Input label="P3 Price" value={localP3price} readOnly />
                  </div>
                </div>
              )}

              <div>
                <div className="text-[11px] font-medium tracking-wide text-[var(--text-muted)] mb-1">
                  Stock by Size
                </div>
                <div
                  className="size-stock-grid"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(90px, 1fr))',
                    gap: 8,
                    alignItems: 'start',
                    marginBottom: 5,
                  }}
                >
                  {sizes.map((s, index) => {
                    const mixColor = usesMixColorsAsSizes
                      ? (showSingleMixColorOnFree
                        ? (s.size === 'Free' ? sortedMixColors[0] : null)
                        : (s.size !== 'Free' ? sortedMixColors[index] : null))
                      : null;
                    const replacement = usesMixColorsAsSizes ? mixColor : (prod.slimFix ? s.slimDisplay : null);
                    return (
                      <div key={`${s.size}-${s.qty}`} style={{ minWidth: 0 }}>
                      <div className="text-center text-[11px] text-[var(--text-muted)]" style={{ minHeight: replacement ? 36 : undefined }}>
                        {replacement ? <>
                          <div style={{ whiteSpace: 'nowrap', fontSize: 10 }}>
                            <span style={{ textDecoration: 'line-through' }}>{s.display}</span>
                            <span style={{ color: 'var(--gold)', fontWeight: 700 }}> →</span>
                          </div>
                          <div style={{ color: 'var(--gold)', fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {replacement}
                          </div>
                        </> : s.display}
                      </div>
                      <Input
                        label={null}
                        type="number"
                        className="w-full"
                        disabled={!edit}
                        defaultValue={Math.max(0, s.qty)}
                        min={0}
                        onChange={(e) => {
                          const v = Math.max(0, Number(e.target.value || 0));
                          setQty(s.size, v);
                        }}
                      />
                      </div>
                    );
                  })}
                </div>
                {showEditToggle && (
                  <div
                    style={{
                      marginTop: 8,
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center',
                      gap: 12,
                    }}
                  >
                    {showEditToggle && (
                      <Button
                        variant={edit ? 'primary' : 'outline'}
                        size="sm"
                        onClick={() => setEditLocal((v) => !v)}
                      >
                        {edit ? 'Edit Mode' : 'Edit Product'}
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {edit && String(prod.colorCode || '').toUpperCase() === 'MX' && !skipsMixColorSelection && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--gold-soft)', marginBottom: 7 }}>
                    Mix colors · {localMixColors.length}/{localMixColorCount} selected
                  </div>
                  <div role="group" aria-label="Number of Mix colors" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                    {[1, 2, 3, 4, 5, 6, 7].map((count) => (
                      <Button
                        key={count}
                        variant={localMixColorCount === count ? 'primary' : 'outline'}
                        size="sm"
                        aria-pressed={localMixColorCount === count}
                        onClick={() => {
                          setLocalMixColorCount(count);
                          setLocalMixColors((current) => current.slice(0, count));
                        }}
                        style={{ minWidth: 38, padding: '4px 10px' }}
                      >
                        {count}
                      </Button>
                    ))}
                  </div>
                  <ColorTileGrid
                    colors={mixColorOptions.length > 0 ? mixColorOptions : (codePartsSeed.color || []).filter((part) => String(part.label || '').toLowerCase() !== 'mix')}
                    sortAlphabetically
                    selectedColors={localMixColors}
                    maxSelections={localMixColorCount}
                    compact
                    onToggle={(label) => setLocalMixColors((current) => current.includes(label)
                      ? current.filter((value) => value !== label)
                      : current.length < localMixColorCount ? [...current, label] : current)}
                  />
                </div>
              )}
              {edit && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                  <Button variant="primary" size="sm" disabled={isPending || isColorPending} onClick={saveChanges}>
                    Save Changes
                  </Button>
                </div>
              )}
              {(isMixColor || displayColors.length > 0 || isAdmin) && !edit && !skipsMixColorSelection && (
                <div style={{ marginTop: 20 }}>
                  {!isMixColor || !colorSettingOpen ? (
                    <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>Colors</div>
                        {displayColors.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            {displayColors.map((color) => (
                              <span key={color} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 999, border: '1px solid var(--gold-soft)', color: 'var(--gold-soft)', fontSize: 12, fontWeight: 700 }}>
                                <span aria-hidden="true" style={{ width: 12, height: 12, flex: '0 0 auto', borderRadius: '50%', border: ['white', 'ivory', 'silver', 'lightgray', 'transparent'].includes(String(color).toLowerCase().replace(/[\s._-]/g, '')) ? '1px solid rgba(255,255,255,.65)' : '1px solid rgba(0,0,0,.25)', background: colorValue(color, palette) }} />
                                {color}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {isAdmin && <Button variant={prod.slimFix ? 'primary' : 'outline'} size="sm" style={{ minWidth: 122, whiteSpace: 'nowrap' }} aria-pressed={Boolean(prod.slimFix)} disabled={isApplyingSlimFix || isPending} onClick={handleSlimFix}>
                          {isApplyingSlimFix ? 'Saving...' : 'Slim fix'}
                        </Button>}
                        {isMixColor && <Button variant="outline" size="sm" onClick={() => setColorSettingOpen(true)} style={{ minWidth: 156 }}>
                          Color Setting
                        </Button>}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--gold-soft)', marginBottom: 7 }}>
                        Color Setting · {localMixColors.length}/{localMixColorCount} selected
                      </div>
                      <div role="group" aria-label="Number of Mix colors" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                        {[1, 2, 3, 4, 5, 6, 7].map((count) => (
                          <Button key={count} variant={localMixColorCount === count ? 'primary' : 'outline'} size="sm" aria-pressed={localMixColorCount === count} disabled={isColorPending} onClick={() => {
                            setLocalMixColorCount(count);
                            setLocalMixColors((current) => current.slice(0, count));
                          }}>{count}</Button>
                        ))}
                      </div>
                      <ColorTileGrid
                        colors={mixColorOptions.length > 0 ? mixColorOptions : (codePartsSeed.color || []).filter((part) => String(part.label || '').toLowerCase() !== 'mix')}
                        sortAlphabetically
                        selectedColors={localMixColors}
                        maxSelections={localMixColorCount}
                        compact
                        onToggle={(label) => {
                          if (!isColorPending) setLocalMixColors((current) => current.includes(label)
                            ? current.filter((value) => value !== label)
                            : current.length < localMixColorCount ? [...current, label] : current);
                        }}
                      />
                      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 10 }}>
                        <Button variant="outline" size="sm" disabled={isColorPending} onClick={() => {
                          setLocalMixColors(Array.isArray(prod.mixColors) ? prod.mixColors : []);
                          setLocalMixColorCount(Math.max(1, Math.min(7, prod.mixColors?.length || 1)));
                          setColorSettingOpen(false);
                        }}>Cancel</Button>
                        <Button variant="primary" size="sm" disabled={isColorPending || localMixColors.length !== localMixColorCount} onClick={saveColorSettings}>
                          {isColorPending ? 'Saving...' : 'Save Colors'}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">No product selected.</div>
          )}
        </section>
      </div>
    </div>
  );
}
