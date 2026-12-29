import { redirect } from "next/navigation";
import { productUrl } from "../../url-state";

/** The page before #952. A product is now changed on its own page. */
export default async function ProductEditPage({ params }: { params: Promise<{ id: string }> }) {
  redirect(productUrl((await params).id));
}
