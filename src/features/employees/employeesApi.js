import { sbSelect } from '../../db/supabaseRest';
import { readFileDatabase } from '../offline/fileDatabase';
import { getMeta } from '../offline/offlineDB';

const EMPLOYEE_CACHE_KEY = 'rg_employees_cache_v1';

function getCachedEmployees() {
  try {
    const cached = localStorage.getItem(EMPLOYEE_CACHE_KEY);
    const parsed = cached ? JSON.parse(cached) : null;
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function saveEmployeesToCache(employees) {
  try {
    localStorage.setItem(EMPLOYEE_CACHE_KEY, JSON.stringify(employees));
  } catch {
    // A local cache failure must not prevent employee data from being used.
  }
}

export async function fetchEmployees({ refresh = false } = {}) {
  if (!navigator.onLine) {
    const snapshot = await readFileDatabase().catch(() => null);
    if (Array.isArray(snapshot?.employees)) return snapshot.employees;
    const offlineEmployees = await getMeta('employees_cache');
    if (Array.isArray(offlineEmployees)) return offlineEmployees;
  }
  const cached = getCachedEmployees();
  if (!refresh && cached) return cached;

  try {
    const rows = await sbSelect('employees', {
      select: 'id,korean_name,english_name,phone',
      order: { column: 'english_name', ascending: true },
      limit: 1000,
    });
    const employees = Array.isArray(rows) ? rows : [];
    saveEmployeesToCache(employees);
    return employees;
  } catch (e) {
    const msg = String(e?.message || e);
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      const snapshot = await readFileDatabase().catch(() => null);
      if (Array.isArray(snapshot?.employees)) return snapshot.employees;
      const offlineEmployees = await getMeta('employees_cache');
      if (Array.isArray(offlineEmployees)) return offlineEmployees;
    }
    if (msg.includes('does not exist') && msg.includes('employees')) {
      saveEmployeesToCache([]);
      return [];
    }
    if (!refresh && cached) return cached;
    throw e;
  }
}
