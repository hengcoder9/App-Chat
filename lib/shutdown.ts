/*
 * Clean stop on one machine (Passenger, next start): on SIGTERM / SIGINT every registered cleanup runs
 * (closing Telegram connections and releasing their leases, answering long polls) before the process exits,
 * for at most a few seconds. Never used on Vercel, where instances just stop.
 *
 * Next.js has its own handler for these signals: it closes the HTTP server, then calls process.exit().
 * That can come before an async cleanup is done, so process.exit is held back until the cleanups finish.
 */

type Cleanup = () => Promise<void> | void;

/** The longest the cleanups may hold up the exit. */
const LIMIT_MS = 8_000;

// One registry per process, shared by every bundled copy of this module and kept across hot reloads.
const G = globalThis as unknown as {
  __shutdown?: { handlers: Map<string, Cleanup>; registered: boolean; started: boolean };
};
const S = (G.__shutdown ??= { handlers: new Map(), registered: false, started: false });

/** True once the process has been asked to stop: start nothing new. */
export const shuttingDown = () => S.started;

/** Runs fn when the process is asked to stop. `key`: a later registration under the same key replaces it (hot reload). */
export function onShutdown(key: string, fn: Cleanup): void {
  if (process.env.VERCEL) return;
  S.handlers.set(key, fn);
  if (S.registered) return;
  S.registered = true;
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

function stop(signal: "SIGTERM" | "SIGINT") {
  if (S.started) return;
  S.started = true;
  // Only our listener: nobody else will end the process, so we do once the cleanups are done.
  const alone = process.listenerCount(signal) <= 1;
  const realExit = process.exit.bind(process);
  let done = false;
  const finished = Promise.race([
    Promise.allSettled([...S.handlers.values()].map((fn) => Promise.resolve().then(fn))),
    new Promise<void>((r) => setTimeout(r, LIMIT_MS).unref()),
  ]).then(() => {
    done = true;
  });
  process.exit = ((code?: number | string | null) => {
    if (done) return realExit(code);
    void finished.then(() => realExit(code));
    return undefined as never;
  }) as typeof process.exit;
  if (alone) void finished.then(() => realExit(signal === "SIGINT" ? 130 : 143));
}
