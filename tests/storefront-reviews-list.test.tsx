// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ReviewsList } from "@/app/[locale]/_looks/sato/reviews-list";

/** Twelve reviews, the oldest first. The second and the seventh have 3 stars, the others 5. */
const reviews = Array.from({ length: 12 }, (_, index) => ({
  id: `r${index}`, displayName: `Asiakas ${index}`, rating: index === 1 || index === 6 ? 3 : 5, displayText: "Hyviä marjoja", verifiedBuyer: false, verificationType: "UNVERIFIED" as const,
  sellerReplyText: null, sellerRepliedAt: null, productId: null, createdAt: `2027-07-${String(index + 1).padStart(2, "0")}T10:00:00.000Z`,
}));
let root: Root;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<ReviewsList locale="fi" timezone="Europe/Helsinki" reviews={reviews} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const items = () => [...document.querySelectorAll(".sato-review-list > li")];
const names = () => items().map((item) => Number(item.querySelector("strong")!.textContent!.replace("Asiakas ", "")));
const button = (text: string) => [...document.querySelectorAll("button")].find((item) => item.textContent === text);
const press = (text: string) => act(async () => button(text)!.click());

it("shows the ten newest, and the keyboard goes on from the first one that Show more brings", async () => {
  expect(names()).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  await press("Näytä lisää");
  expect(names()).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  expect(document.activeElement).toBe(items()[10]);
  expect(button("Näytä lisää")).toBeUndefined();
});

it("offers only stars that somebody gave, and shows those reviews", async () => {
  expect([...document.querySelectorAll("[role=group] button")].map(({ textContent }) => textContent)).toEqual(["Kaikki (12)", "5 ★", "3 ★"]);
  await press("3 ★");
  expect(names()).toEqual([6, 1]);
  expect(button("3 ★")!.getAttribute("aria-pressed")).toBe("true");
  await press("Kaikki (12)");
  expect(names()).toHaveLength(10);
});

it("puts the highest rating first, and the newest first among the same", async () => {
  const select = document.querySelector("select")!;
  expect(select.closest("label")!.textContent).toContain("Järjestä");
  await act(async () => { select.value = "highest"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await press("Näytä lisää");
  expect(names()).toEqual([11, 10, 9, 8, 7, 5, 4, 3, 2, 0, 6, 1]);
});
