import type { Locale } from "@/lib/format";

export function NoShopPage({ locale }: { locale: Locale }) {
  return <main className="shell py-12"><div className="card">{locale === "fi" ? "Kauppaa ei ole määritetty." : "Shop is not configured."}</div></main>;
}
