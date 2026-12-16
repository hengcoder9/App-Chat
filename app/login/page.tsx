import { redirect } from "next/navigation";
import { getCurrentUser, needsSetup } from "@/lib/auth";
import { deployEnvMessage, missingDeployEnv, onVercel } from "@/lib/deploy-env";
import LoginForm from "@/components/LoginForm";
import { Logo } from "@/components/Logo";

export const dynamic = "force-dynamic";

/** Why the app can't be used yet (missing settings, database unreachable), or null. */
async function readState(): Promise<{ problem: string } | { signedIn: boolean; setup: boolean }> {
  const missing = missingDeployEnv();
  if (missing.length) return { problem: deployEnvMessage(missing) };
  if ((process.env.AUTH_SECRET ?? "").length < 32) return { problem: "AUTH_SECRET is missing or shorter than 32 characters. Set it in .env.local and restart the app." };
  try {
    const signedIn = Boolean(await getCurrentUser());
    const setup = !signedIn && (await needsSetup());
    if (setup && onVercel() && !process.env.SETUP_CODE) {
      return { problem: "To create the first account on Vercel, set SETUP_CODE (any secret phrase) in the project's environment variables, redeploy, then enter it here." };
    }
    return { signedIn, setup };
  } catch (e) {
    console.error("[login] the app can't start:", e);
    if ((e as Error).name === "DeployConfigError") return { problem: (e as Error).message };
    return {
      problem: onVercel()
        ? "The app can't reach its database right now. Check MONGODB_URI, and that MongoDB Atlas → Network Access allows 0.0.0.0/0. Then reload this page."
        : "The app can't read its data right now. Check the server's log, then reload this page.",
    };
  }
}

export default async function LoginPage() {
  const state = await readState();
  if ("problem" in state) return <SetupProblem message={state.problem} />;
  if (state.signedIn) redirect("/");
  return <LoginForm mode={state.setup ? "setup" : "login"} needsCode={Boolean(process.env.SETUP_CODE)} />;
}

function SetupProblem({ message }: { message: string }) {
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div role="alert" className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-sm">
        <Logo className="mb-3 size-10" />
        <h1 className="text-lg font-bold tracking-tight">Chating isn&apos;t ready yet</h1>
        <p className="mt-2 text-sm text-muted">{message}</p>
      </div>
    </main>
  );
}
