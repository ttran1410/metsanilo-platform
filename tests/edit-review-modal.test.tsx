// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditReviewModal, type ReviewItem } from "@/app/admin/reviews/dialogs/edit-review-modal";

const base: ReviewItem = {
  id: "rev-1", displayName: "Aino K.", reviewerName: "Aino K.", isAnonymous: false, contact: null, rating: 5,
  originalText: "Hyvää marjaa", displayText: null, source: "MANUAL_IMPORT", acknowledgementSource: "WHATSAPP",
  verifiedBuyer: false, orderId: null, status: "APPROVED", publicationAcknowledgement: true, acknowledgedAt: null,
  verificationType: "UNVERIFIED", featured: false, featuredUntil: null, moderationReason: null, rejectionReason: null,
  sellerReplyText: null, sellerRepliedAt: null, createdAt: "2026-08-01T10:00:00.000Z",
};

describe("Edit review dialog buyer verification", () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: base })));
    vi.stubGlobal("fetch", fetchMock);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function submit(review: ReviewItem, edit?: (form: HTMLFormElement) => void) {
    await act(async () => root.render(createElement(EditReviewModal, { review, onClose: () => {}, onSaved: () => {} })));
    const form = container.querySelector("form")!;
    if (edit) await act(async () => edit(form));
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    return form;
  }

  const orderField = (form: HTMLFormElement) => form.querySelector<HTMLInputElement>("input[placeholder^='e.g. H-']")!;
  const clearOrder = (form: HTMLFormElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(orderField(form), "");
    orderField(form).dispatchEvent(new Event("input", { bubbles: true }));
  };
  const evidenceError = "An order reference, phone, or email that matches an order is required";

  it.each([
    ["HISTORICAL_MATCH with its customer", { verificationType: "HISTORICAL_MATCH", customerId: "cust-1" }],
    ["STAFF_MANUAL without any link", { verificationType: "STAFF_MANUAL", customerId: null }],
  ] as const)("saves an unrelated edit to a %s review without an order reference", async (_label, state) => {
    const form = await submit({ ...base, verifiedBuyer: true, ...state });

    expect(orderField(form).hasAttribute("required")).toBe(false);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ id: "rev-1", orderId: "", verifiedBuyer: true });
  });

  it("requires an order reference to newly mark a review without an order or customer as a verified buyer", async () => {
    const form = await submit(base, (f) => [...f.querySelectorAll<HTMLInputElement>("input[type=checkbox]")]
      .find((box) => box.nextElementSibling?.textContent?.includes("Verified Buyer"))!.click());

    expect(orderField(form).hasAttribute("required")).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(form.textContent).toContain(evidenceError);
  });

  it("requires an order reference to keep verification after removing an order that has no customer", async () => {
    const form = await submit({ ...base, verifiedBuyer: true, verificationType: "DIGITAL_ORDER", orderId: "ord-1" }, clearOrder);

    expect(orderField(form).hasAttribute("required")).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(form.textContent).toContain(evidenceError);
  });

  it("keeps verification through the linked customer after removing the order", async () => {
    const form = await submit({ ...base, verifiedBuyer: true, verificationType: "DIGITAL_ORDER", orderId: "ord-1", customerId: "cust-1" }, clearOrder);

    expect(orderField(form).hasAttribute("required")).toBe(false);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ orderId: "", verifiedBuyer: true });
  });
});
