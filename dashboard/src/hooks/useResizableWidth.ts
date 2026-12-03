import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { SIDEBAR_WIDTH, clampWidth, readWidth, writeWidth } from "@/lib/sidebar-width";

const storage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/**
 * The sidebar's width: drag the handle, use ← / → on it, or double-click it to reset. The width is remembered
 * across visits and kept inside the limits when the window is resized.
 */
export function useResizableWidth() {
  // `preferred` is what the user chose; the width shown is that kept inside the limits of the current window, so a
  // sidebar squeezed by a small window grows back when the window does.
  const [preferred, setPreferred] = useState(() => readWidth(storage(), window.innerWidth));
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const [dragging, setDragging] = useState(false);
  const width = clampWidth(preferred, viewport);
  const max = clampWidth(Number.MAX_SAFE_INTEGER, viewport);
  const latest = useRef(preferred);
  latest.current = preferred;

  const commit = useCallback((px: number) => {
    const next = clampWidth(px, window.innerWidth);
    latest.current = next;
    setPreferred(next);
    return next;
  }, []);

  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const onPointerDown = useCallback(
    (e: PointerEvent) => {
      e.preventDefault();
      const target = e.currentTarget as HTMLElement;
      const aside = target.parentElement;
      const left = aside?.getBoundingClientRect().left ?? 0;
      target.setPointerCapture(e.pointerId);
      setDragging(true);
      const move = (ev: globalThis.PointerEvent) => commit(ev.clientX - left);
      const up = () => {
        target.removeEventListener("pointermove", move);
        target.removeEventListener("pointerup", up);
        target.removeEventListener("pointercancel", up);
        setDragging(false);
        writeWidth(storage(), latest.current);
      };
      target.addEventListener("pointermove", move);
      target.addEventListener("pointerup", up);
      target.addEventListener("pointercancel", up);
    },
    [commit],
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const step = e.key === "ArrowLeft" ? -SIDEBAR_WIDTH.keyboardStep : e.key === "ArrowRight" ? SIDEBAR_WIDTH.keyboardStep : 0;
      if (!step) return;
      e.preventDefault();
      writeWidth(storage(), commit(width + step));
    },
    [commit, width],
  );

  const onDoubleClick = useCallback(() => writeWidth(storage(), commit(SIDEBAR_WIDTH.default)), [commit]);

  return { width, max, dragging, handleProps: { onPointerDown, onKeyDown, onDoubleClick } };
}
