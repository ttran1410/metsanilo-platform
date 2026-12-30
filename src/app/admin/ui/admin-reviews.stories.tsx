import type { Meta, StoryObj } from "@storybook/react";
import { AddReviewDialog, EditReviewDialog, LinkBuyerDialog, PublicNameDialog, PublishDialog, RejectDialog } from "../reviews/review-dialogs";
import type { Review } from "../reviews/review-preview";
import { ReviewsWorkspace } from "../reviews/reviews-workspace";
import { FALLBACK_ORDER_SOURCES } from "../shared/reference-data-cache";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";

const review: Review = {
  id: "aino", displayName: "Aino Laine", contact: "aino@example.com", rating: 5, originalText: "Really fresh berries, easy pickup.", displayText: null,
  source: "PUBLIC_FORM", status: "PENDING", publicationAcknowledgement: true, acknowledgementSource: "PUBLIC_FORM", verifiedBuyer: true, featured: false, rejectionReason: null,
  sellerReplyText: null, sellerRepliedAt: null, orderId: "order-1", createdAt: "2026-12-28T10:00:00.000Z", updatedAt: "2026-12-28T10:00:00.000Z",
  order: { id: "order-1", publicReference: "R-EE57FDC16", fulfillmentDate: "2026-12-14", productNameEn: "Blueberry", volumeMl: 5000 },
};
const waiting: Review[] = [
  review,
  { ...review, id: "mikko", displayName: "Mikko Koski", rating: 4, originalText: "Good quality, the crate was a little small." },
  { ...review, id: "sari", displayName: "Sari Niemi", originalText: "Best lingonberries this winter.", verifiedBuyer: false, orderId: null, order: null },
  { ...review, id: "jari", displayName: "Jari Salo", rating: 4, originalText: "Quick answer by phone and on time." },
];
const customer = { id: "c1", name: "Aino Laine", mobile: "+358 40 555 0101", email: null, city: "Pori" };

/** Answers the screen's requests, because Storybook has no server. */
function answerWith(reviews: Review[], { searchFails = false } = {}) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/admin/reviews/visibility")) return Response.json({ data: { visible: true } });
      if (url.startsWith("/api/admin/reviews")) return Response.json({ data: init?.method ? review : { items: reviews, total: reviews.length, summary: { pending: reviews.length, approved: 3, featured: 0, rejected: 1, all: reviews.length + 4 } } });
      if (url.startsWith("/api/admin/orders?")) return searchFails ? Response.json({ message: "No" }, { status: 500 }) : Response.json({ data: { items: [{ ...review.order, customerName: "Aino Laine", mobile: customer.mobile, email: null }] } });
      if (url.startsWith("/api/admin/customers?")) return Response.json({ data: { items: searchFails ? [] : [customer] } });
      return original(input, init);
    };
    return () => { window.fetch = original; };
  };
}

const nothing = () => undefined;
const meta = {
  title: "Admin / Reviews", component: ReviewsWorkspace, // Storybook does not follow changes of the address, so the review is open from the start.
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/reviews", query: { open: "aino" } } } },
  args: { canCreate: true, canModerate: true, canFeature: true, canLinkIdentity: true, canReadVisibility: true, canOpenSettings: true },
  beforeEach: answerWith(waiting),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-header-row"><div id="ui-header-actions" className="ui-header-actions" /></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof ReviewsWorkspace>;
export default meta;
type Story = StoryObj<typeof meta>;
const list = { nextjs: { navigation: { query: { open: "" } } } };
export const ToDecide: Story = {};
export const List: Story = { parameters: list };
export const ViewOnly: Story = { args: { canCreate: false, canModerate: false, canFeature: false, canLinkIdentity: false } };
export const ConsentMissing: Story = { beforeEach: answerWith([{ ...review, publicationAcknowledgement: false }]) };
export const Rejected: Story = { beforeEach: answerWith([{ ...review, status: "REJECTED", rejectionReason: "UNRELATED" }]) };
export const AllDecided: Story = { beforeEach: answerWith([]), parameters: list };
export const Publish: Story = { render: () => <PublishDialog review={review} hidden={false} busy={false} onClose={nothing} onPublish={nothing} /> };
export const Reject: Story = { render: () => <RejectDialog busy={false} onClose={nothing} onReject={nothing} /> };
export const Add: Story = { render: () => <AddReviewDialog sources={FALLBACK_ORDER_SOURCES} onClose={nothing} onSaved={nothing} /> };
export const Edit: Story = { render: () => <EditReviewDialog review={review} sources={FALLBACK_ORDER_SOURCES} onClose={nothing} onSaved={nothing} /> };
export const MakeAnonymous: Story = { render: () => <PublicNameDialog review={review} sources={FALLBACK_ORDER_SOURCES} onClose={nothing} onSaved={nothing} /> };
export const ShowTheName: Story = { render: () => <PublicNameDialog review={{ ...review, isAnonymous: true }} sources={FALLBACK_ORDER_SOURCES} onClose={nothing} onSaved={nothing} /> };
export const LinkBuyer: Story = { render: () => <LinkBuyerDialog review={review} onClose={nothing} onLinked={nothing} /> };
export const LinkSearchFailed: Story = { beforeEach: answerWith(waiting, { searchFails: true }), render: () => <LinkBuyerDialog review={review} onClose={nothing} onLinked={nothing} /> };
