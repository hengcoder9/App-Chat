"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { AnimationItem, LottiePlayer } from "lottie-web";

/*
 * A Telegram sticker or custom emoji: a WebP image, a WebM video (VP9 with alpha) or an animated Lottie (.tgs,
 * gzipped JSON). Nothing is fetched until it comes near the screen (each first view of a Telegram file needs the
 * account's Telegram connection); "the screen" is the chat's scroller when it's in one ([data-chat-scroller]).
 * Animations play only while on screen, and not at all with "reduce motion" (then the first frame shows). Once it's
 * well off screen for a moment its player (or video) is let go, so a long chat doesn't keep hundreds alive;
 * coming back makes it again from the browser's copy. Until it's ready: the preview, else the fallback. When it
 * can't be shown: a picture preview, else the fallback (an outline preview is only a placeholder).
 */

type Kind = "image" | "video" | "lottie";
/** A Lottie is kept as its unpacked text and parsed for each player (the player changes the data it's given). */
type Loaded = { kind: "image" | "video"; blob?: Blob } | { kind: "lottie"; text: string };

function kindOfMime(mime?: string | null): Kind | null {
  const m = mime?.split(";")[0]?.trim().toLowerCase();
  if (!m) return null;
  if (m === "application/x-tgsticker" || m === "application/gzip" || m === "application/x-gzip") return "lottie";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("image/")) return "image";
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Files fetched here (Lottie, of unknown type, or a Telegram sticker), shared by every sticker/emoji showing the same
 * one; the least recently used go once they add up to more than MAX_BYTES. Keyed by link, except Telegram stickers:
 * by their document id (fileKey), so one sticker under several links (the picker's copy, then the sent message's
 * file) is fetched once.
 */
const files = new Map<string, Promise<Loaded>>();
/** The ones fetched already, so a sticker shown again (e.g. a sent one, once saved) starts from them at once. */
const settled = new Map<string, Loaded>();
const fileBytes = new Map<string, number>();
let totalBytes = 0;
const MAX_BYTES = 24 * 1024 * 1024;

const bytesOf = (l: Loaded) => (l.kind === "lottie" ? l.text.length * 2 : (l.blob?.size ?? 0));

/**
 * A Telegram sticker's cache key by its document id ("&sticker=<id>" on a message's file, "id=<id>" on the picker's
 * copy: both are the same stored file), or null for any other link.
 */
function stickerKey(src: string): string | null {
  const m = /^\/api\/telegram\/media\?(?:.*&)?sticker=(-?\d+)/.exec(src) ?? /^\/api\/telegram\/stickers\/file\?(?:.*&)?id=(-?\d+)/.exec(src);
  return m ? `tg-sticker:${m[1]}` : null;
}

function forget(key: string) {
  files.delete(key);
  settled.delete(key);
  totalBytes -= fileBytes.get(key) ?? 0;
  fileBytes.delete(key);
}

function load(src: string, known: Kind | null, key = src): Promise<Loaded> {
  const had = files.get(key);
  if (had) {
    // Most recently used last.
    files.delete(key);
    files.set(key, had);
    return had;
  }
  const p = fetchFile(src, known);
  files.set(key, p);
  p.then(
    (l) => {
      if (files.get(key) !== p) return;
      settled.set(key, l);
      const n = bytesOf(l);
      fileBytes.set(key, n);
      totalBytes += n;
      for (const k of [...files.keys()]) {
        if (totalBytes <= MAX_BYTES || k === key) break;
        forget(k);
      }
    },
    // A failure isn't kept: the next time it's shown tries again.
    () => files.get(key) === p && forget(key),
  );
  return p;
}

