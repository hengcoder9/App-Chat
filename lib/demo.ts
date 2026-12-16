import { publish } from "./events";
import { ingest } from "./ingest";
import { deleteConversation, getConversation, getMeta, listConversations, setMeta } from "./store";
import type { Platform } from "./types";
import { cfg } from "./config";

/* Sample conversations so the inbox is usable before any account is connected. */

export const demoEnabled = () => cfg("DEMO_MODE") !== "false";

const MIN = 60_000;

const SEED: { platform: Platform; chatId: string; title: string; subtitle: string; msgs: [dir: "in" | "out", text: string, minsAgo: number][] }[] = [
  { platform: "messenger", chatId: "demo-fb-1", title: "Sokha Chan", subtitle: "Facebook Messenger", msgs: [
    ["in", "Hi! Is the blue jacket still available?", 190],
    ["out", "Yes it is 🙂 Sizes M and L left.", 185],
    ["in", "Great, can I pick it up tomorrow afternoon?", 12],
  ] },
  { platform: "telegram", chatId: "demo-tg-1", title: "Dara Kim", subtitle: "@darakim", msgs: [
    ["out", "Sent you the invoice for November.", 300],
    ["in", "Got it, thanks! Paying today.", 41],
  ] },
  { platform: "telegram", chatId: "demo-tg-2", title: "Team Ops", subtitle: "Group", msgs: [
    ["in", "Deploy is done, all green ✅", 95],
    ["in", "Can someone check the Messenger webhook logs?", 64],
  ] },
  { platform: "messenger", chatId: "demo-fb-2", title: "Lina Park", subtitle: "Facebook Messenger", msgs: [
    ["in", "What are your opening hours on Sunday?", 1500],
    ["out", "We're open 9:00–17:00 on Sundays.", 1490],
    ["in", "Perfect, see you then!", 1488],
  ] },
  { platform: "telegram", chatId: "demo-tg-3", title: "Vannak Ros", subtitle: "@vannak", msgs: [
    ["in", "📍 Here's the address for the meeting", 2900],
  ] },
];

export function seedDemo() {
  if (!demoEnabled() || getMeta("demo.seeded")) return;
  setMeta("demo.seeded", 1);
  const now = Date.now();
  for (const c of SEED) {
    c.msgs.forEach(([dir, text, ago], i) =>
      ingest({
        platform: c.platform,
        chatId: c.chatId,
        title: c.title,
        subtitle: c.subtitle,
        messageId: `${c.chatId}-${i}`,
        direction: dir,
        text,
        at: now - ago * MIN,
        demo: true,
      }),
    );
  }
}

const REPLIES = ["Sounds good 👍", "Thanks for the quick reply!", "Ok, I'll let you know.", "Can you send more details?", "Perfect 🙌", "Haha, nice"];

export function scheduleDemoReply(conversationId: string, _text: string) {
  setTimeout(() => {
    const c = getConversation(conversationId);
    if (!c) return;
    ingest({
      platform: c.platform,
      chatId: c.externalId,
      direction: "in",
      text: REPLIES[Math.floor(Math.random() * REPLIES.length)],
      messageId: `demo-${Date.now()}`,
      senderName: c.subtitle === "Group" ? "Bopha" : undefined,
    });
  }, 1500 + Math.random() * 1500);
}

export function simulateIncoming(platform: Platform) {
  const candidates = listConversations().filter((c) => c.demo && c.platform === platform);
  const c = candidates[Math.floor(Math.random() * candidates.length)];
  if (!c) return null;
  return ingest({
    platform,
    chatId: c.externalId,
    direction: "in",
    text: ["Hey, are you there?", "Quick question about my order", "Just sent the photos", "Call me when you're free"][Math.floor(Math.random() * 4)],
    messageId: `demo-${Date.now()}`,
    senderName: c.subtitle === "Group" ? "Rithy" : undefined,
  });
}

export function clearDemo() {
  for (const c of listConversations()) if (c.demo) deleteConversation(c.id);
  setMeta("demo.seeded", 1);
  publish({ type: "reset" });
}
