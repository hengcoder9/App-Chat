"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Platform } from "@/lib/types";
import { formatBytes, formatDuration } from "./Attachments";
import { Icon, paths, platformBg, platformName } from "./icons";

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_RECORD_SECONDS = 10 * 60;

export interface Outgoing {
  text: string;
  file?: File;
  voice?: boolean;
  /** Seconds (voice messages, videos and audio files). */
  duration?: number;
  /** Video size in pixels. */
  width?: number;
  height?: number;
}

interface Recording {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  startedAt: number;
}

/** The first recording format this browser supports that we can send (Ogg/Opus, WebM/Opus or MP4/AAC). */
function recordingType() {
  if (typeof MediaRecorder === "undefined") return null;
  return ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

/** Length (and size, for videos) of a video or audio file, read by the browser; {} when it can't tell in time. */
function mediaInfo(f: File): Promise<Pick<Outgoing, "duration" | "width" | "height">> {
  if (!f.type.startsWith("video/") && !f.type.startsWith("audio/")) return Promise.resolve({});
  return new Promise((resolve) => {
    const el = document.createElement(f.type.startsWith("video/") ? "video" : "audio");
    const url = URL.createObjectURL(f);
    const done = (info: Pick<Outgoing, "duration" | "width" | "height">) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      el.removeAttribute("src");
      resolve(info);
    };
    const timer = setTimeout(() => done({}), 5000);
    el.preload = "metadata";
    el.onerror = () => done({});
    el.onloadedmetadata = () => {
      const v = el as HTMLVideoElement;
      const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : undefined;
      done({ duration, width: v.videoWidth || undefined, height: v.videoHeight || undefined });
    };
    el.src = url;
  });
}

/**
 * Message box: text, one attached file (paperclip, paste or drag and drop) and voice messages (mic).
 * onSend resolves to an error message, or null when the message was accepted.
 */