async function fetchFile(src: string, known: Kind | null): Promise<Loaded> {
  let res: Response;
  for (let i = 0; ; i++) {
    res = await fetch(src);
    // Telegram busy (another instance holds the account): the server says when to try again.
    if (res.status !== 503 || i >= 2) break;
    await sleep(Math.min(30, Number(res.headers.get("retry-after")) || 5) * 1000);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get("content-type");
  const buf = new Uint8Array(await res.arrayBuffer());
  const gzip = buf[0] === 0x1f && buf[1] === 0x8b;
  const kind = gzip ? "lottie" : (known ?? kindOfMime(type) ?? "image");
  if (kind !== "lottie") return { kind, blob: new Blob([buf], { type: type ?? "" }) };
  let text: string;
  if (!gzip) text = new TextDecoder().decode(buf);
  else if (typeof DecompressionStream === "undefined") throw new Error("This browser can't unpack animated stickers.");
  else text = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  JSON.parse(text); // Unreadable: fail here (the fallback shows), not in each player.
  return { kind, text };
}

/* Shared IntersectionObservers: one per scroller and margin, not three per sticker. */
type Watcher = (e: IntersectionObserverEntry) => void;
// Several watchers per element: a picker thumbnail watches the same margin twice (load + release).
type Shared = { io: IntersectionObserver; watchers: Map<Element, Set<Watcher>> };
const observers = new WeakMap<object, Map<string, Shared>>();

/**
 * Calls `cb` when `el` comes within `margin` of the chat's scroller (its nearest [data-chat-scroller]: a margin
 * on the window wouldn't reach past the scroller's edge), else of the window, and when it leaves. Returns the undo.
 */
function watch(el: Element, margin: string, cb: Watcher): () => void {
  const root = el.parentElement?.closest("[data-chat-scroller]") ?? null;
  const k: object = root ?? document;
  let byMargin = observers.get(k);
  if (!byMargin) observers.set(k, (byMargin = new Map()));
  let o = byMargin.get(margin);
  if (!o) {
    const watchers = new Map<Element, Set<Watcher>>();
    const io = new IntersectionObserver((entries) => entries.forEach((e) => watchers.get(e.target)?.forEach((w) => w(e))), { root, rootMargin: margin });
    o = { io, watchers };
    byMargin.set(margin, o);
  }
  const mine = o;
  let set = mine.watchers.get(el);
  if (!set) {
    mine.watchers.set(el, (set = new Set()));
    mine.io.observe(el);
  } else {
    // Already observed: a new watcher needs the current state too, which only a fresh observe() reports.
    mine.io.unobserve(el);
    mine.io.observe(el);
  }
  set.add(cb);
  return () => {
    const s = mine.watchers.get(el);
    s?.delete(cb);
    if (!s?.size) {
      mine.io.unobserve(el);
      mine.watchers.delete(el);
    }
  };
}

/** Loading starts this close to the screen… */
const NEAR = "150px 0px";
/** …and the player is let go once it's farther than this for RELEASE_MS (a picker's thumbnail: than NEAR). */
const KEEP = "800px 0px";
const RELEASE_MS = 1500;

let lottiePlayer: Promise<LottiePlayer> | undefined;
/** lottie-web's small SVG-only player, loaded the first time an animated sticker is shown. */
function lottie(): Promise<LottiePlayer> {
  lottiePlayer ??= import("lottie-web/build/player/lottie_light").then((m) => ((m as { default?: LottiePlayer }).default ?? (m as unknown as LottiePlayer)));
  lottiePlayer.catch(() => (lottiePlayer = undefined));
  return lottiePlayer;
}

/**
 * Whether WebM stickers show properly: they need VP9 with transparency, which WebKit (Safari, and every
 * browser on iPhone/iPad) doesn't draw (it would show a black box), so there the preview shows instead.
 */
function webmOk(): boolean {
  const ua = navigator.userAgent;
  const webkitOnly = /AppleWebKit/.test(ua) && !/Chrome\/|Chromium\/|Edg\/|Android/.test(ua);
  return !webkitOnly && document.createElement("video").canPlayType('video/webm; codecs="vp9"') !== "";
}

const REDUCE = "(prefers-reduced-motion: reduce)";
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(REDUCE);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(REDUCE).matches,
    () => false,
  );
}

