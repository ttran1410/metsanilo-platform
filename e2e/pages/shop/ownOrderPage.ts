import type { Locator, Page } from "@playwright/test";
import { choose } from "@helpers/choose";

/** The private page of one order. The customer comes here from the link, without an account or a code. */
export class OwnOrderPage {
  constructor(private readonly page: Page) {}

  heading(text: string | RegExp): Locator {
    return this.page.getByRole("heading", { name: text });
  }

  async review(rating: string, text: string) {
    await choose(this.page, new RegExp(rating));
    await this.page.getByLabel("Tell us in your own words").fill(text);
    await this.page.getByRole("button", { name: "Send review" }).click();
  }
}
