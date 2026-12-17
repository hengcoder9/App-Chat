/*
 * Light / dark mode. The choice ("light", "dark" or "system" = follow the device) is kept per device
 * in localStorage; <html data-theme> holds the mode in use, and app/globals.css switches the named
 * colors (ink, paper, surface, line, muted) and Tailwind's dark: variant on it.
 * app/layout.tsx runs THEME_SCRIPT before the page is drawn, so there's no flash of the wrong mode.
 */

export type ThemeChoice = "light" | "dark" | "system";
export const THEME_KEY = "chating.theme";

/** Browser bar / phone status bar color for each mode (matches --color-surface). */
const BAR = { light: "#ffffff", dark: "#161b22" } as const;

const prefersDark = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;

export function themeChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/** Applies the mode for a choice to the page (data-theme and the browser bar color). */
export function applyTheme(choice: ThemeChoice = themeChoice()) {
  const mode = choice === "system" ? (prefersDark() ? "dark" : "light") : choice;
  document.documentElement.dataset.theme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR[mode]);
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    if (choice === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    /* private mode: applies until the page is reloaded */
  }
  applyTheme(choice);
}

/** Inline in <head>: the same as applyTheme(), before the page is drawn. */
export const THEME_SCRIPT = `try{var c=localStorage.getItem(${JSON.stringify(THEME_KEY)});var d=c==="dark"||(c!=="light"&&window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light";var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",d?${JSON.stringify(BAR.dark)}:${JSON.stringify(BAR.light)})}catch(e){}`;
