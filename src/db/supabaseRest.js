import { isBackendReachabilityKnown, isBrowserOnline, setBackendReachable } from '../features/offline/networkUtils';

function normalizeEnvValue(v) {
  return String(v ?? '')
    .trim()
    .replace(/^['"`]+/, '')
    .replace(/['"`]+$/, '')
    .trim();
}

const SUPABASE_URL = normalizeEnvValue(
  import.meta.env.VITE_SUPABASE_URL ||
    import.meta.env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
).replace(/\/+$/, '');

const SUPABASE_ANON_KEY = normalizeEnvValue(
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
    import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
    ''
);

function hasSupabaseConfig() {
  return !!(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function getSupabaseConfigSummary() {
  let host = '';
  try {
    host = SUPABASE_URL ? new URL(SUPABASE_URL).host : '';
  } catch {
    host = '';
  }
  const keyType = SUPABASE_ANON_KEY.startsWith('sb_publishable_')
    ? 'publishable'
    : SUPABASE_ANON_KEY.startsWith('eyJ')
      ? 'jwt'
      : SUPABASE_ANON_KEY
        ? 'unknown'
        : 'missing';
  const keyLength = SUPABASE_ANON_KEY ? SUPABASE_ANON_KEY.length : 0;
  const projectRef = host.endsWith('.supabase.co') ? host.replace(/\.supabase\.co$/, '') : '';
  return {
    url: SUPABASE_URL,
    host,
    hasAnonKey: Boolean(SUPABASE_ANON_KEY),
    keyType,
    keyLength,
    projectRef,
  };
}

export function isSupabaseConfigured() {
  return hasSupabaseConfig();
}

function buildUrl(path, query) {
  if (!hasSupabaseConfig()) {
    throw new Error('SUPABASE_CONFIG_MISSING');
  }
  const u = new URL(SUPABASE_URL + path);
  if (query) {
    Object.entries(query).forEach(([k, v]) => {
      if (v === undefined || v === null || v === '') return;
      u.searchParams.set(k, String(v));
    });
  }
  return u.toString();
}

let reachabilityProbe = null;

export async function checkSupabaseConnection() {
  if (!isBrowserOnline()) throw new Error('OFFLINE_BACKEND_UNREACHABLE');
  if (!hasSupabaseConfig()) throw new Error('SUPABASE_CONFIG_MISSING');
  if (isBackendReachabilityKnown()) return;
  if (!reachabilityProbe) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    reachabilityProbe = fetch(buildUrl('/rest/v1/products', { select: 'code', limit: 1 }), {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      signal: controller.signal,
    }).then(() => {
      setBackendReachable(true);
    }).catch((error) => {
      setBackendReachable(false);
      throw error;
    }).finally(() => {
      clearTimeout(timer);
      reachabilityProbe = null;
    });
  }
  return reachabilityProbe;
}

async function request(path, { method = 'GET', query, body, headers } = {}) {
  await checkSupabaseConnection();

  const url = String(path || '').startsWith('http') ? String(path) : buildUrl(path, query);

  const baseHeaders = {
    apikey: SUPABASE_ANON_KEY,
    ...(headers || {}),
  };
  baseHeaders.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
  if (body) {
    baseHeaders['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(url, {
      method,
      headers: baseHeaders,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    if (!res.ok) {
      let msg = `SUPABASE_HTTP_${res.status}`;
      try {
        const data = await res.json();
        if (data?.message) msg = String(data.message);
        else if (data?.error) msg = String(data.error);
        else if (data) msg = JSON.stringify(data);
      } catch {
        try {
          const text = await res.text();
          if (text) msg = text;
        } catch {
          // ignore
        }
      }
      throw new Error(msg);
    }

    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch (error) {
    if (error instanceof TypeError || error?.name === 'AbortError') setBackendReachable(false);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function sbSelect(table, { select = '*', filters = [], order, orders, limit, offset } = {}) {
  const query = { select };
  
  // Support multiple sort columns (priority over single 'order')
  if (orders && Array.isArray(orders) && orders.length > 0) {
    const orderParts = orders.map(o => {
      const dir = o.ascending ? 'asc' : 'desc';
      const nulls = o.nulls === 'first' ? '.nullsfirst' : o.nulls === 'last' ? '.nullslast' : '';
      return `${o.column}.${dir}${nulls}`;
    });
    query.order = orderParts.join(',');
  } else if (order?.column) {
    const dir = order.ascending ? 'asc' : 'desc';
    const nulls =
      order.nulls === 'first' ? '.nullsfirst' : order.nulls === 'last' ? '.nullslast' : '';
    query.order = `${order.column}.${dir}${nulls}`;
  }
  
  if (limit != null) query.limit = limit;
  if (offset != null) query.offset = offset;

  const path = `/rest/v1/${table}`;
  const url = new URL(buildUrl(path, query));
  (filters || []).forEach(({ column, op, value }) => {
    url.searchParams.append(column, `${op}.${value}`);
  });
  return request(url.pathname + url.search, { method: 'GET' });
}

export async function sbInsert(table, rows, { returning = 'representation' } = {}) {
  return request(`/rest/v1/${table}`, {
    method: 'POST',
    headers: {
      Prefer: `return=${returning}`,
    },
    body: rows,
  });
}

export async function sbUpsert(
  table,
  rows,
  { onConflict, returning = 'representation', ignoreDuplicates = false } = {}
) {
  const query = onConflict ? { on_conflict: onConflict } : undefined;
  const preferParts = [`return=${returning}`, ignoreDuplicates ? 'resolution=ignore-duplicates' : 'resolution=merge-duplicates'];
  return request(`/rest/v1/${table}`, {
    method: 'POST',
    query,
    headers: {
      Prefer: preferParts.join(','),
    },
    body: rows,
  });
}

export async function sbUpdate(table, values, { filters = [], returning = 'representation' } = {}) {
  const path = `/rest/v1/${table}`;
  const url = new URL(buildUrl(path, {}));
  (filters || []).forEach(({ column, op, value }) => {
    url.searchParams.append(column, `${op}.${value}`);
  });
  return request(url.pathname + url.search, {
    method: 'PATCH',
    headers: {
      Prefer: `return=${returning}`,
    },
    body: values,
  });
}

export async function sbDelete(table, { filters = [], returning = 'minimal' } = {}) {
  const path = `/rest/v1/${table}`;
  const url = new URL(buildUrl(path, {}));
  (filters || []).forEach(({ column, op, value }) => {
    url.searchParams.append(column, `${op}.${value}`);
  });
  return request(url.pathname + url.search, {
    method: 'DELETE',
    headers: {
      Prefer: `return=${returning}`,
    },
  });
}

export async function sbRpc(funcName, params = {}) {
  return request(`/rest/v1/rpc/${funcName}`, {
    method: 'POST',
    body: params,
  });
}

/* ───────────────────────────────────────────────────────
 *  Storage helpers for product photos
 * ─────────────────────────────────────────────────────── */
const PHOTO_BUCKET = 'product-photos';

/**
 * Construct a public URL for a photo object in Storage.
 */
export function getPhotoPublicUrl(objectPath, updatedAt) {
  if (!objectPath) return null;
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
  const url = `${SUPABASE_URL}/storage/v1/object/public/${PHOTO_BUCKET}/${encodedPath}`;
  return updatedAt ? `${url}?v=${encodeURIComponent(updatedAt)}` : url;
}

/**
 * Upload a photo blob to Storage.
 * Returns the object path on success.
 */
export async function uploadPhotoBlob(code, blob, filename = 'detail.webp') {
  if (!hasSupabaseConfig()) throw new Error('SUPABASE_CONFIG_MISSING');
  const objectPath = `${String(code).trim()}/${filename}`;
  const url = `${SUPABASE_URL}/storage/v1/object/${PHOTO_BUCKET}/${objectPath.split('/').map(encodeURIComponent).join('/')}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      apikey: SUPABASE_ANON_KEY,
      'Content-Type': blob.type || 'image/webp',
      'x-upsert': 'true',
    },
    body: blob,
  });

  if (!res.ok) {
    let msg = `PHOTO_UPLOAD_${res.status}`;
    try {
      const data = await res.json();
      if (data?.message) msg = String(data.message);
      else if (data?.error) msg = String(data.error);
    } catch { /* ignore */ }
    throw new Error(msg);
  }

  return objectPath;
}

/**
 * Delete a photo from Storage by object path.
 */
export async function deletePhotoBlob(objectPath) {
  if (!objectPath) return;
  if (!hasSupabaseConfig()) throw new Error('SUPABASE_CONFIG_MISSING');
  const url = `${SUPABASE_URL}/storage/v1/object/${PHOTO_BUCKET}/${objectPath.split('/').map(encodeURIComponent).join('/')}`;

  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      apikey: SUPABASE_ANON_KEY,
    },
  });

  if (!res.ok && res.status !== 404) {
    let msg = `PHOTO_DELETE_${res.status}`;
    try {
      const data = await res.json();
      if (data?.message) msg = String(data.message);
    } catch { /* ignore */ }
    throw new Error(msg);
  }
}