export function Composer({
  platform,
  demo,
  onSend,
  fileRef,
}: {
  platform: Platform;
  demo?: boolean;
  onSend: (m: Outgoing, onProgress: (p: number) => void) => Promise<string | null>;
  /** Lets the chat view hand over a file dropped anywhere on it. */
  fileRef: React.RefObject<((f: File) => void) | null>;
}) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rec, setRec] = useState<Recording | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** A recorded voice message that didn't go out; it sits in the file slot until it's sent or removed. */
  const [voice, setVoice] = useState<{ file: File; duration: number } | null>(null);
  const recRef = useRef<Recording | null>(null);
  // Refs, not state: they must block a second click or key press before React re-renders.
  const busyRef = useRef(false);
  const startingRef = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    input.current?.focus();
    return () => {
      mounted.current = false;
      // Release the microphone if the chat is closed while recording.
      recRef.current?.stream.getTracks().forEach((t) => t.stop());
      recRef.current = null;
    };
  }, []);

  const pick = useCallback((f: File) => {
    if (busyRef.current || recRef.current) return;
    setError(null);
    if (f.size > MAX_BYTES) return setError(`“${f.name}” is ${formatBytes(f.size)}. Files can be up to 50 MB.`);
    if (!f.size) return setError("That file is empty.");
    setFile(f);
  }, []);
  useEffect(() => {
    fileRef.current = pick;
    return () => {
      fileRef.current = null;
    };
  }, [fileRef, pick]);

  // Thumbnail for images.
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Recording timer, with an automatic stop at the limit.
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => {
      const s = (Date.now() - rec.startedAt) / 1000;
      setElapsed(s);
      if (s >= MAX_RECORD_SECONDS) void finishRecording(true);
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec]);

  /** Sends one message; returns false (and shows why) when it didn't go out. Only one send at a time. */
  async function submit(m: Outgoing) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setError(null);
    setProgress(m.file ? 0 : null);
    try {
      const err = await onSend(m, setProgress);
      if (err) {
        if (mounted.current) setError(err);
        return false;
      }
      return true;
    } finally {
      busyRef.current = false;
      if (mounted.current) setProgress(null);
    }
  }

  async function send() {
    if (busyRef.current || recRef.current) return;
    const body = text.trim();
    if (!body && !file) return;
    if (file && body.length > 1024) return setError("A caption can be up to 1024 characters.");
    const f = file;
    const v = f && voice?.file === f ? voice : null;
    // Clear the box first, so what's on screen is what goes out: reading a video's details takes a
    // moment, and anything typed meanwhile must not be wiped when the send starts.
    setText("");
    setFile(null);
    busyRef.current = true; // until submit takes over
    if (f) setProgress(0); // shows as busy while the details are read
    let info: Pick<Outgoing, "duration" | "width" | "height"> = {};
    try {
      if (f && !v) info = await mediaInfo(f);
    } finally {
      busyRef.current = false;
    }
    const ok = await submit({ text: body, file: f ?? undefined, ...(v ? { voice: true, duration: v.duration } : info) });
    if (!mounted.current) return;
    if (ok) {
      if (v) setVoice(null);
    } else {
      // Give the text and file back so nothing is lost.
      setText((t) => t || body);
      if (f) setFile((cur) => cur ?? f);
    }
    input.current?.focus();
  }

  async function startRecording() {
    if (startingRef.current || recRef.current || busyRef.current) return;
    setError(null);
    const type = recordingType();
    if (!navigator.mediaDevices?.getUserMedia || !type) return setError("This browser can't record audio here. Voice messages need a recent browser over https or localhost.");
    startingRef.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      const name = (e as DOMException)?.name;
      if (mounted.current) setError(name === "NotAllowedError" ? "Microphone access is blocked. Allow it in the browser's site settings, then try again." : name === "NotFoundError" ? "No microphone found." : "Couldn't start the microphone.");
      return;
    } finally {
      startingRef.current = false;
    }
    const release = () => stream.getTracks().forEach((t) => t.stop());
    // The chat was closed (or a recording started) while the browser was asking for the mic.
    if (!mounted.current || recRef.current) return release();
    let r: Recording;
    try {
      const recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32000 });
      r = { recorder, stream, chunks: [], startedAt: Date.now() };
      recorder.ondataavailable = (e) => {
        if (e.data.size) r.chunks.push(e.data);
      };
      // The mic was unplugged or the recorder failed: keep what was recorded.
      recorder.onerror = () => void finishRecording(true, r);
      stream.getAudioTracks()[0]?.addEventListener("ended", () => void finishRecording(true, r));
      recorder.start(250);
    } catch {
      release();
      return setError("Couldn't start recording in this browser.");
    }
    recRef.current = r;
    setElapsed(0);
    setRec(r);
  }

  /** Stops the recording; sends it unless cancelled. Safe to call twice: only the first call does anything. */
  async function finishRecording(sendIt: boolean, which?: Recording) {
    const r = recRef.current;
    if (!r || (which && which !== r)) return;
    recRef.current = null;
    setRec(null);
    const duration = (Date.now() - r.startedAt) / 1000;
    if (r.recorder.state !== "inactive") {
      // The last chunk arrives just before "stop"; don't wait forever if the event never comes.
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 2000);
        r.recorder.addEventListener("stop", () => (clearTimeout(t), resolve()), { once: true });
        try {
          r.recorder.stop();
        } catch {
          clearTimeout(t);
          resolve();
        }
      });
    }
    r.stream.getTracks().forEach((t) => t.stop());
    if (!sendIt || !mounted.current) return;
    if (duration < 0.8) return setError("Too short. Tap the mic, speak, then tap send.");
    if (!r.chunks.length) return setError("Nothing was recorded. Check your microphone and try again.");
    const type = r.recorder.mimeType || r.chunks[0]?.type || "audio/webm";
    const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm";
    const blob = new Blob(r.chunks, { type: type.split(";")[0] });
    const f = new File([blob], `voice.${ext}`, { type: blob.type });
    const ok = await submit({ text: "", file: f, voice: true, duration });
    if (!ok && mounted.current) {
      // Keep the recording: it waits in the file slot, and Send tries again.
      setVoice({ file: f, duration });
      setFile((cur) => cur ?? f);
    }
  }

  const busy = progress !== null;
  const canSend = !busy && (Boolean(text.trim()) || Boolean(file));

  return (
    <footer className="pb-safe border-t border-line bg-white px-2 pt-2 sm:px-4 sm:pt-3">
      <div className="pb-2 sm:pb-3">
      {error && (
        <div role="alert" className="mb-2 flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <span className="flex-1">{error}</span>
          <button onClick={() => setError(null)} aria-label="Dismiss" className="opacity-70 hover:opacity-100"><Icon d={paths.close} className="size-3.5" /></button>
        </div>
      )}

      {file && (
        <div className="mb-2 flex items-center gap-3 rounded-xl border border-line bg-paper/60 p-2">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="" className="size-12 shrink-0 rounded-lg object-cover" />
          ) : (
            <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-white text-muted"><Icon d={paths.file} /></span>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{voice?.file === file ? "🎤 Voice message (not sent yet)" : file.name}</div>
            <div className="text-xs text-muted">
              {voice?.file === file ? `${formatDuration(voice.duration)} · tap send to try again` : `${formatBytes(file.size)}${text.trim() ? " · with caption" : " · add a caption below (optional)"}`}
            </div>
          </div>
          {!busy && (
            <button onClick={() => { setFile(null); setVoice(null); }} aria-label="Remove file" className="rounded-lg p-1.5 text-muted hover:bg-white hover:text-ink"><Icon d={paths.close} className="size-4" /></button>
          )}
        </div>
      )}

      {busy && (
        <div className="mb-2 h-1 overflow-hidden rounded-full bg-paper" role="progressbar" aria-label="Uploading" aria-valuenow={Math.round((progress ?? 0) * 100)}>
          <div className={`h-full ${platformBg(platform)} transition-[width]`} style={{ width: `${Math.max(4, (progress ?? 0) * 100)}%` }} />
        </div>
      )}

      <div className="flex items-end gap-2">
        {rec ? (
          <div className="flex h-11 flex-1 items-center gap-3 rounded-2xl bg-rose-50 px-3">
            <button onClick={() => void finishRecording(false)} aria-label="Cancel recording" title="Cancel" className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-100">
              <Icon d={paths.trash} className="size-5" />
            </button>
            <span className="size-2.5 animate-pulse rounded-full bg-rose-500" />
            <span className="font-mono text-sm text-rose-700 tabular-nums">{formatDuration(elapsed)}</span>
            <span className="truncate text-xs text-rose-700/80">Recording… tap send when you&apos;re done</span>
          </div>
        ) : (
          <>
            <input ref={picker} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); e.target.value = ""; }} />
            <button
              onClick={() => picker.current?.click()}
              disabled={busy}
              aria-label="Attach a file or photo"
              title="Attach a file or photo"
              className="grid size-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-paper hover:text-ink disabled:opacity-40"
            >
              <Icon d={paths.paperclip} className="size-5" />
            </button>
            <div className="flex-1 rounded-2xl bg-paper px-4 py-2.5 focus-within:ring-2 focus-within:ring-messenger/25">
              <textarea
                ref={input}
                rows={1}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onPaste={(e) => {
                  // Office apps and web pages put text and a picture of it on the clipboard: paste the text.
                  if (e.clipboardData.types.includes("text/plain")) return;
                  const f = e.clipboardData.files?.[0];
                  if (f) {
                    e.preventDefault();
                    pick(f);
                  }
                }}
                onKeyDown={(e) => {
                  // On touch screens Enter is a new line, like other chat apps; the send button sends.
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !window.matchMedia("(pointer: coarse)").matches) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder={file ? "Add a caption…" : `Reply via ${platformName(platform)}…`}
                className="field-sizing-content max-h-40 w-full resize-none bg-transparent text-[14.5px] outline-none placeholder:text-muted"
              />
            </div>
          </>
        )}

        {rec ? (
          <button onClick={() => void finishRecording(true)} aria-label="Send voice message" className={`grid size-11 shrink-0 place-items-center rounded-full text-white ${platformBg(platform)}`}>
            <Icon d={paths.send} className="size-5" />
          </button>
        ) : canSend || busy ? (
          <button onClick={() => void send()} disabled={!canSend} aria-label="Send" className={`grid size-11 shrink-0 place-items-center rounded-full text-white transition disabled:opacity-30 ${platformBg(platform)}`}>
            <Icon d={paths.send} className="size-5" />
          </button>
        ) : (
          <button onClick={() => void startRecording()} aria-label="Record a voice message" title="Record a voice message" className={`grid size-11 shrink-0 place-items-center rounded-full text-white transition hover:opacity-90 ${platformBg(platform)}`}>
            <Icon d={paths.mic} className="size-5" />
          </button>
        )}
      </div>
      <p className="mt-1.5 px-1 text-[11px] text-muted pointer-coarse:hidden">
        Enter to send · Shift+Enter for a new line · paste or drop a file to attach
        {platform === "messenger" && !demo && " · Messenger only allows replies within 24 h of the customer's last message"}
      </p>
      {platform === "messenger" && !demo && (
        <p className="mt-1.5 hidden px-1 text-[11px] text-muted pointer-coarse:block">Messenger only allows replies within 24 h of the customer&apos;s last message</p>
      )}
      </div>
    </footer>
  );
}
