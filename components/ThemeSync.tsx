"use client";

import { useEffect } from "react";
import { applyTheme, themeChoice } from "./theme";

/** With "follow the device" picked: switch when the device switches between light and dark. */
export function ThemeSync() {
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = () => {
      if (themeChoice() === "system") applyTheme("system");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return null;
}
