"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DEFAULT_LANG, LANG_COOKIE, LANG_COOKIE_MAX_AGE, tr, type Entry, type Lang, type Vars } from "@/lib/i18n";

type LangContext = {
  lang: Lang;
  /** Saves the choice in the chating_lang cookie and refreshes, so server-rendered text follows too. */
  setLang: (lang: Lang) => void;
  /** Translate in the current language: t(entry, { name: "…" }). */
  t: (entry: Entry, vars?: Vars) => string;
};

const Ctx = createContext<LangContext>({
  lang: DEFAULT_LANG,
  setLang: () => {},
  t: (entry, vars) => tr(DEFAULT_LANG, entry, vars),
});

/** Applies the language to <html> (lang attribute and the lang-km class for the Khmer font rules). */
function applyToDocument(lang: Lang) {
  const html = document.documentElement;
  html.lang = lang;
  html.classList.toggle("lang-km", lang === "km");
}

export function LanguageProvider({ initialLang, children }: { initialLang: Lang; children: React.ReactNode }) {
  const router = useRouter();
  const [lang, setLangState] = useState<Lang>(initialLang);
  // The server's choice wins when it changes (e.g. after a refresh, or the cookie changed in another tab).
  const [seen, setSeen] = useState(initialLang);
  if (seen !== initialLang) {
    setSeen(initialLang);
    setLangState(initialLang);
  }

  const setLang = useCallback(
    (next: Lang) => {
      document.cookie = `${LANG_COOKIE}=${next}; Path=/; Max-Age=${LANG_COOKIE_MAX_AGE}; SameSite=Lax`;
      applyToDocument(next);
      setLangState(next);
      router.refresh();
    },
    [router],
  );

  const value = useMemo<LangContext>(() => ({ lang, setLang, t: (entry, vars) => tr(lang, entry, vars) }), [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The translate function for the current language: const t = useT(); t(auth.signIn). */
export function useT() {
  return useContext(Ctx).t;
}

/** The current language and a way to change it. */
export function useLang() {
  const { lang, setLang } = useContext(Ctx);
  return { lang, setLang };
}
