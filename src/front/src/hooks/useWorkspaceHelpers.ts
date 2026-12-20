import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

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

  const stopDragging = useCallback(() => {
    if (cleanupRef.current) {
      cleanupRef.current();
      cleanupRef.current = null;
    }
  }, []);

  useEffect(() => stopDragging, [stopDragging]);

  const startResize = useCallback(
    (ev: React.MouseEvent) => {
      ev.preventDefault();
      const stage = stageRef.current;
      if (!stage) return;

      stopDragging();
      setDragging(true);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (moveEv: MouseEvent) => {
        const rect = stage.getBoundingClientRect();
        if (rect.width <= 0) return;
        const rightPx = rect.right - moveEv.clientX;
        const pct = Math.max(minPct, Math.min(maxPct, (rightPx / rect.width) * 100));
        setPanelPct(pct);
      };

      const cleanup = () => {
        setDragging(false);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      const onUp = () => {
        cleanup();
        cleanupRef.current = null;
      };

      cleanupRef.current = cleanup;
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [maxPct, minPct, stopDragging]
  );

  const resetPct = useCallback(() => {
    setPanelPct(initialPct);
  }, [initialPct]);

  return {
    panelPct,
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
