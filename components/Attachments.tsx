"use client";

import { useState } from "react";
import type { Attachment } from "@/lib/types";
import { Icon, paths } from "./icons";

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
  const [broken, setBroken] = useState(false);
  const muted = out ? "text-white/80" : "text-muted";

  if (!a.url || broken) {
    return <div className={`text-[13px] ${out ? "text-white/90" : "text-ink/80"}`}>{a.label ?? "Attachment"}{broken && <span className={`ml-1 text-[11px] ${muted}`}>(couldn&apos;t load)</span>}</div>;
  }

  if (a.kind === "image") {
    return (
      <a href={a.url} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={a.url} alt={a.name ?? ""} loading="lazy" onError={() => setBroken(true)} className="mb-1 max-h-72 rounded-lg" />
      </a>
    );
  }

  if (a.kind === "audio") {
    return (
      <div className="mb-1 min-w-56">
        <div className={`mb-1 flex items-center gap-1.5 text-[12px] ${muted}`}>
          <Icon d={a.voice ? paths.mic : paths.file} className="size-3.5" />
          <span className="truncate">{a.voice ? "Voice message" : (a.name ?? "Audio")}</span>
          {a.duration ? <span>· {formatDuration(a.duration)}</span> : null}
        </div>
        <audio controls preload="none" src={a.url} onError={() => setBroken(true)} className="h-9 w-full max-w-72" />
      </div>
    );
  }

  if (a.kind === "sticker") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={a.url} alt="Sticker" loading="lazy" onError={() => setBroken(true)} className="mb-1 size-32 object-contain" />;
  }

  if (a.kind === "video") {
    // Small GIFs play by themselves. Everything else loads only when you press play:
    // each video is fetched in full from Telegram, so opening a chat mustn't start them all.
    const gif = a.label === "GIF" && (!a.size || a.size <= 4 * 1024 * 1024);
    return (
      <video
        src={a.url}
        controls={!gif}
        autoPlay={gif}
        loop={gif}
        muted={gif}
        playsInline
        preload={gif ? "auto" : "none"}
        onError={() => setBroken(true)}
        className="mb-1 max-h-72 max-w-full rounded-lg bg-black/5"
      />
    );
  }

  // Locations, links and anything else from another site: open in a new tab (a download link
  // to another site would just navigate away from the inbox).
  if (a.kind !== "file" || !a.url.startsWith("/")) {
    return (
      <a href={a.url} target="_blank" rel="noreferrer" className={`mb-1 block text-[13px] underline underline-offset-2 ${out ? "text-white/90" : "text-ink/80"}`}>
        {a.label ?? a.name ?? "Open attachment"}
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
        <span className="block truncate text-[13px] font-medium">{a.name ?? a.label?.replace(/^📎\s*/, "") ?? "File"}</span>
        <span className={`block text-[11px] ${muted}`}>{[formatBytes(a.size), "Download"].filter(Boolean).join(" · ")}</span>
      </span>
      <Icon d={paths.download} className="size-4 shrink-0 opacity-70" />
    </a>
  );
}
