import { Fragment } from "react";

/*
 * Message text with web addresses made clickable. Telegram and Messenger send most links as plain text
 * (the formatting that marks them is not kept), so they are found here.
 * Only http(s) and bare www./t.me addresses become links, and they open in a new tab without access to
 * this page (noopener noreferrer), so a link in a customer's message can't reach the inbox.
 */

// Up to whitespace; trailing punctuation that usually ends a sentence is trimmed off below.
const URL_RE = /\b(?:https?:\/\/|www\.|t\.me\/|telegram\.me\/)[^\s<>"]+/gi;
const TRAILING = /[.,;:!?'")\]}»…]+$/;

function href(raw: string): string | null {
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export default function MessageText({ text, className }: { text: string; className?: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    let raw = m[0];
    // Keep a closing bracket that belongs to the address, e.g. https://en.wikipedia.org/wiki/X_(Y).
    const trail = raw.match(TRAILING)?.[0] ?? "";
    if (trail && !(trail === ")" && raw.includes("("))) raw = raw.slice(0, raw.length - trail.length);
    const link = href(raw);
    const start = m.index ?? 0;
    if (!link || !raw) continue;
    if (start > last) parts.push(text.slice(last, start));
    parts.push(
      <a key={start} href={link} target="_blank" rel="noopener noreferrer" className="break-all underline decoration-current/40 underline-offset-2 hover:decoration-current">
        {raw}
      </a>,
    );
    last = start + raw.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return (
    <p className={className}>
      {parts.map((p, i) => (
        <Fragment key={i}>{p}</Fragment>
      ))}
    </p>
  );
}
