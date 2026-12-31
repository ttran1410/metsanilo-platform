import { redirect } from "next/navigation";

export default async function Home({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams;
  // A shared link says where it was shared (#1252).
  redirect(typeof from === "string" ? `/fi?from=${encodeURIComponent(from)}` : "/fi");
}
