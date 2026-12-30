import type { ReactNode } from "react";
import Link from "next/link";
import { adminFont } from "../ui/admin-font";
import "./auth.css";

/** The page around signing in and choosing the first own password (#962). It has no menu, because nothing in it would open yet. */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className={`ui-auth ${adminFont.variable}`}>
      <p className="ui-auth-brand"><span className="admin-brand-mark" aria-hidden="true"><i /><i /><i /></span>Metsänilo</p>
      <section className="ui-auth-card">{children}</section>
      <Link href="/fi">Open the shop page</Link>
    </main>
  );
}
