import { redirect } from "next/navigation";

/** The page before #952. A product is now added from the list. */
export default function ProductCreatePage() {
  redirect("/admin/products");
}
