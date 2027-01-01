// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReviewModal } from "@/app/[locale]/_looks/classic/review-modal";
import { initialReviewForm, reviewFormAfterClose } from "@/app/[locale]/_looks/classic/review-form-state";

it.each(["en", "fi"] as const)("keeps the %s review dialog scrollable within the overlay", (locale) => {
  const html = renderToStaticMarkup(<ReviewModal locale={locale} isOpen onClose={() => {}} />);
  const dialog = html.match(/<div [^>]*role="dialog"[^>]*>/)?.[0];
  expect(dialog).toContain("max-h-full");
  expect(dialog).toContain("overflow-y-auto");
});

describe("closing the review dialog", () => {
  const draft = {
    ...initialReviewForm,
    rating: 3,
    displayName: "Maija",
    isAnonymous: true,
    contact: "R-1234",
    reviewText: "Fresh berries and easy pickup.",
  };

  it("clears the confirmation and personal data after success", () => {
    const reopened = reviewFormAfterClose({ ...draft, submittedSuccess: true });
    expect(reopened).toEqual({
      rating: 0,
      ratingMissing: false,
      displayName: "",
      isAnonymous: false,
      contact: "",
      reviewText: "",
      errorMsg: "",
      submittedSuccess: false,
    });
  });

  it.each(["", "Name must be at least 2 characters.", "Submission failed"])(
    "preserves an unfinished review across dismissal (error %j)",
    (errorMsg) => {
      const unfinished = { ...draft, errorMsg };
      expect(reviewFormAfterClose(unfinished)).toEqual(unfinished);
    },
  );
});

describe.each([
  ["fi", "Lähetä arvostelu", "Valitse yksi vaihtoehto.", "Kun lähetät arvostelun, annat luvan julkaista sen tällä sivustolla yllä näkyvällä nimellä.", "4/5 (Hyvä!)", "Nimesi ei näy muille.", "Anonyymi asiakas"],
  ["en", "Submit Review", "Choose one.", "When you send the review, you allow us to publish it on this site with the name shown above.", "4/5 (Good!)", "Other people do not see your name.", "Anonymous customer"],
] as const)("the rating and the permission in %s (#930)", (locale, send, missing, permission, four, hidden, anonymous) => {
  let root: Root;
  const sent: unknown[] = [];
  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    sent.length = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_address, init) => { sent.push(JSON.parse(String(init!.body))); return Response.json({ data: {} }, { status: 201 }); });
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root.render(<ReviewModal locale={locale} isOpen onClose={() => {}} />));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });
  const stars = () => document.querySelector<HTMLElement>("[role=group]")!;
  const pressed = () => [...stars().querySelectorAll("[aria-pressed=true]")].map((star) => star.getAttribute("aria-label"));
  const submit = () => document.querySelector<HTMLButtonElement>("[type=submit]")!;
  const press = (button: HTMLElement) => act(async () => button.click());
  const type = (id: string, value: string) => act(async () => {
    const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(id)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

  it("opens without a rating or a consent box, and says above the button what sending permits", () => {
    expect(pressed()).toEqual([]);
    expect(stars().textContent).toBe("★★★★★");
    expect(document.querySelectorAll("[type=checkbox]")).toHaveLength(1);
    expect(submit().textContent).toBe(send);
    expect(document.getElementById(submit().getAttribute("aria-describedby")!)!.textContent).toBe(permission);
  });

  it("says beside the stars that the rating is missing, before anything else, and goes to them", async () => {
    await press(submit());
    expect(stars().querySelector("[role=alert]")!.textContent).toBe(missing);
    expect(document.getElementById(stars().getAttribute("aria-describedby")!)!.textContent).toBe(missing);
    expect(document.activeElement).toBe(stars().querySelector("button"));
    await type("#review-modal-name", "Testi A.");
    await type("#review-modal-text", "Hyviä ja puhtaita marjoja.");
    await press(submit());
    expect(sent).toEqual([]);
  });

  it("lets the keyboard go on from the error to a star, and sends that rating", async () => {
    await type("#review-modal-name", "Testi A.");
    await type("#review-modal-text", "Hyviä ja puhtaita marjoja.");
    await press(submit());
    const reachable = [...stars().querySelectorAll("button")];
    expect(reachable.map((star) => [star.type, star.tabIndex, star.disabled])).toEqual(Array(5).fill(["button", 0, false]));
    expect(document.activeElement).toBe(reachable[0]);
    reachable[3].focus();
    // Enter and Space on a native button are a click.
    await press(document.activeElement as HTMLElement);
    expect([pressed(), stars().querySelector("[role=alert]"), stars().textContent]).toEqual([[four], null, `★★★★★${four}`]);
    await press(submit());
    expect(sent).toEqual([{ displayName: "Testi A.", isAnonymous: false, rating: 4, reviewText: "Hyviä ja puhtaita marjoja.", publicationAcknowledgement: true, locale }]);
  });

  it.each([true, false])("shows and sends the right name when publishing anonymously ends as %s", async (ends) => {
    const nameField = () => document.querySelector<HTMLInputElement>("#review-modal-name");
    const box = document.querySelector<HTMLInputElement>("[type=checkbox]")!;
    await press(stars().querySelectorAll("button")[3]);
    await type("#review-modal-name", "Testi A.");
    await type("#review-modal-text", "Hyviä ja puhtaita marjoja.");
    const live = nameField()!.closest("[aria-live=polite]")!;
    box.focus();
    await press(box);
    expect(nameField()).toBeNull();
    expect([...live.querySelectorAll("p")].slice(1).map((line) => line.textContent)).toEqual([hidden, anonymous]);
    expect(document.activeElement).toBe(box);
    if (!ends) {
      await press(box);
      expect([nameField()!.value, live.textContent!.includes(anonymous)]).toEqual(["Testi A.", false]);
      expect(document.activeElement).toBe(box);
    }
    await press(submit());
    const review = { isAnonymous: ends, rating: 4, reviewText: "Hyviä ja puhtaita marjoja.", publicationAcknowledgement: true, locale };
    expect(sent).toEqual([ends ? review : { ...review, displayName: "Testi A." }]);
  });
});
