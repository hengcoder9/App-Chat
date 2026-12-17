"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import Sticker from "./Sticker";
import { useT } from "./LanguageProvider";
import { common } from "@/lib/i18n/common";
import { inbox } from "@/lib/i18n/inbox";
import type { Entry } from "@/lib/i18n";

/*
 * The composer's picker: common Unicode emoji (every chat) and, in your Telegram accounts' chats, that account's
 * stickers (recent, favorites, installed sets; see app/api/telegram/stickers). An emoji goes into the text box at
 * the caret; a sticker is sent at once. No emoji library: a curated list, one string per category, split into
 * emoji with Intl.Segmenter.
 */

/** A sticker picked to send: its Telegram document id, emoji and file type. */
export type StickerPick = { id: string; emoji: string; mime: string };

type StickerItem = StickerPick & { width?: number; height?: number };
type StickerLists = { recent: StickerItem[]; faved: StickerItem[]; sets: { id: string; title: string; items: StickerItem[] }[] };

/** Where the picker's copy of a sticker is served (the same stored file a received or sent sticker uses). */
export const pickerStickerUrl = (acct: string, id: string) => `/api/telegram/stickers/file?id=${id}${acct === "main" ? "" : `&acct=${acct}`}`;

const CATEGORIES: { key: string; icon: string; label: Entry; list: string }[] = [
  {
    key: "smileys",
    icon: "😀",
    label: inbox.emojiSmileys,
    list:
      "😀😃😄😁😆😅🤣😂🙂🙃🫠😉😊😇🥰😍🤩😘😗☺️😚😙🥲😋😛😜🤪😝🤑🤗🤭🫢🫣🤫🤔🫡🤐🤨😐😑😶🫥😏😒🙄😬🤥😌😔😪🤤😴😷🤒🤕🤢🤮🤧🥵🥶🥴😵🤯🤠🥳🥸😎🤓🧐😕🫤😟🙁☹️😮😯😲😳🥺🥹😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈👿💀☠️💩🤡👹👺👻👽👾🤖😺😸😹😻😼😽🙀😿😾🙈🙉🙊" +
      "👶🧒👦👧🧑👱👨🧔👩🧓👴👵🙍🙎🙅🙆💁🙋🧏🙇🤦🤷👮🕵️💂🥷👷🤴👸👳👲🧕🤵👰🤰🤱👼🎅🤶🦸🦹🧙🧚🧛🧜🧝🧞🧟💆💇🚶🧍🧎🏃💃🕺👯🧖👭👫👬💏💑👪🗣️👤👥🫂",
  },
  {
    key: "hands",
    icon: "👋",
    label: inbox.emojiHands,
    list: "👋🤚🖐️✋🖖🫱🫲🫳🫴👌🤌🤏✌️🤞🫰🤟🤘🤙👈👉👆🖕👇☝️🫵👍👎✊👊🤛🤜👏🙌🫶👐🤲🤝🙏✍️💅🤳💪🦾🦿🦵🦶👂🦻👃🧠🫀🫁🦷🦴👀👁️👅👄🫦",
  },
  {
    key: "symbols",
    icon: "❤️",
    label: inbox.emojiSymbols,
    list:
      "❤️🧡💛💚💙💜🤎🖤🤍💔❣️💕💞💓💗💖💘💝💟❤️‍🔥❤️‍🩹💋💯💢💥💫💦💨🕳️💬🗨️🗯️💭💤✨⭐🌟⚡🔥✅☑️✔️❌❎➕➖➗✖️❓❔❕❗‼️⁉️⭕🚫⛔📛🔞🆗🆕🆒🆓🆙🆘" +
      "🔴🟠🟡🟢🔵🟣🟤⚫⚪🟥🟧🟨🟩🟦🟪⬛⬜🔶🔷🔸🔹🔺🔻💠🔘♻️⚠️🔔🔕🎵🎶➡️⬅️⬆️⬇️↩️↪️🔄🔁▶️⏸️⏹️⏭️⏮️⏩⏪🔀©️®️™️#️⃣*️⃣0️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣🔟☮️✝️☪️🕉️☸️✡️☯️☦️🛐♈♉♊♋♌♍♎♏♐♑♒♓🆔⚛️",
  },
  {
    key: "nature",
    icon: "🐶",
    label: inbox.emojiNature,
    list:
      "🐶🐱🐭🐹🐰🦊🐻🐼🐻‍❄️🐨🐯🦁🐮🐷🐽🐸🐵🐔🐧🐦🐤🐣🐥🦆🦅🦉🦇🐺🐗🐴🦄🐝🪱🐛🦋🐌🐞🐜🪰🪲🪳🦟🦗🕷️🦂🐢🐍🦎🦖🦕🐙🦑🦐🦞🦀🐡🐠🐟🐬🐳🐋🦈🦭🐊🐅🐆🦓🦍🦧🦣🐘🦛🦏🐪🐫🦒🦘🦬🐃🐂🐄🐎🐖🐏🐑🦙🐐🦌🐕🐩🦮🐕‍🦺🐈🐈‍⬛🪶🐓🦃🦤🦚🦜🦢🦩🕊️🐇🦝🦨🦡🦫🦦🦥🐁🐀🐿️🦔🐾🐉🐲" +
      "🌵🎄🌲🌳🌴🪵🌱🌿☘️🍀🎍🪴🎋🍃🍂🍁🍄🐚🪨🌾💐🌷🌹🥀🌺🌸🌼🌻🌞🌝🌛🌜🌚🌕🌖🌗🌘🌑🌒🌓🌔🌙🌎🌍🌏🪐☄️🌪️🌈☀️🌤️⛅🌥️☁️🌦️🌧️⛈️🌩️🌨️❄️☃️⛄🌬️💧☔☂️🌊🌫️",
  },
  {
    key: "food",
    icon: "🍔",
    label: inbox.emojiFood,
    list:
      "🍏🍎🍐🍊🍋🍌🍉🍇🍓🫐🍈🍒🍑🥭🍍🥥🥝🍅🍆🥑🥦🥬🥒🌶️🫑🌽🥕🫒🧄🧅🥔🍠🥐🥯🍞🥖🥨🧀🥚🍳🧈🥞🧇🥓🥩🍗🍖🌭🍔🍟🍕🫓🥪🥙🧆🌮🌯🫔🥗🥘🫕🥫🍝🍜🍲🍛🍣🍱🥟🦪🍤🍙🍚🍘🍥🥠🥮🍢🍡🍧🍨🍦🥧🧁🍰🎂🍮🍭🍬🍫🍿🍩🍪🌰🥜🍯" +
      "🥛🍼🫖☕🍵🧃🥤🧋🍶🍺🍻🥂🍷🥃🍸🍹🧉🍾🧊🥄🍴🍽️🥣🥡🥢🧂",
  },
  {
    key: "activities",
    icon: "⚽",
    label: inbox.emojiActivities,
    list:
      "⚽🏀🏈⚾🥎🎾🏐🏉🥏🎱🪀🏓🏸🏒🏑🥍🏏🪃🥅⛳🪁🏹🎣🤿🥊🥋🎽🛹🛼🛷⛸️🥌🎿⛷️🏂🪂🏋️🤼🤸⛹️🤺🤾🏌️🏇🧘🏄🏊🤽🚣🧗🚵🚴🏆🥇🥈🥉🏅🎖️🏵️🎗️🎫🎟️🎪🤹🎭🩰🎨🎬🎤🎧🎼🎹🥁🪘🎷🎺🪗🎸🪕🎻🎲♟️🎯🎳🎮🎰🧩" +
      "🎉🎊🎈🎁🎀🪅🪆🎃🎆🎇🧨🎐🎏🎎🎑🧧",
  },
  {
    key: "travel",
    icon: "✈️",
    label: inbox.emojiTravel,
    list:
      "🚗🚕🚙🚌🚎🏎️🚓🚑🚒🚐🛻🚚🚛🚜🛴🚲🛵🏍️🛺🚨🚔🚍🚘🚖🚡🚠🚟🚃🚋🚞🚝🚄🚅🚈🚂🚆🚇🚊🚉✈️🛫🛬🛩️💺🛰️🚀🛸🚁🛶⛵🚤🛥️🛳️⛴️🚢⚓⛽🚧🚦🚥🚏🗺️🗿🗽🗼🏰🏯🏟️🎡🎢🎠⛲⛱️🏖️🏝️🏜️🌋⛰️🏔️🗻🏕️⛺🛖" +
      "🏠🏡🏘️🏚️🏗️🏭🏢🏬🏣🏤🏥🏦🏨🏪🏫🏩💒🏛️⛪🕌🕍🛕🕋⛩️🛤️🛣️🗾🏞️🌅🌄🌠🌇🌆🏙️🌃🌌🌉🌁",
  },
  {
    key: "objects",
    icon: "💡",
    label: inbox.emojiObjects,
    list:
      "⌚📱📲💻⌨️🖥️🖨️🖱️🕹️💽💾💿📀📷📸📹🎥📽️🎞️📞☎️📟📠📺📻🎙️🎚️🎛️🧭⏱️⏲️⏰🕰️⌛⏳📡🔋🔌💡🔦🕯️🪔🧯💸💵💴💶💷🪙💰💳💎⚖️🪜🧰🪛🔧🔨⚒️🛠️⛏️🪚🔩⚙️🧱⛓️🧲🔫💣🪓🔪🗡️⚔️🛡️🚬⚰️🪦⚱️🏺🔮📿🧿💈⚗️🔭🔬" +
      "🩹🩺💊💉🩸🧬🦠🧫🧪🌡️🧹🪠🧺🧻🚽🚰🚿🛁🧼🪥🪒🧽🪣🧴🛎️🔑🗝️🚪🪑🛋️🛏️🧸🖼️🪞🪟🛍️🛒🪄🏮✉️📩📨📧💌📥📤📦🏷️📪📫📬📭📮📯📜📃📄📑🧾📊📈📉🗒️🗓️📆📅🗑️📇🗃️🗳️🗄️📋📁📂🗂️🗞️📰📓📔📒📕📗📘📙📚📖🔖🧷🔗📎🖇️📐📏🧮📌📍✂️🖊️🖋️✒️🖌️🖍️📝✏️🔍🔎🔏🔐🔒🔓",
  },
];

