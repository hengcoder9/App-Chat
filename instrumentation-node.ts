import { startTelegram } from "./lib/platforms/telegram";

// Runs once when the server starts on one machine (never on Vercel): the bot's long polling
// needs a process that keeps running. Sample chats are added on the first inbox load instead.
void startTelegram();
