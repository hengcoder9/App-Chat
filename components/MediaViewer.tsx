"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, paths } from "./icons";
import { useLang, useT } from "./LanguageProvider";
import { formatDate, type Lang } from "@/lib/i18n";
import { common } from "@/lib/i18n/common";
import { inbox } from "@/lib/i18n/inbox";

/*
 * Full-screen viewer for a chat's photos and videos: dark blurred backdrop, previous/next through the
 * chat's media (buttons, ← →, swipe), close with ✕ / Esc / backdrop / swipe down, zoom and pan for
 * photos (wheel, double-click or double-tap, pinch, drag), videos play when shown and stop when left.
 * Media URLs are the app's own (/api/files/…, /api/telegram/media?…), so Range requests keep working.
 */

export interface MediaItem {
  url: string;
  kind: "image" | "video";
  /** A GIF (Telegram sends them as silent videos): loops without sound or controls, like in the chat. */
  gif?: boolean;
  /** Tiny blurry copy (data URL), shown until the photo or video loads. */
  preview?: string;
  /** Pixel size of the original, when known: the placeholder takes the box the real one will take. */
  width?: number;
  height?: number;
  name?: string;
  caption?: string;
  sender: string;
  at: number;
}

const ViewerContext = createContext<((url: string) => void) | null>(null);

/** A Telegram photo at chat size (~800 px): what the chat bubble shows; the viewer shows the original. */
export const chatSizeUrl = (url: string) => (url.startsWith("/api/telegram/media?") ? `${url}&size=chat` : url);
const isTelegramMedia = (url: string) => url.startsWith("/api/telegram/media?");

/** Photos (original URLs) whose chat size has loaded in this tab, so the viewer can show it while the original loads. */
const chatShown = new Set<string>();
export const noteChatPhotoShown = (url: string) => void chatShown.add(url);

/** Opens the viewer at this media's URL, or null outside a MediaViewerProvider (then show the media as before). */
export const useMediaViewer = () => useContext(ViewerContext);

export function MediaViewerProvider({ items, children }: { items: MediaItem[]; children: ReactNode }) {
  const [openUrl, setOpenUrl] = useState<string | null>(null);
  const open = useCallback((url: string) => setOpenUrl(url), []);
  // The list can change while open (new messages); keep showing the same item.
  const index = openUrl ? items.findIndex((i) => i.url === openUrl) : -1;
  return (
    <ViewerContext.Provider value={open}>
      {children}
      {index >= 0 && <Viewer items={items} index={index} onIndex={(i) => setOpenUrl(items[i]!.url)} onClose={() => setOpenUrl(null)} />}
    </ViewerContext.Provider>
  );
}

const MIN = 1;
const MAX = 4;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function when(at: number, lang: Lang) {
  const d = new Date(at);
  const today = d.toDateString() === new Date().toDateString();
  const time = formatDate(lang, d, { hour: "2-digit", minute: "2-digit" });
  return today ? time : `${formatDate(lang, d, { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" })}, ${time}`;
}

