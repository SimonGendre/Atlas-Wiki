import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

export type ViewportMode = 'phone' | 'tablet' | 'desktop';

export interface ViewportInfo {
  mode: ViewportMode;
  isPhone: boolean;
  isCompact: boolean;
  isTouch: boolean;
}

function readViewportInfo(): ViewportInfo {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return { mode: 'desktop', isPhone: false, isCompact: false, isTouch: false };
  }
  const isPhone = window.matchMedia('(max-width: 768px)').matches;
  const isCompact = window.matchMedia('(max-width: 1024px)').matches;
  const isTouch = window.matchMedia('(pointer: coarse)').matches;
  const mode: ViewportMode = isPhone ? 'phone' : isCompact ? 'tablet' : 'desktop';
  return { mode, isPhone, isCompact, isTouch };
}

/**
 * Shared 3-tier responsive viewport hook synchronized with CSS breakpoints:
 * - phone: <= 768px
 * - tablet: 769px - 1024px
 * - desktop: > 1024px
 */
export function useViewportMode(): ViewportInfo {
  const [info, setInfo] = useState<ViewportInfo>(readViewportInfo);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

    const phoneMq = window.matchMedia('(max-width: 768px)');
    const compactMq = window.matchMedia('(max-width: 1024px)');
    const touchMq = window.matchMedia('(pointer: coarse)');

    const update = () => {
      const next = readViewportInfo();
      setInfo((prev) =>
        prev.mode === next.mode && prev.isTouch === next.isTouch ? prev : next
      );
    };

    update();
    phoneMq.addEventListener('change', update);
    compactMq.addEventListener('change', update);
    touchMq.addEventListener('change', update);

    return () => {
      phoneMq.removeEventListener('change', update);
      compactMq.removeEventListener('change', update);
      touchMq.removeEventListener('change', update);
    };
  }, []);

  return info;
}

interface UseSplitResizeOptions {
  initialPct: number;
  minPct: number;
  maxPct: number;
}

/**
 * Shared vertical split-pane resize handler with automatic window listener and body-style
 * cleanup on unmount.
 */
export function useSplitResize({ initialPct, minPct, maxPct }: UseSplitResizeOptions) {
  const [panelPct, setPanelPct] = useState<number>(initialPct);
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const boundsRef = useRef({ minPct, maxPct });
  boundsRef.current = { minPct, maxPct };

  const stopDragging = useCallback(() => {
    if (cleanupRef.current) {
      cleanupRef.current();
      cleanupRef.current = null;
    }
  }, []);

  useEffect(() => stopDragging, [stopDragging]);

  const startResize = useCallback(
    (ev: React.PointerEvent<HTMLElement>) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      ev.preventDefault();
      const stage = stageRef.current;
      const target = ev.currentTarget;
      const pointerId = ev.pointerId;

      stopDragging();
      setDragging(true);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      document.body.style.touchAction = 'none';

      try {
        target.setPointerCapture(pointerId);
      } catch {
        // Ignore if pointer capture is unsupported (e.g. synthetic test events)
      }

      const updateFromClientX = (clientX: number) => {
        const rect = stage
          ? stage.getBoundingClientRect()
          : { right: window.innerWidth, width: window.innerWidth };
        if (rect.width <= 0) return;
        const { minPct: curMin, maxPct: curMax } = boundsRef.current;
        const rightPx = rect.right - clientX;
        const pct = Math.max(curMin, Math.min(curMax, (rightPx / rect.width) * 100));
        setPanelPct(pct);
      };

      const onMove = (moveEv: PointerEvent) => {
        if (moveEv.pointerId !== pointerId) return;
        updateFromClientX(moveEv.clientX);
      };

      const cleanup = () => {
        setDragging(false);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.body.style.touchAction = '';
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
        target.removeEventListener('lostpointercapture', onLostCapture);
        try {
          if (target.hasPointerCapture(pointerId)) {
            target.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore release errors when element unmounted
        }
      };

      const onEnd = (endEv: PointerEvent) => {
        if (endEv.pointerId !== pointerId) return;
        cleanup();
        cleanupRef.current = null;
      };

      const onLostCapture = () => {
        cleanup();
        cleanupRef.current = null;
      };

      cleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
      target.addEventListener('lostpointercapture', onLostCapture);
    },
    [stopDragging]
  );

  const resetPct = useCallback(() => {
    setPanelPct(initialPct);
  }, [initialPct]);

  const clampedPanelPct = Math.max(minPct, Math.min(maxPct, panelPct));

  return {
    panelPct: clampedPanelPct,
    dragging,
    stageRef,
    startResize,
    resetPct,
  };
}

/**
 * Registers a Cmd/Ctrl+S keyboard shortcut while `enabled` is true.
 * Uses a ref for `onSave` so the window listener stays stable across keystrokes.
 */
export function useSaveShortcut(enabled: boolean, onSave: () => void): void {
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSaveRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
