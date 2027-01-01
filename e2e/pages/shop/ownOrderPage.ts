import type { Locator, Page } from "@playwright/test";
import { choose } from "@helpers/choose";

/** The private page of one order. The customer comes here from the link, without an account or a code. */
export class OwnOrderPage {
  /** The berries, the day, the place and the price. */
  readonly reservation: Locator;

  constructor(private readonly page: Page) {
    this.reservation = page.getByRole("region", { name: "Your reservation" });
  }

  heading(text: string | RegExp): Locator {
    return this.page.getByRole("heading", { name: text });
  }

  /** The page asks once more, and only asks the shop: staff cancel the order. */
  async askToCancel() {
    await this.page.getByRole("button", { name: "I can’t come" }).click();
    await this.page.getByRole("button", { name: "Yes, ask to cancel" }).click();
  }

  async review(rating: string, text: string) {
    await choose(this.page, new RegExp(rating));
    await this.page.getByLabel("Tell us in your own words").fill(text);
    await this.page.getByRole("button", { name: "Send review" }).click();
  }
}
