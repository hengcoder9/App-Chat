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

const where = "Add it in Vercel → Project → Settings → Environment Variables (for Production and Preview), then redeploy.";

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
  const what = name === "MONGODB_URI" ? "the MongoDB database (MONGODB_URI)" : "a private Vercel Blob store with a read-write token (BLOB_READ_WRITE_TOKEN)";
  throw new DeployConfigError(`On Vercel this app needs ${what}, and it isn't set. ${where}`);
}

/** One readable sentence for the login page. */
export function deployEnvMessage(missing: string[]): string {
  const list = missing.map((m) => (m === "AUTH_SECRET" ? "AUTH_SECRET (at least 32 random characters)" : m)).join(", ");
  return `This deployment isn't set up yet. Missing: ${list}. ${where}`;
}
