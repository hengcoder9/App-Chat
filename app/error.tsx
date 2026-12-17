"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { useT } from "@/components/LanguageProvider";
import { common } from "@/lib/i18n/common";

/** A page that failed to render: in the reader's language, with Try again and a way back to the inbox. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useT();
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div role="alert" className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-sm">
        <Logo className="mb-3 size-10" />
        <h1 className="text-lg font-bold tracking-tight">{t(common.somethingWentWrong)}</h1>
        <p className="mt-2 text-sm text-muted">{t(common.errorPageText)}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => retry()}
            className="inline-flex min-h-11 items-center rounded-xl bg-messenger px-4 text-sm font-semibold text-white hover:bg-messenger/90"
          >
            {t(common.tryAgain)}
          </button>
          <Link href="/" className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-sm font-semibold hover:bg-paper">
            {t(common.backToInbox)}
          </Link>
        </div>
      </div>
    </main>
  );
}
