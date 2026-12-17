import { redirect } from "next/navigation";
import { getCurrentUser, needsSetup } from "@/lib/auth";
import { deployEnvMessage, missingDeployEnv, onVercel } from "@/lib/deploy-env";
import LoginForm from "@/components/LoginForm";
import { Logo } from "@/components/Logo";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { getLang } from "@/lib/i18n/server-lang";
import { tr, type Lang } from "@/lib/i18n";
import { auth } from "@/lib/i18n/auth";
import { trPlatform } from "@/lib/i18n/platform";

export const dynamic = "force-dynamic";

/** Why the app can't be used yet (missing settings, database unreachable), or null. */
async function readState(lang: Lang): Promise<{ problem: string } | { signedIn: boolean; setup: boolean }> {
  const missing = missingDeployEnv();
  if (missing.length) return { problem: deployEnvMessage(missing, lang) };
  if ((process.env.AUTH_SECRET ?? "").length < 32) return { problem: tr(lang, auth.authSecretMissing) };
  try {
    const signedIn = Boolean(await getCurrentUser());
    const setup = !signedIn && (await needsSetup());
    if (setup && onVercel() && !process.env.SETUP_CODE) {
      return { problem: tr(lang, auth.setupCodeNeededOnVercel) };
    }
    return { signedIn, setup };
  } catch (e) {
    console.error("[login] the app can't start:", e);
    if ((e as Error).name === "DeployConfigError") return { problem: trPlatform(lang, (e as Error).message) };
    return {
      problem: onVercel()
        ? tr(lang, auth.databaseUnreachable)
        : tr(lang, auth.dataUnreadable),
    };
  }
}

export default async function LoginPage() {
  const lang = await getLang();
  const state = await readState(lang);
  if ("problem" in state) return <SetupProblem title={tr(lang, auth.notReadyTitle)} message={state.problem} />;
  if (state.signedIn) redirect("/");
  return <LoginForm mode={state.setup ? "setup" : "login"} needsCode={Boolean(process.env.SETUP_CODE)} />;
}

function SetupProblem({ title, message }: { title: string; message: string }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div role="alert" className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-sm">
        <Logo className="mb-3 size-10" />
        <h1 className="text-lg font-bold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted">{message}</p>
      </div>
      <LanguageSwitch className="mt-5" />
    </main>
  );
}