/** Splits a string into emoji (grapheme clusters); browsers without Intl.Segmenter get a simpler split that keeps sequences whole. */
function graphemes(s: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].map((x) => x.segment);
  }
  const out: string[] = [];
  let joinNext = false;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    // Joined to the one before: ZWJ and what follows it, variation selectors, skin tones, keycaps, tags.
    const attach = cp === 0x200d || cp === 0xfe0f || (cp >= 0x1f3fb && cp <= 0x1f3ff) || cp === 0x20e3 || (cp >= 0xe0020 && cp <= 0xe007f);
    // Flags: two regional indicators.
    const flagHalf = cp >= 0x1f1e6 && cp <= 0x1f1ff && out.length > 0 && /^[\u{1F1E6}-\u{1F1FF}]$/u.test(out[out.length - 1]);
    if (out.length && (attach || joinNext || flagHalf)) out[out.length - 1] += ch;
    else out.push(ch);
    joinNext = cp === 0x200d;
  }
  return out;
}

const RECENT_KEY = "chating.emoji.recent";
const RECENT_MAX = 24;

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 16).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function saveRecent(list: string[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* private mode or full: just not remembered */
  }
}

/** The last tab used (Emoji or Stickers) and each account's last sticker list, kept while the page is open. */
let lastTab: "emoji" | "stickers" = "emoji";
const stickerCache = new Map<string, StickerLists>();

