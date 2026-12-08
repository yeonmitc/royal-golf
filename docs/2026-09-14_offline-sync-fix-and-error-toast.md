# 2026-09-14 Production Issue Fix: Offline Sync Failure + Global Error Toast

## Incident Summary

### 1. Offline Sale Sync Failure

- **Date**: 2026-09-13 16:13 (Asia/Manila)
- **Symptom**: 3 offline sales failed to sync to server, `3 sale could not be synced` error
- **Impact**: Staff manually re-entered 6 items next morning (2026-09-14 08:32)

### Root Cause

`trg_sales_apply_stock_on_insert` trigger validated current server stock at sync time. Offline sale happened when stock was available, but before sync occurred another sale reduced server stock to 0. Trigger rejected the insert with `Insufficient stock` exception.

### Fix Applied

- `offline_sale_id IS NOT NULL` branch added to trigger function
- Offline sync skips stock validation, still deducts inventory
- Inventory may go negative → surfaces discrepancy for reconciliation
- Online sale stock validation unchanged

### Migration Files

- `supabase/migrations/20260914_fix_offline_sync_stock_trigger.sql`
- `supabase/migrations/20260914_add_offline_id_unique_constraints.sql`

### DB Changes

| Change | Detail |
|--------|--------|
| `sales_offline_sale_id_key` | UNIQUE index (pre-existing, confirmed) |
| `idx_sales_offline_sale_id_unique` | UNIQUE partial index (new) |
| `idx_sale_groups_offline_group_id` | Regular INDEX (replaced old UNIQUE constraint) |
| `trg_sales_apply_stock_on_insert` | Function rewritten with offline branch |

### Manual Data Correction

- 6 sale records' `sold_at` corrected from `2026-09-14 08:32` to `2026-09-13 16:13 Asia/Manila`
- `created_at` (2026-09-14 08:32) left as-is (audit trail)

---

### 2. Offline Guide Cache Fallback

- **Date**: 2026-09-14
- **Symptom**: Mr.Moon, Peter, Ella disappeared from guide selector in offline mode (only Kakao remained)
- **Root Cause**: Kakao is hardcoded option, other guides require API data. React Query default `staleTime=0` caused refetch failure to return `undefined` guides.

### Fix Applied

- `guideApi.js`: localStorage cache fallback on fetch failure (`rg_guides_cache`)
- `SellPage.jsx`, `SalesHistoryPage.jsx`, `SalesTable.jsx`: `staleTime: 5 * 60 * 1000`
- Offline hard refresh: localStorage fallback restores guide list

---

### 3. Global Error Toast Standardization

- **Date**: 2026-09-14

### Changes

| File | Change |
|------|--------|
| `src/context/ToastContext.jsx` | 4-color toast system, copy button, error storm dedupe, z-index fix |
| `src/utils/errorHandler.js` | `normalizeAppError()`, `sanitizeText()`, Supabase error mapper |
| 17 UI files | Typed error catch blocks with app codes and raw DB codes |

### Toast Types

| Type | Color | Duration |
|------|-------|----------|
| success | Green gradient | 2500ms |
| warning | Gold gradient | 2500ms |
| info | Blue gradient | 2500ms |
| error | Red gradient | 5000ms |

### Error Storm Prevention

- 3s dedupe window per fingerprint (`appCode|rawCode|sanitizedMessage`)
- Max 3 concurrent error toasts
- 30s fingerprint TTL with auto-cleanup
- Provider value memoized via `useMemo`
- `sanitizeText()` strips Bearer/JWT/password/service_role/postgres URI

### Applied Error Codes (14 areas)

SALE_INSERT_FAILED, OFFLINE_SAVE_FAILED, OFFLINE_SYNC_FAILED, OFFLINE_SYNC_STOCK_CONFLICT, PRODUCT_CREATE_FAILED, PRODUCT_UPDATE_FAILED, PRODUCT_DELETE_FAILED, SALE_UPDATE_FAILED, SALES_FETCH_FAILED, REFUND_FAILED, CASH_SAVE_FAILED, CASH_DELETE_FAILED, CASH_UPDATE_FAILED, EXPENSE_CREATE_FAILED, EXPENSE_UPDATE_FAILED, EXPENSE_DELETE_FAILED, GUIDE_UPDATE_FAILED, GUIDE_FETCH_FAILED, ADMIN_SAVE_FAILED, SCHEDULE_FETCH_FAILED, SCHEDULE_UPDATE_FAILED, SCHEDULE_DELETE_FAILED, PAYROLL_SAVE_FAILED, ATTENDANCE_SAVE_FAILED, ATTENDANCE_UPDATE_FAILED, ATTENDANCE_DELETE_FAILED, CHECKLIST_SAVE_FAILED, EXPORT_FAILED, UNKNOWN_ERROR, NETWORK_ERROR, AUTH_ERROR, SERVER_ERROR

---

## Files Modified (26 total)

### New Files (3)
- `src/utils/errorHandler.js`
- `supabase/migrations/20260914_fix_offline_sync_stock_trigger.sql`
- `supabase/migrations/20260914_add_offline_id_unique_constraints.sql`

### Modified Files (23)
- `src/context/ToastContext.jsx`
- `src/features/guides/guideApi.js`
- `src/features/offline/OfflineStatusBar.jsx`
- `src/features/offline/offlineSync.js`
- `src/pages/SellPage.jsx`
- `src/pages/SalesHistoryPage.jsx`
- `src/pages/SettingsPage.jsx`
- `src/pages/SchedulerPage.jsx`
- `src/pages/SoldProductPage.jsx`
- `src/pages/StaffSoldProductPage.jsx`
- `src/pages/AddProductPage.jsx`
- `src/pages/ExpensesPage.jsx`
- `src/pages/GuidesPage.jsx`
- `src/features/sales/components/SalesTable.jsx`
- `src/features/products/components/ProductForm.jsx`
- `src/features/products/components/ProductListTable.jsx`
- `src/features/products/components/ProductLookup.jsx`
- `src/features/cash/CashManagementModal.jsx`
- `src/components/sales/RefundModal.jsx`
- `src/components/sales/PriceEditModal.jsx`
- `src/components/common/ExportActions.jsx`
- `src/components/attendance/AttendanceModal.jsx`
- `src/components/checklist/ChecklistModal.jsx`

---

## Verification

| Check | Status |
|-------|--------|
| `npm run build` | PASS |
| Production deployed (e76f86f) | PASS |
| DB trigger function applied | PASS |
| offline_sale_id UNIQUE index | PASS |
| offline_group_id regular INDEX | PASS |
| Guide cache localStorage fallback | PASS (Playwright JS confirmed Mr.Moon cached) |
| z-index fix | PASS (9999) |
| Error storm dedupe | PASS (code-level) |