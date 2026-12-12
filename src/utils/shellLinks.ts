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

/** Consume and remove a temporary Chat←DMS handoff token from the URL fragment. */
export function consumeShellHandoffToken(): string | null {
  const token = readHandoffTokenFromHash();
  if (!token) return null;
  clearHandoffHash();
  return token;
}

/** Navigate to DMS PWA (same-tab shell swap) with session handoff. */
export function openDmsShell(): void {
  const base = getDmsAppUrl();
  const url = new URL(`${base}/welcome`);
  url.searchParams.set('from', 'chattask');
  window.location.assign(url.toString());
}
