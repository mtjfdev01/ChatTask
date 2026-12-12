import { useEffect, useRef, useCallback } from 'react';

/** Kept for storage key compatibility; inactivity auto-logout is disabled. */
export const INACTIVITY_TIMEOUT_MS = Number.POSITIVE_INFINITY;
export const LAST_ACTIVITY_KEY = 'dmstask_last_activity_timestamp';

interface InactivityTimeoutOptions {
  isAuthenticated: boolean;
  onTimeout: () => Promise<void> | void;
  timeoutMs?: number;
}

/**
 * Session stays alive until the user explicitly signs out.
 * Only syncs logout across tabs when the authenticated-session marker is cleared.
 */
export function useInactivityTimeout({
  isAuthenticated,
  onTimeout,
}: InactivityTimeoutOptions) {
  const isExpiringRef = useRef(false);

  const triggerTimeout = useCallback(async () => {
    if (isExpiringRef.current) return;
    isExpiringRef.current = true;
    try {
      await onTimeout();
    } finally {
      isExpiringRef.current = false;
    }
  }, [onTimeout]);

  useEffect(() => {
    if (!isAuthenticated) return;

    isExpiringRef.current = false;
    if (typeof window !== 'undefined') {
      localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
    }

    const onStorage = (e: StorageEvent) => {
      // Manual logout in another tab only
      if (e.key === 'dmstask_is_authenticated' && !e.newValue) {
        triggerTimeout();
      }
    };

    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
    };
  }, [isAuthenticated, triggerTimeout]);
}
