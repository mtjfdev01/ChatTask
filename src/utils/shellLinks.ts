/**
 * Cross-app shell URLs (ChatTask ↔ DMS). Keep env-driven so deploys stay independent.
 */
const HANDOFF_HASH_KEY = 'shell_handoff';

export function getDmsAppUrl(): string {
  const raw =
    (import.meta as any).env?.VITE_DMS_APP_URL ||
    (import.meta as any).env?.VITE_ERP_APP_URL ||
    'http://localhost:5173';
  return String(raw).replace(/\/$/, '');
}

function readHandoffTokenFromHash(): string | null {
  try {
    const hash = String(window.location.hash || '').replace(/^#/, '');
    if (!hash) return null;
    const params = new URLSearchParams(hash);
    const token = params.get(HANDOFF_HASH_KEY);
    return token ? String(token).trim() : null;
  } catch {
    return null;
  }
}

function clearHandoffHash(): void {
  try {
    const { pathname, search } = window.location;
    window.history.replaceState(null, '', `${pathname}${search}`);
  } catch {
    /* ignore */
  }
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    return JSON.parse(window.atob(padded));
  } catch {
    return null;
  }
}

/** Consume Chat←DMS handoff token into local ChatTask session storage. */
export function consumeShellHandoffToken(): string | null {
  const token = readHandoffTokenFromHash();
  if (!token) return null;
  try {
    localStorage.setItem('dms_token', token);
    const payload = decodeJwtPayload(token);
    if (payload?.id != null) {
      localStorage.setItem('dmstask_persisted_user_id', String(payload.id));
    }
    if (payload?.email) {
      localStorage.setItem('dms_user_email', String(payload.email));
    }
    localStorage.setItem('dmstask_is_authenticated', 'true');
  } catch {
    /* ignore */
  }
  clearHandoffHash();
  return token;
}

/** Navigate to DMS PWA (same-tab shell swap) with session handoff. */
export function openDmsShell(): void {
  const base = getDmsAppUrl();
  const token =
    (typeof window !== 'undefined' && localStorage.getItem('dms_token')) || '';
  const url = new URL(`${base}/welcome`);
  url.searchParams.set('from', 'chattask');
  if (token) {
    url.hash = `${HANDOFF_HASH_KEY}=${encodeURIComponent(token)}`;
  }
  window.location.assign(url.toString());
}
