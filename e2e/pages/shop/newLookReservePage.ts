import { expect, type Locator, type Page } from "@playwright/test";
import { baseURL } from "@environment/settings";
import type { Customer } from "./reservePage";

/** The reservation page in the look that customers get next: one step at a time, and with the waiting list. */
export class NewLookReservePage {
  readonly name: Locator;
  readonly mobile: Locator;
  readonly waitingListJoined: Locator;

  constructor(private readonly page: Page) {
    this.name = page.getByLabel(/^Name/);
    this.mobile = page.getByLabel(/^Phone number/);
    this.waitingListJoined = page.getByRole("heading", { name: "Your request has been sent" });
  }

  async goto() {
    await this.page.context().addCookies([{ name: "metsanilo-try-look", value: "1", url: baseURL }]);
    await this.page.goto("/en/reserve");
  }

  /** For a berry with one free day. Unlike in the old look, the customer chooses it. */
  async fillIn(berry: string, size: string, customer: Customer) {
    const bucket = this.page
      .getByRole("listitem")
      .filter({ has: this.page.getByRole("heading", { name: berry }) })
      .getByRole("button", { name: size });
    // A press before the page is ready does nothing, so a customer presses again.
    await expect(async () => {
      if (await bucket.isVisible()) await bucket.click({ timeout: 2_000 });
      await expect(this.page.getByRole("heading", { name: "Which day suits you?" })).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 20_000 });
    await this.page.getByRole("button", { name: /l left$/ }).click();
    await this.page.getByRole("button", { name: "Continue" }).click();
    await this.name.fill(customer.name);
    await this.mobile.fill(customer.mobile);
  }

  async send() {
    await this.page.getByRole("button", { name: "Send reservation request" }).click();
  }

  /** Why the reservation was not made, above the days. */
  refusal(text: string | RegExp): Locator {
    return this.page.getByRole("alert").filter({ hasText: text });
  }

  /** From the days: presses the full day and asks for a message when it frees up. */
  async askForFullDay() {
    await this.page.getByRole("button", { name: /Full$/ }).click();
    await this.page.getByRole("button", { name: /^Tell me if .* frees up$/ }).click();
  }

  async joinWaitingList() {
    await this.page.getByRole("button", { name: "Send my number" }).click();
  }
}
