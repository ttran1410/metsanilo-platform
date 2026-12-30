import { getSafeAdminRedirect } from "@/lib/safe-redirect";
import { AuthFrame } from "./auth-frame";
import { LoginForm } from "./form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[]; changed?: string | string[] }> }) {
  const { next, changed } = await searchParams;
  return <AuthFrame><LoginForm next={getSafeAdminRedirect(typeof next === "string" ? next : null)} passwordChanged={changed === "true"} /></AuthFrame>;
}
