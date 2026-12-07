import { useEffect, useRef } from 'react';

type SwipeNavigationOptions = {
  onSwipeBack: () => void;
  onSwipeForward: () => void;
  /** When false, listeners stay attached but gestures are ignored. Default true. */
  enabled?: boolean;
  /** Min horizontal distance in px */
  threshold?: number;
};

/**
 * WhatsApp-style horizontal swipe:
 * - swipe right → back
 * - swipe left → forward
 */
export function useSwipeNavigation({
  onSwipeBack,
  onSwipeForward,
  enabled = true,
  threshold = 72,
}: SwipeNavigationOptions) {
  const startRef = useRef<{ x: number; y: number; target: EventTarget | null } | null>(null);
  const onBackRef = useRef(onSwipeBack);
  const onForwardRef = useRef(onSwipeForward);
  const enabledRef = useRef(enabled);

  useEffect(() => {
    onBackRef.current = onSwipeBack;
    onForwardRef.current = onSwipeForward;
    enabledRef.current = enabled;
  }, [onSwipeBack, onSwipeForward, enabled]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const isInteractive = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false;
      return Boolean(
        target.closest(
          'input, textarea, select, [contenteditable="true"], audio, video, .no-swipe-nav'
        )
      );
    };

    const onTouchStart = (event: TouchEvent) => {
      if (!enabledRef.current) return;
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      startRef.current = {
        x: touch.clientX,
        y: touch.clientY,
        target: event.target,
      };
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (!enabledRef.current) return;
      const start = startRef.current;
      startRef.current = null;
      if (!start || event.changedTouches.length !== 1) return;
      if (isInteractive(start.target)) return;

      const touch = event.changedTouches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;

      // Horizontal swipe dominant
      if (Math.abs(dx) < threshold) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.35) return;

      if (dx > 0) {
        onBackRef.current();
      } else {
        onForwardRef.current();
      }
    };

    const onTouchCancel = () => {
      startRef.current = null;
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [threshold]);
}
