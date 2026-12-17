import Link from "next/link";
import { Logo } from "@/components/Logo";
import { tr } from "@/lib/i18n";
import { common } from "@/lib/i18n/common";
import { getLang } from "@/lib/i18n/server-lang";

/** Unknown URLs and notFound(): in the reader's language, with a way back to the inbox. */
export default async function NotFound() {
  const lang = await getLang();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-sm">
        <Logo className="mb-3 size-10" />
        <h1 className="text-lg font-bold tracking-tight">{tr(lang, common.notFoundTitle)}</h1>
        <p className="mt-2 text-sm text-muted">{tr(lang, common.notFoundText)}</p>
        <Link href="/" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-messenger px-4 text-sm font-semibold text-white hover:bg-messenger/90">
          {tr(lang, common.backToInbox)}
        </Link>
      </div>
    </main>
  );
}
