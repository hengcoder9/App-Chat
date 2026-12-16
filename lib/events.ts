import { EventEmitter } from "node:events";
import type { InboxEvent } from "./types";

// Kept on globalThis so route handlers, instrumentation and hot reloads share one bus.
const g = globalThis as unknown as { __inboxBus?: EventEmitter };
const bus = (g.__inboxBus ??= (() => {
  const e = new EventEmitter();
  e.setMaxListeners(0);
  return e;
})());

export function publish(event: InboxEvent) {
  bus.emit("event", event);
}

export function subscribe(fn: (event: InboxEvent) => void) {
  bus.on("event", fn);
  return () => {
    bus.off("event", fn);
  };
}
