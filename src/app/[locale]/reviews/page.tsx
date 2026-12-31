import { notFound } from "next/navigation";
import { loadReviews, pageLocale } from "../_shop/load";
import { showLook } from "../_looks/show-look";

export const dynamic = "force-dynamic";

export default async function ReviewsPage({ params }: { params: Promise<{ locale: string }> }) {
  const reviews = await loadReviews(pageLocale((await params).locale));
  if (!reviews) notFound();
  return showLook(reviews.shop, ({ ReviewsPage }, theme) => <ReviewsPage {...reviews} theme={theme} />);
}
