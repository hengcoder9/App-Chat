import { seedDemo } from "./lib/demo";
import { startTelegram } from "./lib/platforms/telegram";
import { startTelegramUser } from "./lib/platforms/telegram-user";

// Runs once when the Node server starts.
seedDemo();
void startTelegram();
void startTelegramUser();