export default function Sticker({
  src,
  mime,
  preview,
  alt,
  fallback,
  className = "",
  keepFallback = false,
  thumb = false,
}: {
  src: string;
  /** The file's type when known; else Telegram links are fetched to find out, other links are images. */
  mime?: string;
  /** Small data URL shown until it's ready (and, when it's a picture, if it can't be shown). */
  preview?: string;
  alt: string;
  /** Shown while loading without a preview, and instead of the sticker when it can't be shown. */
  fallback: ReactNode;
  /** Display, size (and spacing) of the box. */
  className?: string;
  /** Keep the fallback in the page (invisible) once it's shown, so copying the text keeps it (custom emoji). */
  keepFallback?: boolean;
  /**
   * A thumbnail in a picker (many at once, small): kept only while near the view, and still on its first frame
   * except while the pointer is on it.
   */
  thumb?: boolean;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lottieBox = useRef<HTMLSpanElement>(null);
  const anim = useRef<AnimationItem | null>(null);
  const reduced = useReducedMotion();
  const shareKey = stickerKey(src);
  // Near the screen (or was, a moment ago): load and keep its player. A Telegram sticker fetched already (shown
  // again, e.g. a sent one once it's saved) starts from that copy, without a moment of its fallback.
  const [active, setActive] = useState(() => shareKey !== null && settled.has(shareKey));
  const [visible, setVisible] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(() => (shareKey !== null ? (settled.get(shareKey) ?? null) : null));
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // A direct image/video that failed is tried once more a little later (Telegram may have been busy).
  const [attempt, setAttempt] = useState(0);
  const known = kindOfMime(mime) ?? (src.startsWith("/api/telegram/") ? null : "image");

  // Load when it comes near the screen, let go when it's been well off it a moment; animate only while on it.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setActive(true);
      setVisible(true);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stay = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    const undo = [
      watch(el, NEAR, (e) => {
        if (!e.isIntersecting) return;
        stay();
        setActive(true);
      }),
      watch(el, thumb ? NEAR : KEEP, (e) => {
        if (e.isIntersecting) stay();
        else timer ??= setTimeout(() => {
          timer = undefined;
          setActive(false);
        }, RELEASE_MS);
      }),
      watch(el, "0px", (e) => setVisible(e.isIntersecting)),
    ];
    return () => {
      stay();
      undo.forEach((f) => f());
    };
  }, [failed, thumb]);

  useEffect(() => {
    if (!active) {
      // Off screen: its player or video goes (the lottie effect's cleanup); the preview/fallback shows again.
      setLoaded(null);
      setReady(false);
      return;
    }
    let off = false;
    // A Telegram sticker is fetched (once) into memory even when its type is known: the same file may come under
    // another link later (see stickerKey).
    if ((known === "image" || known === "video") && !shareKey) {
      if (known === "video" && !webmOk()) setFailed(true);
      else setLoaded({ kind: known });
      return;
    }
    load(src, known, shareKey ?? src).then(
      (l) => {
        if (off) return;
        if (l.kind === "video" && !webmOk()) setFailed(true);
        else setLoaded(l);
      },
      () => !off && setFailed(true),
    );
    return () => {
      off = true;
    };
  }, [active, src, known, shareKey]);

  // A fetched image/video is shown from memory.
  useEffect(() => {
    const blob = loaded && "blob" in loaded ? loaded.blob : undefined;
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setObjectUrl(null);
    };
  }, [loaded]);

  // Lottie: one player per sticker, destroyed when it goes away.
  useEffect(() => {
    if (loaded?.kind !== "lottie") return;
    let off = false;
    lottie().then(
      (player) => {
        const container = lottieBox.current;
        if (off || !container) return;
        try {
          // The player changes the data it's given: each sticker gets its own copy of the shared file.
          const a = player.loadAnimation({
            container,
            renderer: "svg",
            loop: true,
            autoplay: false,
            animationData: JSON.parse(loaded.text),
            rendererSettings: { preserveAspectRatio: "xMidYMid meet" },
          });
          anim.current = a;
          a.addEventListener("DOMLoaded", () => !off && setReady(true));
          a.addEventListener("data_failed", () => !off && setFailed(true));
          // With the data given inline it may be set up before the listener is added.
          if (a.isLoaded) setReady(true);
        } catch {
          setFailed(true);
        }
      },
      () => !off && setFailed(true),
    );
    return () => {
      off = true;
      anim.current?.destroy();
      anim.current = null;
    };
  }, [loaded]);

  // Play while on screen (and motion is welcome; a thumbnail: while the pointer is on it); otherwise hold still (with
  // reduced motion, and a thumbnail: on the first frame).
  useEffect(() => {
    if (!ready || failed) return;
    const play = visible && !reduced && (!thumb || hovered);
    const first = reduced || thumb;
    const a = anim.current;
    if (a) {
      if (play) a.play();
      else if (first) a.goToAndStop(0, true);
      else a.pause();
    }
    const v = video.current;
    if (v) {
      if (play) v.play().catch(() => {});
      else {
        v.pause();
        if (first) v.currentTime = 0;
      }
    }
  }, [ready, failed, visible, reduced, thumb, hovered]);

  const mediaError = () => {
    if (attempt === 0) {
      setTimeout(() => setAttempt(1), 5000);
      setAttempt(-1);
    } else if (attempt > 0) setFailed(true);
  };

  // An outline preview (a faint silhouette) is only a placeholder: when it can't be shown, the fallback says what it was.
  const picture = preview && !preview.startsWith("data:image/svg") ? preview : undefined;
  if (failed && !picture) return <>{fallback}</>;

  const waiting = !ready || failed;
  const hidden = ready ? "" : "opacity-0";
  const media = (() => {
    if (!loaded || failed || attempt < 0) return null;
    if (loaded.kind === "lottie") return <span ref={lottieBox} aria-hidden className={`absolute inset-0 block ${hidden}`} />;
    const url = "blob" in loaded && loaded.blob ? objectUrl : src;
    if (!url) return null;
    if (loaded.kind === "video") {
      return (
        <video
          key={attempt}
          ref={video}
          src={url}
          muted
          loop
          playsInline
          autoPlay={!reduced && !thumb}
          preload="auto"
          aria-hidden
          onLoadedData={() => setReady(true)}
          onError={mediaError}
          className={`absolute inset-0 size-full object-contain ${hidden}`}
        />
      );
    }
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        key={attempt}
        src={url}
        alt=""
        aria-hidden
        draggable={false}
        ref={(img) => {
          // Already in the cache: its load event may have fired before React listened.
          if (img?.complete && img.naturalWidth && !ready) setReady(true);
        }}
        onLoad={() => setReady(true)}
        onError={mediaError}
        className={`absolute inset-0 size-full object-contain ${hidden}`}
      />
    );
  })();

  return (
    <span
      ref={box}
      role="img"
      aria-label={alt}
      onPointerEnter={thumb ? (e) => e.pointerType === "mouse" && setHovered(true) : undefined}
      onPointerLeave={thumb ? () => setHovered(false) : undefined}
      className={`relative shrink-0 ${className}`}
    >
      {preview
        ? waiting && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={failed ? picture : preview} alt="" aria-hidden draggable={false} className="pointer-events-none absolute inset-0 size-full object-contain" />
          )
        : (waiting || keepFallback) && (
            // Kept (invisible) under a custom emoji once it shows: selecting and copying the text still gets it.
            <span aria-hidden className={`absolute inset-0 grid place-items-center overflow-visible whitespace-nowrap ${waiting ? "" : "opacity-0"}`}>
              {fallback}
            </span>
          )}
      {media}
    </span>
  );
}
