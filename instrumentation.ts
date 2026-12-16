export async function register() {
  // On Vercel nothing runs at startup: instances come and go, and work is done per request.
  if (process.env.NEXT_RUNTIME === "nodejs" && !process.env.VERCEL) {
    await import("./instrumentation-node");
  }
}
