"use client";

import { useEffect } from "react";

/**
 * Keeps phones from zooming the app. The viewport meta tag (user-scalable=no) covers Android;
 * iOS Safari ignores it, so pinch gestures and double-tap zoom are blocked here as well.
 */
export function NoZoom() {
  useEffect(() => {
    const stop = (e: Event) => e.preventDefault();
    const pinch = (e: TouchEvent) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    let lastTouchEnd = 0;
    const doubleTap = (e: TouchEvent) => {
      const now = Date.now();
      // A second tap within 300 ms would zoom; inputs keep their own double-tap (select a word).
      const t = e.target as HTMLElement | null;
      if (now - lastTouchEnd < 300 && !t?.closest("input, textarea, [contenteditable]")) e.preventDefault();
      lastTouchEnd = now;
    };
    document.addEventListener("gesturestart", stop, { passive: false });
    document.addEventListener("gesturechange", stop, { passive: false });
    document.addEventListener("touchmove", pinch, { passive: false });
    document.addEventListener("touchend", doubleTap, { passive: false });
    return () => {
      document.removeEventListener("gesturestart", stop);
      document.removeEventListener("gesturechange", stop);
      document.removeEventListener("touchmove", pinch);
      document.removeEventListener("touchend", doubleTap);
    };
  }, []);
  return null;
}
