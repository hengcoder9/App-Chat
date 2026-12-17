"use client";

import { useRef, useState, type CSSProperties } from "react";
import type { Attachment } from "@/lib/types";
import { Icon, paths } from "./icons";
import { chatSizeUrl, noteChatPhotoShown, useMediaViewer } from "./MediaViewer";
import { useLang, useT } from "./LanguageProvider";
import { mediaLabel } from "@/lib/i18n/media";
import Sticker from "./Sticker";
import { inbox } from "@/lib/i18n/inbox";

export function formatBytes(n?: number) {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function formatDuration(s?: number) {
  if (s == null || !Number.isFinite(s)) return "";
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

/** Tallest photo or video in a bubble, in px (the old max-h-72). */
const MAX_H = 288;

/**
 * The box a photo or video takes before it loads, from its pixel size: no jump when it arrives.
 * Null when the size isn't known (older messages, Messenger): then the media sizes itself as before.
 */
function boxOf(a: Attachment): CSSProperties | null {
  const w = Number(a.width);
  const h = Number(a.height);
  if (!(w > 0 && h > 0)) return null;
  // Natural size, scaled down to MAX_H tall; very narrow ones keep a usable width (and get cropped).
  return { width: Math.max(80, Math.min(w, Math.round((MAX_H * w) / h))), aspectRatio: `${w} / ${h}`, maxHeight: MAX_H };
}

/** The tiny inline preview, blurred, filling its box (scaled up a little so the blur has no soft edge). */
function Preview({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" aria-hidden draggable={false} className="pointer-events-none absolute inset-0 size-full scale-110 object-cover blur-md" />;
}

/** One attachment inside a message bubble: photo, playable voice/audio/video, or a downloadable file. */
export function AttachmentView({ a, out }: { a: Attachment; out: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const [broken, setBroken] = useState(false);
  // Photo: the real image has loaded. Video: it has been started (or a GIF's first frame is in).
  const [loaded, setLoaded] = useState(false);
  const viewer = useMediaViewer();
  const inlineVideo = useRef<HTMLVideoElement>(null);
  const muted = out ? "text-white/80" : "text-muted";

  if (!a.url || broken) {
    return <div className={`text-[13px] ${out ? "text-white/90" : "text-ink/80"}`}>{mediaLabel(lang, a.label) ?? t(inbox.attachment)}{broken && <span className={`ml-1 text-[11px] ${muted}`}>{t(inbox.couldntLoad)}</span>}</div>;
  }

  const url = a.url;
  // In a chat, photos and videos open the full-screen viewer; elsewhere they behave as before.
  const view = viewer && url.startsWith("/") ? () => viewer(url) : null;

  if (a.kind === "image") {
    const box = boxOf(a);
    // Telegram photos come at chat size (~800 px, much smaller than an original); the viewer loads the original.
    // Only photos received since sizes are recorded (box known): older ones keep the URL whose original is
    // already stored (some with their info only in a storage sidecar) and in the browser cache.
    const src = box ? chatSizeUrl(url) : url;
    const onLoad = () => {
      setLoaded(true);
      if (src !== url) noteChatPhotoShown(url);
    };
    const real = (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={a.name ?? ""}
        loading="lazy"
        ref={(img) => {
          // Already in the cache: its load event may have fired before React listened.
          if (img?.complete && img.naturalWidth && !loaded) onLoad();
        }}
        onLoad={onLoad}
        onError={() => setBroken(true)}
        className={
          box
            ? `absolute inset-0 size-full object-cover transition duration-300 group-hover:brightness-95 ${loaded ? "opacity-100" : "opacity-0"}`
            : "mb-1 max-h-72 rounded-lg transition duration-150 group-hover:brightness-95"
        }
      />
    );
    // With a known size: a fixed box showing the blurred preview, the photo fading in over it.
    const img = box ? (
      <span className="relative mb-1 block max-w-full overflow-hidden rounded-lg bg-black/5 dark:bg-white/5" style={box}>
        {a.preview && <Preview src={a.preview} />}
        {real}
      </span>
    ) : (
      real
    );
    return view ? (
      <button type="button" onClick={view} aria-label={t(inbox.openName, { name: a.name ?? t(inbox.photo) })} className="group block max-w-full cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-messenger">
        {img}
      </button>
    ) : (
      <a href={url} target="_blank" rel="noreferrer">
        {img}
      </a>
    );
  }

  if (a.kind === "audio") {
    return (
      <div className="mb-1 min-w-56">
        <div className={`mb-1 flex items-center gap-1.5 text-[12px] ${muted}`}>
          <Icon d={a.voice ? paths.mic : paths.file} className="size-3.5" />
          <span className="truncate">{a.voice ? t(inbox.voiceMessage) : (a.name ?? t(inbox.audio))}</span>
          {a.duration ? <span>· {formatDuration(a.duration)}</span> : null}
        </div>
        <audio controls preload="none" src={a.url} onError={() => setBroken(true)} className="h-9 w-full max-w-72" />
      </div>
    );
  }

  if (a.kind === "sticker") {
    // Telegram stickers may be images, videos or animations (Sticker.tsx); Messenger's are images.
    const label = mediaLabel(lang, a.label) ?? t(inbox.sticker);
    return (
      <Sticker
        src={url}
        mime={a.mime}
        preview={a.preview}
        alt={label}
        fallback={<span className={`text-[13px] ${out ? "text-white/90" : "text-ink/80"}`}>{label}</span>}
        className="mb-1 block size-32"
      />
    );
  }

  if (a.kind === "video") {
    // Small GIFs play by themselves. Everything else loads only when you press play:
    // each video is fetched in full from Telegram, so opening a chat mustn't start them all.
    const gif = a.label === "GIF" && (!a.size || a.size <= 4 * 1024 * 1024);
    const box = boxOf(a);
    if (box) return <SizedVideo a={a} url={url} box={box} gif={gif} view={view} started={loaded} onStart={() => setLoaded(true)} onError={() => setBroken(true)} />;
    const player = (
      <video
        ref={inlineVideo}
        src={url}
        controls={!gif}
        autoPlay={gif}
        loop={gif}
        muted={gif}
        playsInline
        preload={gif ? "auto" : "none"}
        onError={() => setBroken(true)}
        onClick={gif && view ? view : undefined}
        className={`mb-1 max-h-72 max-w-full rounded-lg bg-black/5 dark:bg-white/5 ${gif && view ? "cursor-zoom-in" : ""}`}
      />
    );
    if (!view || gif) return player;
    // A video keeps its own player here, plus a button to watch it full screen in the viewer.
    return (
      <div className="group relative">
        {player}
        <button
          type="button"
          // The viewer plays its own copy: stop this one, so they don't play over each other.
          onClick={() => {
            inlineVideo.current?.pause();
            view();
          }}
          aria-label={t(inbox.openFullScreen)}
          title={t(inbox.openFullScreen)}
          className="absolute top-2 right-2 grid size-8 place-items-center rounded-full bg-black/55 text-white opacity-90 backdrop-blur-sm transition hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-white sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
          </svg>
        </button>
      </div>
    );
  }

  // Locations, links and anything else from another site: open in a new tab (a download link
  // to another site would just navigate away from the inbox).
  if (a.kind !== "file" || !a.url.startsWith("/")) {
    return (
      <a href={a.url} target="_blank" rel="noreferrer" className={`mb-1 block text-[13px] underline underline-offset-2 ${out ? "text-white/90" : "text-ink/80"}`}>
        {mediaLabel(lang, a.label) ?? a.name ?? t(inbox.openAttachment)}
      </a>
    );
  }

  // Files: a card that downloads the file.
  return (
    <a
      href={a.url}
      download={a.name ?? true}
      className={`mb-1 flex min-w-52 items-center gap-2.5 rounded-xl px-2.5 py-2 ${out ? "bg-white/15 hover:bg-white/25" : "bg-paper hover:bg-line/60"}`}
    >
      <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${out ? "bg-white/20" : "bg-surface"}`}>
        <Icon d={paths.file} className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{a.name ?? a.label?.replace(/^📎\s*/, "") ?? t(inbox.file)}</span>
        <span className={`block text-[11px] ${muted}`}>{[formatBytes(a.size), t(inbox.download)].filter(Boolean).join(" · ")}</span>
      </span>
      <Icon d={paths.download} className="size-4 shrink-0 opacity-70" />
    </a>
  );
}

/** The button that opens a video in the full-screen viewer (top right of the inline player). */
function FullScreenButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t(inbox.openFullScreen)}
      title={t(inbox.openFullScreen)}
      className="absolute top-2 right-2 z-10 grid size-8 place-items-center rounded-full bg-black/55 text-white opacity-90 backdrop-blur-sm transition hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-white sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
    >
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
      </svg>
    </button>
  );
}

/**
 * A video whose size is known: a fixed box with the blurred preview and a play button (plus length and size),
 * so the chat shows something at once without downloading anything. Pressing play starts the real player.
 * GIFs play by themselves over the preview.
 */
function SizedVideo({
  a,
  url,
  box,
  gif,
  view,
  started,
  onStart,
  onError,
}: {
  a: Attachment;
  url: string;
  box: CSSProperties;
  gif: boolean;
  view: (() => void) | null;
  started: boolean;
  onStart: () => void;
  onError: () => void;
}) {
  const { lang } = useLang();
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const info = [formatDuration(a.duration), formatBytes(a.size)].filter(Boolean).join(" · ");
  return (
    <div className="group relative mb-1 max-w-full overflow-hidden rounded-lg bg-black/80" style={box}>
      {a.preview && !(gif && started) && <Preview src={a.preview} />}
      <video
        ref={video}
        src={url}
        controls={!gif && started}
        autoPlay={gif}
        loop={gif}
        muted={gif}
        playsInline
        // Nothing is fetched until play (a GIF: right away, it's small).
        preload={gif ? "auto" : "none"}
        onLoadedData={gif ? onStart : undefined}
        onError={onError}
        onClick={gif && view ? view : undefined}
        // Not hidden before its first frame: a video with no frame yet is see-through (the preview shows), and
        // where autoplay is refused (iPhone Low Power Mode) the browser's own play button stays visible.
        className={`absolute inset-0 size-full object-contain ${gif && view ? "cursor-zoom-in" : ""}`}
      />
      {!gif && !started && (
        <button
          type="button"
          onClick={() => {
            onStart();
            // Still inside the tap, so browsers allow sound.
            video.current?.play().catch(() => {});
          }}
          aria-label={mediaLabel(lang, a.label) ?? a.name ?? t(inbox.attachment)}
          className="absolute inset-0 grid place-items-center text-white focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
        >
          <span className="grid size-12 place-items-center rounded-full bg-black/55 backdrop-blur-sm transition group-hover:bg-black/70">
            <svg viewBox="0 0 24 24" className="ml-0.5 size-6" fill="currentColor" aria-hidden>
              <path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5Z" />
            </svg>
          </span>
          {info && <span className="absolute bottom-2 left-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium backdrop-blur-sm">{info}</span>}
        </button>
      )}
      {view && !gif && (
        <FullScreenButton
          // The viewer plays its own copy: stop this one, so they don't play over each other.
          onClick={() => {
            video.current?.pause();
            view();
          }}
        />
      )}
    </div>
  );
}
