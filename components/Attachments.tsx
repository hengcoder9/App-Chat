"use client";

import { useRef, useState } from "react";
import type { Attachment } from "@/lib/types";
import { Icon, paths } from "./icons";
import { useMediaViewer } from "./MediaViewer";
import { useLang, useT } from "./LanguageProvider";
import { mediaLabel } from "@/lib/i18n/media";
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

/** One attachment inside a message bubble: photo, playable voice/audio/video, or a downloadable file. */
export function AttachmentView({ a, out }: { a: Attachment; out: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const [broken, setBroken] = useState(false);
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
    // eslint-disable-next-line @next/next/no-img-element
    const img = <img src={url} alt={a.name ?? ""} loading="lazy" onError={() => setBroken(true)} className="mb-1 max-h-72 rounded-lg transition duration-150 group-hover:brightness-95" />;
    return view ? (
      <button type="button" onClick={view} aria-label={t(inbox.openName, { name: a.name ?? t(inbox.photo) })} className="group block cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-messenger">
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
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={a.url} alt={t(inbox.sticker)} loading="lazy" onError={() => setBroken(true)} className="mb-1 size-32 object-contain" />;
  }

  if (a.kind === "video") {
    // Small GIFs play by themselves. Everything else loads only when you press play:
    // each video is fetched in full from Telegram, so opening a chat mustn't start them all.
    const gif = a.label === "GIF" && (!a.size || a.size <= 4 * 1024 * 1024);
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
        className={`mb-1 max-h-72 max-w-full rounded-lg bg-black/5 ${gif && view ? "cursor-zoom-in" : ""}`}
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
      <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${out ? "bg-white/20" : "bg-white"}`}>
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
