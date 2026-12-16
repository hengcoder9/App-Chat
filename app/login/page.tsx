import { redirect } from "next/navigation";
import { getCurrentUser, needsSetup } from "@/lib/auth";
import LoginForm from "@/components/LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/");
  return <LoginForm mode={needsSetup() ? "setup" : "login"} needsCode={Boolean(process.env.SETUP_CODE)} />;
}
