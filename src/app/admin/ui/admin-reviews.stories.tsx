import type { Meta, StoryObj } from "@storybook/react";
import { ReviewsWorkspace } from "../reviews/reviews-workspace";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";

const review = { id: "story-review", displayName: "Aino Korhonen", contact: "aino@example.com", rating: 5, originalText: "Fresh berries and a smooth pickup experience.", displayText: null, source: "PUBLIC_FORM", status: "PENDING", publicationAcknowledgement: true, acknowledgementSource: "PUBLIC_FORM", acknowledgedAt: "2026-08-20T10:00:00.000Z", verifiedBuyer: true, verificationType: "DIGITAL_ORDER", featured: false, featuredUntil: null, moderationReason: null, rejectionReason: null, sellerReplyText: null, sellerRepliedAt: null, orderId: "story-order", createdAt: "2026-08-20T10:00:00.000Z" };

/** Answers the screen's requests, because Storybook has no server. */
function answerWith(reviews: Array<typeof review>) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/admin/reviews/visibility")) return Response.json({ data: { visible: true } });
      if (url.startsWith("/api/admin/reviews")) return Response.json({ data: init?.method ? review : { items: reviews, total: reviews.length, summary: { pending: reviews.length, approved: 0, featured: 0, rejected: 0, all: reviews.length } } });
      return original(input, init);
    };
    return () => { window.fetch = original; };
  };
}

const meta = {
  title: "Admin / Reviews", component: ReviewsWorkspace, // Storybook does not follow changes of the address, so the review is open from the start.
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/reviews", query: { open: "story-review" } } } },
  args: { canCreate: true, canModerate: true, canFeature: true, canLinkIdentity: true, canReadVisibility: true, canOpenSettings: true },
  beforeEach: answerWith([review]),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-header-row"><div id="ui-header-actions" className="ui-header-actions" /></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof ReviewsWorkspace>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ToDecide: Story = {};
export const ViewOnly: Story = { args: { canCreate: false, canModerate: false, canFeature: false, canLinkIdentity: false } };
export const ConsentMissing: Story = { beforeEach: answerWith([{ ...review, publicationAcknowledgement: false }]) };
export const Empty: Story = { beforeEach: answerWith([]), parameters: { nextjs: { navigation: { query: { open: "" } } } } };
