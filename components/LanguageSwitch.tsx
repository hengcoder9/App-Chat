"use client";

import { LANGS, LANG_NAMES } from "@/lib/i18n";
import { useLang } from "./LanguageProvider";

/** "English | ខ្មែរ": a segmented switch with 44px tap targets. Each name shows in its own script. */
export function LanguageSwitch({ full = false, className = "" }: { /** Stretch to the full width (Settings card). */ full?: boolean; className?: string }) {
  const { lang, setLang } = useLang();
  return (
    <div role="radiogroup" aria-label="Language / ភាសា" className={`${full ? "flex w-full" : "inline-flex"} rounded-xl border border-line bg-paper p-1 ${className}`}>
      {LANGS.map((l) => {
        const on = l === lang;
        return (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={on}
            lang={l}
            onClick={() => !on && setLang(l)}
            className={`min-h-11 min-w-[6rem] flex-1 rounded-lg px-4 text-[15px] font-medium transition ${on ? "bg-surface text-ink shadow-sm ring-1 ring-line" : "text-muted hover:text-ink"}`}
          >
            {LANG_NAMES[l]}
          </button>
        );
      })}
    </div>
  );
}
