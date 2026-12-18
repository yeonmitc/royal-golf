// src/pages/InventoryPage.jsx
import { useEffect, useMemo, useState } from 'react';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import ExportActions from '../components/common/ExportActions';
import Input from '../components/common/Input';
import Modal from '../components/common/Modal';
import { useToast } from '../context/ToastContext';
import ProductListTable from '../features/products/components/ProductListTable';
import ProductLookup from '../features/products/components/ProductLookup';
import { useProductInventoryList } from '../features/products/productHooks';
import { getProductInventoryList } from '../features/products/productApi';
import { readStalePhotoData, STALE_PHOTO_CODES_UPDATED_EVENT } from '../features/products/stalePhotoCodes';
import { getSalesQuantitiesAllTime, getSalesQuantitiesForLastSixMonths } from '../features/products/leastSoldProducts';
import { useAdminStore } from '../store/adminStore';
import { getSizeOptionsByCode } from '../utils/sizeMapper';

const TYPE_FILTERS = [
  { label: 'Top', code: 'TP' },
  { label: 'Bottom', code: 'BT' },
  { label: 'Pouch', code: 'PC' },
  { label: 'Hat', code: 'HT' },
  { label: 'Bag', code: 'BG' },
  { label: 'Belt', code: 'BL' },
];
const CATEGORY_FILTERS = [
  { label: 'Golf', code: 'G' },
  { label: 'Luxury', code: 'L' },
  { label: 'Shop', code: 'S' },
];
const GENDER_FILTERS = [
  { label: 'Man', code: 'M' },
  { label: 'Woman', code: 'W' },
  { label: 'Acc', code: 'A' },
];
export default function InventoryPage() {
  const [gender, setGender] = useState(''); // '', 'M', 'W', 'A', 'U'
  const [category, setCategory] = useState('');
  const [productType, setProductType] = useState('');
  const [popularOnly, setPopularOnly] = useState(false);
  const [popularQuantities, setPopularQuantities] = useState(null);
  const [popularLoading, setPopularLoading] = useState(false);
  const [popularError, setPopularError] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalCode, setModalCode] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [searchApplied, setSearchApplied] = useState('');
  const [onlyZeroStock, setOnlyZeroStock] = useState(false);
  const [onlyNotSold, setOnlyNotSold] = useState(false);
  const [notSoldLoading, setNotSoldLoading] = useState(false);
  const [recentSoldQuantities, setRecentSoldQuantities] = useState(null);
  const [photoCheck, setPhotoCheck] = useState(readStalePhotoData);
  const stalePhotoCodes = useMemo(() => new Set(photoCheck.records.map((record) => record.code)), [photoCheck]);
  const { data: allProducts = [], isLoading, isError, error } = useProductInventoryList({
    queryKey: ['inventory', 'withProducts', 'server'],
    queryFn: () => getProductInventoryList({ preferServer: true }),
    staleTime: 3 * 60 * 1000,
    refetchOnMount: true,
  });

  const isAdmin = useAdminStore((s) => s.isAuthorized());
  const openLoginModal = useAdminStore((s) => s.openLoginModal);
  const { showToast } = useToast();

  const applySearch = () => {
    setSearchApplied(searchQ.trim());
  };

  useEffect(() => {
    if (searchApplied) {
      setSearchQ('');
    }
  }, [searchApplied]);

  const clearSearch = () => {
    setSearchApplied('');
    setSearchQ('');
  };

  const togglePopular = async () => {
    if (popularLoading) return;
    if (popularOnly) {
      setPopularOnly(false);
      return;
    }
    setPopularLoading(true);
    setPopularError(false);
    setPopularQuantities(null);
    setPopularOnly(true);
    try {
      const quantities = await getSalesQuantitiesAllTime();
      if (!quantities) throw new Error('Sales data is not cached.');
      setPopularQuantities(quantities);
    } catch {
      setPopularOnly(false);
      setPopularError(true);
    } finally {
      setPopularLoading(false);
    }
  };

  const toggleNotSold = async () => {
    if (notSoldLoading) return;
    if (onlyNotSold) {
      setOnlyNotSold(false);
      return;
    }
    setNotSoldLoading(true);
    try {
      const quantities = await getSalesQuantitiesForLastSixMonths();
      if (!quantities) throw new Error('Sales data is not cached.');
      setRecentSoldQuantities(quantities);
      setOnlyZeroStock(false);
      setOnlyNotSold(true);
    } catch {
      showToast('Could not load sales for the last 6 months.');
    } finally {
      setNotSoldLoading(false);
    }
  };

  useEffect(() => {
    const refreshPhotoCodes = () => setPhotoCheck(readStalePhotoData());
    window.addEventListener(STALE_PHOTO_CODES_UPDATED_EVENT, refreshPhotoCodes);
    window.addEventListener('storage', refreshPhotoCodes);
    return () => {
      window.removeEventListener(STALE_PHOTO_CODES_UPDATED_EVENT, refreshPhotoCodes);
      window.removeEventListener('storage', refreshPhotoCodes);
    };
  }, []);

  const filteredProducts = useMemo(() => {
    const getAvailableStock = (product) => {
      const sizes = Array.isArray(product.sizes) ? product.sizes : [];
      if (sizes.length === 0) return Number(product.totalStock ?? 0) || 0;
      const allowed = new Set(getSizeOptionsByCode(product.code).map((option) => String(option.key || '').toUpperCase()));
      return sizes.reduce((total, size) => {
        const key = String(size.sizeDisplay || size.size || '').toUpperCase();
        return allowed.has(key) ? total + (Number(size.stockQty) || 0) : total;
      }, 0);
    };
    const qRaw = String(searchApplied || '').trim();
    const isCodeSearch = qRaw.startsWith('#');
    const q = (isCodeSearch ? qRaw.slice(1) : qRaw).toLowerCase();
    if (q) {
      const codeMatches = allProducts.filter((p) => String(p.code || '').toLowerCase().includes(q));
      if (codeMatches.length > 0 || isCodeSearch) return codeMatches;
    }
    let filtered = gender ? allProducts.filter((p) => p.genderCode === gender) : allProducts;
    if (category) filtered = filtered.filter((p) => p.categoryCode === category);
    if (productType) filtered = filtered.filter((p) => p.typeCode === productType);
    if (popularOnly) {
      if (!popularQuantities) return [];
      return filtered
        .filter((product) => getAvailableStock(product) > 0 && (popularQuantities.get(product.code) || 0) > 0)
        .sort((a, b) => (popularQuantities.get(b.code) || 0) - (popularQuantities.get(a.code) || 0) || a.code.localeCompare(b.code))
        .slice(0, 10);
    }
    if (onlyNotSold) {
      filtered = filtered.filter((product) => getAvailableStock(product) > 0);
      filtered = [...filtered].sort((a, b) => {
        const aQty = recentSoldQuantities?.get(a.code) || 0;
        const bQty = recentSoldQuantities?.get(b.code) || 0;
        return aQty - bQty || a.code.localeCompare(b.code);
      });
    }
    const hasSearch = !!q;
    if (hasSearch) {
      if (isCodeSearch) {
        filtered = filtered.filter((p) =>
          String(p.code || '')
            .toLowerCase()
            .includes(q)
        );
      } else {
        filtered = filtered.filter((p) => {
          const inCode = String(p.code || '')
            .toLowerCase()
            .includes(q);
          const inName = String(p.nameKo || '')
            .toLowerCase()
            .includes(q);
          const sizeText = Array.isArray(p.sizes)
            ? p.sizes
                .map((s) => [s.size, s.sizeDisplay, s.location].filter(Boolean).join(' '))
                .join(' ')
                .toLowerCase()
            : '';
          const inSizes = sizeText.includes(q);
          const inCategory = CATEGORY_FILTERS.some(({ label, code }) => p.categoryCode === code && label.toLowerCase().includes(q));
          const inGender = GENDER_FILTERS.some(({ label, code }) => p.genderCode === code && label.toLowerCase().includes(q));
          const inType = TYPE_FILTERS.some(({ label, code }) => p.typeCode === code && label.toLowerCase().includes(q));
          return inCode || inName || inSizes || inCategory || inGender || inType;
        });
      }
    }
    if (onlyNotSold) return filtered;
    if (onlyZeroStock) {
      filtered = filtered.filter((p) => getAvailableStock(p) <= 0);
    } else {
      filtered = filtered.filter((p) => getAvailableStock(p) > 0);
    }
    return filtered;
  }, [allProducts, gender, category, productType, popularOnly, popularQuantities, searchApplied, onlyZeroStock, onlyNotSold, recentSoldQuantities]);

  return (
    <div className="page-root">
      <div className="page-header">
        <div>
          <div className="page-title">Inventory</div>
          <div className="page-subtitle">View and edit overall inventory and product details.</div>
        </div>
      </div>

      <Card
        title="Product List"
        actions={
          Array.isArray(filteredProducts) && filteredProducts.length > 0
            ? [
                <ExportActions
                  key="products"
                  columns={[
                    { key: 'code', header: 'Code' },
                    { key: 'name', header: 'Name' },
                    { key: 'totalStock', header: 'Total Stock' },
                    { key: 'salePrice', header: 'Sale Price (PHP)' },
                  ]}
                  rows={filteredProducts.map((p) => ({
                    code: p.code,
                    name: p.nameKo || '',
                    totalStock: p.totalStock ?? 0,
                    salePrice: (p.salePricePhp || 0).toLocaleString('en-PH'),
                  }))}
                  filename="product-list-page.csv"
                  gdriveName="product-list-page.csv"
                  showDrive={false}
                />,
              ]
            : null
        }
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
          <div className="inventory-actions" style={{ maxWidth: '100%', flexWrap: 'wrap' }}>
            {CATEGORY_FILTERS.map(({ label, code }) => <Button key={code} variant={category === code ? 'primary' : 'outline'} size="sm" aria-pressed={category === code} onClick={() => setCategory(category === code ? '' : code)}>{label}</Button>)}
            {GENDER_FILTERS.map(({ label, code }) => <Button key={code} variant={gender === code ? 'primary' : 'outline'} size="sm" aria-pressed={gender === code} onClick={() => setGender(gender === code ? '' : code)}>{label}</Button>)}
            {TYPE_FILTERS.map(({ label, code }) => (
              <Button key={label} variant={productType === code ? 'primary' : 'outline'} size="sm" aria-pressed={productType === code} disabled={!code} onClick={() => setProductType(productType === code ? '' : code)}>{label}</Button>
            ))}
            <Button variant={popularOnly ? 'primary' : 'outline'} size="sm" aria-pressed={popularOnly} disabled={popularLoading} onClick={togglePopular}>{popularLoading ? 'Popular...' : 'Popular'}</Button>
            {(category || gender || productType || popularOnly) && <Button variant="outline" size="sm" onClick={() => { setCategory(''); setGender(''); setProductType(''); if (popularOnly) togglePopular(); }}>Clear filters</Button>}
          </div>
          <div
            style={{
              display: 'flex',
              flex: '1 1 360px',
              maxWidth: 560,
              minWidth: 0,
              alignItems: 'center',
              justifyContent: 'flex-end',
              marginLeft: 'auto',
            }}
          >
            <div
              style={{
                flex: '1 1 auto',
                minWidth: 0,
                display: 'flex',
                gap: 8,
                alignItems: 'center',
              }}
            >
              <div style={{ flex: 1 }}>
                <Input
                  placeholder="Search (Start with # for partial code search)"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applySearch();
                    if (e.key === 'Backspace' && searchQ === '') {
                      setSearchApplied('');
                    }
                  }}
                />
              </div>
              <Button
                variant="outline"
                size="md"
                onClick={clearSearch}
                title="Reset"
                icon="refresh"
                style={{
                  width: '30px',
                  height: '30px',
                  minWidth: '30px',
                  flex: '0 0 30px',
                  borderRadius: '50%',
                  padding: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                iconSize={16}
              />
              <Button
                variant="outline"
                size="md"
                onClick={() => { setOnlyZeroStock(!onlyZeroStock); setOnlyNotSold(false); }}
                title="Only 0 Stock"
                aria-label="Only 0 Stock"
                aria-pressed={onlyZeroStock}
                style={{
                  width: 30,
                  height: 30,
                  minWidth: 30,
                  padding: 0,
                  borderRadius: '50%',
                  color: onlyZeroStock ? '#ef4444' : 'var(--gold)',
                  borderColor: onlyZeroStock ? '#ef4444' : 'var(--gold)',
                }}
              >
                <span style={{ fontSize: 8, fontWeight: 900, letterSpacing: '-0.04em', lineHeight: 1 }}>SOLD</span>
              </Button>
              <Button
                variant="outline"
                size="md"
                onClick={toggleNotSold}
                disabled={notSoldLoading}
                title="In-stock products by sales quantity in the last 6 months, lowest first"
                aria-label="Least sold in the last 6 months"
                aria-pressed={onlyNotSold}
                style={{
                  width: 30,
                  height: 30,
                  minWidth: 30,
                  padding: 0,
                  borderRadius: '50%',
                  color: onlyNotSold ? '#ef4444' : 'var(--gold)',
                  borderColor: onlyNotSold ? '#ef4444' : 'var(--gold)',
                }}
              >
                <span style={{ fontSize: 9, fontWeight: 900, lineHeight: 1 }}>{notSoldLoading ? '...' : 'NOT'}</span>
              </Button>
            </div>
          </div>
        </div>
        <ProductListTable
          products={filteredProducts}
          isLoading={isLoading || (popularOnly && popularLoading)}
          isError={isError || (popularOnly && popularError)}
          error={popularError ? 'Could not load sales.' : error}
          stalePhotoCodes={stalePhotoCodes}
          onSelect={(p) => {
            setModalCode(p.code);
            setModalOpen(true);
          }}
        />
      </Card>
      <Modal
        open={modalOpen}
        title="Product Detail"
        size="content"
        containerStyle={{ width: '900px', maxWidth: '95vw', maxHeight: '92vh' }}
        onClose={() => {
          setModalOpen(false);
          setEditMode(false);
        }}
        footer={null}
      >
        <ProductLookup
          code={modalCode}
          onCodeChange={setModalCode}
          autoEdit={false}
          showEditToggle={false}
          editMode={editMode}
          onEditToggle={() => {
            if (editMode) {
              setEditMode(false);
            } else if (!isAdmin) {
              openLoginModal();
            } else {
              setEditMode(true);
            }
          }}
          codeInputReadOnly={true}
          onSaved={() => {
            showToast('Product updated.');
            setModalOpen(false);
          }}
        />
      </Modal>
    </div>
  );
}
