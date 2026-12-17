import type { Lang } from "./i18n";
import { deployEnvText, platform } from "./i18n/platform";

/*
 * Settings the app can't run without on Vercel. There, the disk is read-only and every request may
 * land on a different short-lived instance, so the one-machine fallbacks (data/db.json, data/ files)
 * would lose data without a word. Instead, a missing setting stops the app with a message naming it.
 */

export const onVercel = () => Boolean(process.env.VERCEL);

/** Thrown when a setting Vercel needs is missing. The login page shows its message. */
export class DeployConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeployConfigError";
  }
}

const where = platform.deployWhere.en;

/** Names of the variables Vercel still needs (empty on one machine, or when all are set). */
export function missingDeployEnv(): string[] {
  if (!onVercel()) return [];
  const missing: string[] = [];
  if (!process.env.MONGODB_URI?.trim()) missing.push("MONGODB_URI");
  if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) missing.push("BLOB_READ_WRITE_TOKEN");
  if ((process.env.AUTH_SECRET ?? "").length < 32) missing.push("AUTH_SECRET");
  return missing;
}

/** Throws DeployConfigError when `name` is needed (on Vercel) but not set. */
export function requireDeployEnv(name: "MONGODB_URI" | "BLOB_READ_WRITE_TOKEN"): void {
  if (!onVercel() || process.env[name]?.trim()) return;
  const need = name === "MONGODB_URI" ? platform.deployNeedsDb : platform.deployNeedsBlob;
  // English here; trPlatform (lib/i18n/platform.ts) shows it in the reader's language.
  throw new DeployConfigError(`${need.en} ${where}`);
}

/** One readable sentence for the login page, in `lang`. */
export function deployEnvMessage(missing: string[], lang: Lang = "en"): string {
  return deployEnvText(lang, missing);
}
