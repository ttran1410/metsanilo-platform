import type { ReactNode } from "react";
import { CustomerMessageRegion } from "./orders/detail/contact-customer";
import { adminFont } from "./ui/admin-font";
import { AdminToastRegion } from "./ui/admin-messages";
import "./ui/admin-controls.css";

/** Every admin page builds its own frame, so what must survive a change of page lives here. */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <>{children}<AdminToastRegion className={adminFont.variable} /><CustomerMessageRegion /></>;
}