/** Buttons in the panel don't take the focus, so the text box keeps its caret (and a phone keeps its keyboard state). */
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

export function EmojiPicker({
  stickerAcct,
  onEmoji,
  onSticker,
  onClose,
  toggle,
}: {
  /** Your Telegram account whose stickers to offer (that account's chats only); none: emoji only. */
  stickerAcct?: string;
  onEmoji: (emoji: string) => void;
  onSticker: (s: StickerPick) => void;
  onClose: () => void;
  /** The button that opens and closes the panel: a click on it isn't an "outside" click. */
  toggle: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<"emoji" | "stickers">(stickerAcct ? lastTab : "emoji");
  const [recent, setRecent] = useState<string[]>(() => (typeof window === "undefined" ? [] : readRecent()));
  const [category, setCategory] = useState(() => (recent.length ? "recent" : CATEGORIES[0].key));
  const scroller = useRef<HTMLDivElement>(null);

  // Closes on a click or tap outside (the toggle button handles its own) and on Escape.
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || panel.current?.contains(target) || toggle.current?.contains(target)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [onClose, toggle]);

  const lists = useMemo(() => new Map(CATEGORIES.map((c) => [c.key, graphemes(c.list)])), []);
  const shown = category === "recent" ? recent : (lists.get(category) ?? []);

  function pick(e: string) {
    const next = [e, ...readRecent().filter((x) => x !== e)].slice(0, RECENT_MAX);
    // The Recent row doesn't reshuffle under the pointer while it's the one shown.
    if (category !== "recent") setRecent(next);
    saveRecent(next);
    onEmoji(e);
  }

  function showTab(next: "emoji" | "stickers") {
    lastTab = next;
    setTab(next);
  }

  function showCategory(key: string) {
    setCategory(key);
    if (key !== "recent") setRecent(readRecent());
    scroller.current?.scrollTo({ top: 0 });
  }

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={t(stickerAcct ? inbox.emojiAndStickersButton : inbox.emojiButton)}
      className="absolute right-2 bottom-full left-2 z-30 mb-2 flex h-[min(45vh,22rem)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-xl sm:right-auto sm:left-4 sm:w-[26rem]"
    >
      {stickerAcct && (
        <div role="tablist" className="flex shrink-0 gap-1 border-b border-line p-1.5">
          {(["emoji", "stickers"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onMouseDown={keepFocus}
              onClick={() => showTab(k)}
              className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${tab === k ? "bg-paper text-ink" : "text-muted hover:text-ink"}`}
            >
              {t(k === "emoji" ? inbox.pickerTabEmoji : inbox.pickerTabStickers)}
            </button>
          ))}
        </div>
      )}

      {tab === "emoji" ? (
        <>
          <div role="tablist" aria-label={t(inbox.emojiCategories)} className="scroll-thin flex shrink-0 gap-0.5 overflow-x-auto border-b border-line px-1.5 py-1">
            {[...(recent.length ? [{ key: "recent", icon: "🕘", label: inbox.emojiRecent }] : []), ...CATEGORIES].map((c) => (
              <button
                key={c.key}
                type="button"
                role="tab"
                aria-selected={category === c.key}
                aria-label={t(c.label)}
                title={t(c.label)}
                onMouseDown={keepFocus}
                onClick={() => showCategory(c.key)}
                className={`font-chat grid size-9 shrink-0 place-items-center rounded-lg text-xl transition ${category === c.key ? "bg-paper" : "opacity-60 grayscale hover:opacity-100 hover:grayscale-0"}`}
              >
                {c.icon}
              </button>
            ))}
          </div>
          <div ref={scroller} className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
            <div className="px-1.5 pt-0.5 pb-1 text-[11px] font-medium text-muted">{t(category === "recent" ? inbox.emojiRecent : (CATEGORIES.find((c) => c.key === category)?.label ?? inbox.emojiSmileys))}</div>
            <div className="font-chat grid grid-cols-8 sm:grid-cols-9">
              {shown.map((e) => (
                <button
                  key={e}
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => pick(e)}
                  aria-label={e}
                  className="grid aspect-square place-items-center rounded-lg text-[1.6rem] leading-none transition hover:bg-paper active:scale-90"
                >
                  {e}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        stickerAcct && <StickerTab acct={stickerAcct} onSticker={onSticker} />
      )}
    </div>
  );
}

function StickerTab({ acct, onSticker }: { acct: string; onSticker: (s: StickerPick) => void }) {
  const t = useT();
  const [lists, setLists] = useState<StickerLists | null>(() => stickerCache.get(acct) ?? null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // The list kept from last time shows at once; it's asked for again each time the tab opens (the server keeps it ~10 min).
  useEffect(() => {
    let off = false;
    setFailed(false);
    (async () => {
      for (let i = 0; ; i++) {
        const r = await fetch(`/api/telegram/stickers?acct=${encodeURIComponent(acct)}`).catch(() => null);
        if (off) return;
        if (r?.ok) {
          const data = (await r.json().catch(() => null)) as StickerLists | null;
          if (off) return;
          if (data && Array.isArray(data.recent) && Array.isArray(data.faved) && Array.isArray(data.sets)) {
            stickerCache.set(acct, data);
            setLists(data);
            return;
          }
        }
        // Telegram busy (another instance holds the account): once more after the wait the server names.
        if (r?.status === 503 && i === 0) {
          await new Promise((res) => setTimeout(res, Math.min(10, Number(r.headers.get("retry-after")) || 5) * 1000));
          if (off) return;
          continue;
        }
        setFailed(true);
        return;
      }
    })();
    return () => {
      off = true;
    };
  }, [acct, attempt]);

  if (!lists) {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center text-sm text-muted">
        {failed ? (
          <div>
            <p>{t(inbox.stickersError)}</p>
            <button type="button" onMouseDown={keepFocus} onClick={() => setAttempt((a) => a + 1)} className="mt-2 rounded-lg px-3 py-1.5 font-medium text-ink hover:bg-paper">
              {t(common.tryAgain)}
            </button>
          </div>
        ) : (
          <p>{t(inbox.stickersLoading)}</p>
        )}
      </div>
    );
  }

  const sections = [
    ...(lists.recent.length ? [{ key: "recent", title: t(inbox.stickersRecent), items: lists.recent }] : []),
    ...(lists.faved.length ? [{ key: "faved", title: t(inbox.stickersFavorites), items: lists.faved }] : []),
    ...lists.sets.map((s) => ({ key: `set:${s.id}`, title: s.title, items: s.items })),
  ];
  if (!sections.length) return <div className="grid flex-1 place-items-center p-6 text-center text-sm text-muted">{t(inbox.stickersEmpty)}</div>;

  return (
    // data-chat-scroller: the stickers load as they come near this panel's edge, and animate only under the pointer (Sticker.tsx, thumb).
    <div data-chat-scroller className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
      {sections.map((s) => (
        <section key={s.key} className="mb-2">
          <h3 className="truncate px-1.5 pt-0.5 pb-1 text-[11px] font-medium text-muted">{s.title}</h3>
          <div className="grid grid-cols-5 gap-0.5">
            {s.items.map((it) => (
              <button
                key={it.id}
                type="button"
                onMouseDown={keepFocus}
                onClick={() => onSticker({ id: it.id, emoji: it.emoji, mime: it.mime })}
                aria-label={t(inbox.sendStickerLabel, { emoji: it.emoji })}
                title={it.emoji || undefined}
                className="grid aspect-square place-items-center rounded-lg p-1 transition hover:bg-paper active:scale-95"
              >
                <Sticker
                  src={pickerStickerUrl(acct, it.id)}
                  mime={it.mime}
                  alt={it.emoji || t(inbox.sticker)}
                  fallback={<span className="font-chat text-2xl opacity-60">{it.emoji}</span>}
                  className="block size-full"
                  thumb
                />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
