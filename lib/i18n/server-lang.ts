import { cookies, headers } from "next/headers";
import { LANG_COOKIE, DEFAULT_LANG, pickLang, tr, type Entry, type Lang, type Vars } from "./index";

/**
 * The language of the current request (server components, route handlers, lib code called from them):
 * the chating_lang cookie, else Accept-Language ("km…" → Khmer), else English.
 * Outside a request (background jobs, polling) there are no cookies: returns "en".
 */
export async function getLang(): Promise<Lang> {
  try {
    const [c, h] = await Promise.all([cookies(), headers()]);
    return pickLang(c.get(LANG_COOKIE)?.value, h.get("accept-language"));
  } catch {
    return DEFAULT_LANG;
  }
}

/** Translate on the server for the current request: tr(await getLang(), entry, vars). */
export async function trs(entry: Entry, vars?: Vars): Promise<string> {
  return tr(await getLang(), entry, vars);
}