function Viewer({ items, index, onIndex, onClose }: { items: MediaItem[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const item = items[index]!;
  const count = items.length;
  const hasPrev = index > 0;
  const hasNext = index < count - 1;
  const [shown, setShown] = useState(false);
  const [closing, setClosing] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [broken, setBroken] = useState<string | null>(null);
  // The item whose photo or first video frame is on screen: until then a placeholder stands in.
  const [loaded, setLoaded] = useState<string | null>(null);
  // Zoom and pan of the current photo; drag offset of the whole stage while swiping.
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0 });
  const [drag, setDrag] = useState({ x: 0, y: 0, active: false });
  // The latest zoom, for event handlers that outlive a render (kept in step by every zoom change).
  const zoomRef = useRef(zoom);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setClosing(true);
    // Matches the fade-out below; reduced motion skips straight to it.
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.setTimeout(onClose, reduce ? 0 : 180);
  }, [onClose]);
  const go = useCallback((d: number) => {
    const i = index + d;
    if (i < 0 || i >= count) return;
    // Reset with the change itself, so the next photo never shows for a frame with this one's zoom.
    zoomRef.current = { s: 1, x: 0, y: 0 };
    setZoom({ s: 1, x: 0, y: 0 });
    setDrag({ x: 0, y: 0, active: false });
    onIndex(i);
  }, [index, count, onIndex]);

  // Fresh zoom and drag for every item.
  useEffect(() => {
    zoomRef.current = { s: 1, x: 0, y: 0 };
    setZoom({ s: 1, x: 0, y: 0 });
    setDrag({ x: 0, y: 0, active: false });
  }, [item.url]);

  // Open animation, page scroll lock, focus in and back out.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const raf = requestAnimationFrame(() => setShown(true));
    closeRef.current?.focus();
    return () => {
      cancelAnimationFrame(raf);
      document.body.style.overflow = overflow;
      // No scroll: new messages may have moved the chat; the opener may be gone.
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  // Neighbouring photos load ahead, so next/previous shows them at once. Not Telegram originals: one that
  // isn't stored yet would be a download plus a storage write for a photo that may never be opened (its
  // chat copy, already in the browser cache, stands in until it loads).
  useEffect(() => {
    for (const n of [items[index - 1], items[index + 1]]) if (n?.kind === "image" && !isTelegramMedia(n.url)) new Image().src = n.url;
  }, [items, index]);

  // Keys: Esc, ← →, and Tab kept inside the viewer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "ArrowLeft" && !(e.target instanceof HTMLVideoElement)) { e.preventDefault(); go(-1); }
      else if (e.key === "ArrowRight" && !(e.target instanceof HTMLVideoElement)) { e.preventDefault(); go(1); }
      else if (e.key === "Tab") {
        const dialog = dialogRef.current;
        // Only controls that are actually shown (the side arrows are hidden on phones).
        const f = [...(dialog?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], video[controls]") ?? [])].filter((el) => el.getClientRects().length > 0);
        if (!f.length) return;
        const first = f[0]!;
        const last = f[f.length - 1]!;
        const active = document.activeElement;
        // Focus fell out (a removed arrow button, a click on the backdrop): bring it back in.
        if (!dialog?.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
        else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, go]);

  /** Starts a video when shown. Some browsers (iPhone) refuse sound without a tap: then it plays muted. */
  const startPlayback = useCallback((v: HTMLVideoElement | null) => {
    if (!v) return;
    v.play().catch(() => {
      v.muted = true;
      v.play().catch(() => {});
    });
  }, []);

  /* ---------- zoom (photos) ---------- */

  /**
   * Zooms keeping the point (cx, cy) (client coordinates) under the finger or cursor. `to` is the new scale,
   * or a function of the current one (so fast wheel events each build on the last).
   */
  const zoomAt = useCallback((to: number | ((s: number) => number), cx: number, cy: number) => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = cx - (r.left + r.width / 2);
    const py = cy - (r.top + r.height / 2);
    setZoom((z) => {
      const ns = clamp(typeof to === "function" ? to(z.s) : to, MIN, MAX);
      let next = { s: 1, x: 0, y: 0 };
      if (ns !== 1) {
        const k = ns / z.s;
        const limX = (r.width * (ns - 1)) / 2;
        const limY = (r.height * (ns - 1)) / 2;
        next = { s: ns, x: clamp(px - (px - z.x) * k, -limX, limX), y: clamp(py - (py - z.y) * k, -limY, limY) };
      }
      zoomRef.current = next;
      return next;
    });
  }, []);

  // Wheel zoom needs a non-passive listener (React's onWheel can't preventDefault the page scroll).
  useEffect(() => {
    const el = stageRef.current;
    if (!el || item.kind !== "image") return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const f = Math.exp(-e.deltaY * 0.0025);
      zoomAt((s) => s * f, e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [item.kind, item.url, zoomAt]);

  /* ---------- pointers: pan when zoomed, swipe when not, pinch with two ---------- */

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  // onBackdrop: the press started on the empty stage, not on the media. Taken at pointerdown, because
  // pointer capture makes every later event report the stage as its target.
  const gesture = useRef<{ startX: number; startY: number; zoomX: number; zoomY: number; pinchDist?: number; pinchScale?: number; moved: boolean; onBackdrop?: boolean } | null>(null);
  const lastTap = useRef(0);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const z = zoomRef.current;
    if (pointers.current.size === 2 && item.kind === "image") {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { startX: 0, startY: 0, zoomX: z.x, zoomY: z.y, pinchDist: Math.hypot(a!.x - b!.x, a!.y - b!.y), pinchScale: z.s, moved: true };
      setDrag({ x: 0, y: 0, active: false });
      return;
    }
    gesture.current = { startX: e.clientX, startY: e.clientY, zoomX: z.x, zoomY: z.y, moved: false, onBackdrop: e.target === e.currentTarget || e.target === wrapRef.current };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (g.pinchDist && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      zoomAt((g.pinchScale ?? 1) * (dist / g.pinchDist), (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
      return;
    }
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (Math.abs(dx) + Math.abs(dy) > 6) g.moved = true;
    const z = zoomRef.current;
    if (z.s > 1) {
      const r = stageRef.current?.getBoundingClientRect();
      const limX = r ? (r.width * (z.s - 1)) / 2 : 0;
      const limY = r ? (r.height * (z.s - 1)) / 2 : 0;
      const next = { s: z.s, x: clamp(g.zoomX + dx, -limX, limX), y: clamp(g.zoomY + dy, -limY, limY) };
      zoomRef.current = next;
      setZoom(next);
    } else if (g.moved) {
      // Not zoomed: follow the finger, sideways to change item, down to close.
      setDrag({ x: Math.abs(dx) > Math.abs(dy) ? dx : 0, y: Math.abs(dy) >= Math.abs(dx) && dy > 0 ? dy : 0, active: true });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    if (g.pinchDist) {
      if (pointers.current.size === 1) {
        // One finger still down: carry on as a pan from where it is (no jump).
        const [p] = [...pointers.current.values()];
        const z = zoomRef.current;
        gesture.current = { startX: p!.x, startY: p!.y, zoomX: z.x, zoomY: z.y, moved: true };
      } else if (pointers.current.size === 0) {
        gesture.current = null;
      }
      return;
    }
    gesture.current = null;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    setDrag({ x: 0, y: 0, active: false });
    if (zoomRef.current.s === 1 && g.moved) {
      if (dy > 110 && dy > Math.abs(dx)) close();
      else if (dx < -60 && Math.abs(dx) > Math.abs(dy)) go(1);
      else if (dx > 60 && Math.abs(dx) > Math.abs(dy)) go(-1);
      return;
    }
    if (g.moved) return;
    // A tap: double-tap or double-click zooms a photo; a single tap on the empty backdrop closes.
    const now = Date.now();
    if (item.kind === "image" && now - lastTap.current < 300) {
      lastTap.current = 0;
      zoomAt(zoomRef.current.s > 1 ? 1 : 2.5, e.clientX, e.clientY);
      return;
    }
    lastTap.current = now;
    if (g.onBackdrop) close();
    else if (e.pointerType !== "mouse") setChrome((c) => !c);
  };

  const onPointerCancel = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    gesture.current = null;
    setDrag({ x: 0, y: 0, active: false });
  };

  const visible = shown && !closing;
  const fade = drag.y ? clamp(1 - drag.y / 400, 0.3, 1) : 1;
  const ui = `transition-opacity duration-200 motion-reduce:transition-none ${chrome && visible ? "opacity-100" : "pointer-events-none opacity-0"}`;
  const ready = loaded === item.url;
  // A chat-size photo that already loaded in the chat comes from the browser cache; otherwise only the
  // inline preview, never a new request (each new size would be one more download and stored file).
  const chatCopy = item.kind === "image" && chatShown.has(item.url) && chatSizeUrl(item.url) !== item.url ? chatSizeUrl(item.url) : null;
  const placeholder = ready ? null : (chatCopy ?? item.preview ?? null);
  // The real photo or video is never drawn larger than its own size; with that size known, neither is the
  // placeholder (object-contain then fits it as the real one fits), so nothing shrinks when it loads.
  const w = Number(item.width);
  const h = Number(item.height);
  const natural = w > 0 && h > 0 ? { width: w, maxWidth: "100%", maxHeight: "100%", aspectRatio: `${w} / ${h}` } : null;
  const iconBtn = "grid size-10 place-items-center rounded-full text-white/90 transition hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white/70 disabled:opacity-30";
  const sideBtn = "absolute top-1/2 z-10 hidden size-12 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white backdrop-blur-md transition hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-white/70 sm:grid";

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t(item.kind === "image" ? inbox.photoNofM : inbox.videoNofM, { n: index + 1, count })}
      className="fixed inset-0 z-[100] flex flex-col text-white"
    >
      {/* Backdrop */}
      <div
        className={`absolute inset-0 bg-neutral-950/92 backdrop-blur-xl transition-opacity duration-200 motion-reduce:transition-none ${visible ? "" : "opacity-0"}`}
        style={{ opacity: visible ? fade : 0 }}
        aria-hidden
      />

      {/* Top bar */}
      <header className={`relative z-10 flex items-center gap-2 bg-gradient-to-b from-black/60 to-transparent px-2 pt-[max(env(safe-area-inset-top,0px),0.5rem)] pb-6 sm:px-4 ${ui}`}>
        <button ref={closeRef} type="button" onClick={close} aria-label={t(common.close)} className={iconBtn}>
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[15px] font-semibold">{item.sender}</div>
          <div className="truncate text-xs text-white/60">{when(item.at, lang)}{count > 1 && <span> · {index + 1} / {count}</span>}</div>
        </div>
        <a href={item.url} target="_blank" rel="noreferrer" aria-label={t(inbox.openOriginalNewTab)} title={t(inbox.openOriginal)} className={iconBtn}>
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
        </a>
        <a href={item.url} download={item.name ?? true} aria-label={t(inbox.download)} title={t(inbox.download)} className={iconBtn}>
          <Icon d={paths.download} className="size-5" />
        </a>
      </header>

      {/* Stage */}
      <div
        ref={stageRef}
        className="relative z-0 flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden px-2 select-none sm:px-20"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <div
          ref={wrapRef}
          className={`relative flex h-full w-full items-center justify-center py-2 ${drag.active ? "" : "transition-transform duration-200 ease-out motion-reduce:transition-none"} ${visible ? "scale-100 opacity-100" : "scale-95 opacity-0"}`}
          style={{ transform: `translate(${drag.x}px, ${drag.y}px) scale(${visible ? 1 - drag.y / 2000 : 0.95})`, transitionProperty: "transform, opacity" }}
        >
          {placeholder && broken !== item.url && (
            natural ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center py-2" aria-hidden>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  key={`p:${item.url}`}
                  src={placeholder}
                  alt=""
                  draggable={false}
                  style={natural}
                  className={`h-auto object-contain ${placeholder === chatCopy ? "" : "blur-xl"}`}
                />
              </div>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={`p:${item.url}`}
                src={placeholder}
                alt=""
                aria-hidden
                draggable={false}
                className={`pointer-events-none absolute inset-0 size-full object-contain py-2 ${placeholder === chatCopy ? "" : "blur-xl"}`}
              />
            )
          )}
          {broken === item.url ? (
            <div className="rounded-xl bg-white/10 px-5 py-4 text-sm text-white/80">{t(item.kind === "image" ? inbox.photoCouldntLoad : inbox.videoCouldntLoad)}</div>
          ) : item.kind === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={item.url}
              src={item.url}
              alt={item.name ?? t(inbox.photoAlt)}
              draggable={false}
              ref={(img) => {
                // Already in the cache: load events may have fired before React listened.
                if (img?.complete && img.naturalWidth) setLoaded(item.url);
              }}
              onLoad={() => setLoaded(item.url)}
              onError={() => setBroken(item.url)}
              className={`relative max-h-full max-w-full rounded-md object-contain shadow-2xl ${zoom.s > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
              style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`, transition: gesture.current ? "none" : "transform 160ms ease-out" }}
            />
          ) : (
            <video
              key={item.url}
              ref={startPlayback}
              src={item.url}
              controls={!item.gif}
              loop={item.gif}
              muted={item.gif}
              autoPlay
              playsInline
              preload="metadata"
              onLoadedData={() => setLoaded(item.url)}
              onError={() => setBroken(item.url)}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              // See-through until the first frame, so the preview behind it shows instead of a black box.
              className={`relative max-h-full max-w-full rounded-md object-contain shadow-2xl ${ready || !placeholder ? "bg-black" : ""}`}
            />
          )}
        </div>

        {hasPrev && (
          <button type="button" onClick={() => go(-1)} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} aria-label={t(inbox.previous)} className={`${sideBtn} left-4 ${ui}`}>
            <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m15 18-6-6 6-6" /></svg>
          </button>
        )}
        {hasNext && (
          <button type="button" onClick={() => go(1)} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} aria-label={t(common.next)} className={`${sideBtn} right-4 ${ui}`}>
            <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 18 6-6-6-6" /></svg>
          </button>
        )}
      </div>

      {/* Caption, or room for the home bar */}
      <footer className={`relative z-10 bg-gradient-to-t from-black/70 to-transparent px-4 pt-6 pb-[max(env(safe-area-inset-bottom,0px),0.75rem)] text-center ${ui}`}>
        {item.caption ? (
          <p className="mx-auto line-clamp-3 max-w-2xl text-sm whitespace-pre-wrap text-white/90">{item.caption}</p>
        ) : count > 1 ? (
          <p className="text-xs text-white/50 sm:hidden">{t(inbox.swipeForMore)}</p>
        ) : null}
      </footer>
    </div>,
    document.body,
  );
}

/** The chat's photos and videos in order, for the viewer. */
export function useMediaItems<M extends { at: number; direction: string; text?: string; attachments?: { kind: string; url?: string; name?: string; label?: string; size?: number; preview?: string; width?: number; height?: number }[] }>(
  messages: M[] | undefined,
  senderOf: (m: M) => string,
): MediaItem[] {
  return useMemo(() => {
    const out: MediaItem[] = [];
    for (const m of messages ?? []) {
      for (const a of m.attachments ?? []) {
        if (!a.url || !a.url.startsWith("/")) continue;
        if (a.kind !== "image" && a.kind !== "video") continue;
        out.push({ url: a.url, kind: a.kind, gif: a.kind === "video" && a.label === "GIF", name: a.name, preview: a.preview, width: a.width, height: a.height, caption: m.text || undefined, sender: senderOf(m), at: m.at });
      }
    }
    return out;
  }, [messages, senderOf]);
}
