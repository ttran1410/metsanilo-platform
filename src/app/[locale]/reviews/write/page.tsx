import { notFound, redirect } from "next/navigation";
import { loadWriteReview, pageLocale } from "../../_shop/load";
import { showLook } from "../../_looks/show-look";

export const dynamic = "force-dynamic";

export default async function WriteReviewPage({ params }: { params: Promise<{ locale: string }> }) {
  const review = await loadWriteReview(pageLocale((await params).locale));
  if (!review) notFound();
  return showLook(review.shop, ({ WriteReviewPage }, theme) => WriteReviewPage ? <WriteReviewPage {...review} theme={theme} /> : redirect(`/${review.locale}/reviews`));
}
