import { Fragment } from "react";
import type { CustomEmojiRange } from "@/lib/types";
import CustomEmoji from "./CustomEmoji";

/*
 * Message text with web addresses made clickable. Telegram and Messenger send most links as plain text
 * (the formatting that marks them is not kept), so they are found here.
 * Only http(s) and bare www./t.me addresses become links, and they open in a new tab without access to
 * this page (noopener noreferrer), so a link in a customer's message can't reach the inbox.
 * Telegram custom emoji (kept from the message's formatting) are drawn over their fallback characters.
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

type Piece = { start: number; end: number; node: (key: number) => React.ReactNode };

/** A message of only 1-3 custom emoji (and spaces) shows them big, as Telegram does. */
function onlyEmoji(text: string, emoji: CustomEmojiRange[]): boolean {
  if (!emoji.length || emoji.length > 3) return false;
  let rest = "";
  let last = 0;
  for (const e of emoji) {
    rest += text.slice(last, e.offset);
    last = e.offset + e.length;
  }
  return !(rest + text.slice(last)).trim();
}

/**
 * `emoji`: Telegram custom emoji in the text (UTF-16 offsets, as JS strings count) and the account to fetch them
 * with; each is drawn over its original characters. One inside a link is left as text (the link wins).
 */
export default function MessageText({ text, className, emoji, acct }: { text: string; className?: string; emoji?: CustomEmojiRange[]; acct?: string }) {
  const pieces: Piece[] = [];
  for (const m of text.matchAll(URL_RE)) {
    let raw = m[0];
    // Keep a closing bracket that belongs to the address, e.g. https://en.wikipedia.org/wiki/X_(Y).
    const trail = raw.match(TRAILING)?.[0] ?? "";
    if (trail && !(trail === ")" && raw.includes("("))) raw = raw.slice(0, raw.length - trail.length);
    const link = href(raw);
    const start = m.index ?? 0;
    if (!link || !raw) continue;
    pieces.push({
      start,
      end: start + raw.length,
      node: (key) => (
        <a key={key} href={link} target="_blank" rel="noopener noreferrer" className="break-all underline decoration-current/40 underline-offset-2 hover:decoration-current">
          {raw}
        </a>
      ),
    });
  }
  const ranges = acct && emoji?.length ? [...emoji].filter((e) => e.offset >= 0 && e.length > 0 && e.offset + e.length <= text.length).sort((a, b) => a.offset - b.offset) : [];
  const big = onlyEmoji(text, ranges);
  for (const e of ranges) {
    const start = e.offset;
    const end = e.offset + e.length;
    // Overlapping a link or an earlier emoji: stays as text.
    if (pieces.some((p) => start < p.end && end > p.start)) continue;
    const chars = text.slice(start, end);
    pieces.push({ start, end, node: (key) => <CustomEmoji key={key} id={e.id} acct={acct!} text={chars} big={big} /> });
  }
  pieces.sort((a, b) => a.start - b.start);

  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const p of pieces) {
    if (p.start > last) parts.push(text.slice(last, p.start));
    parts.push(p.node(p.start));
    last = p.end;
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
