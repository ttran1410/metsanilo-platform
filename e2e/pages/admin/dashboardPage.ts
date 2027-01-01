import type { Locator, Page } from "@playwright/test";

export class DashboardPage {
  constructor(private readonly page: Page) {}

  async goto() {
    await this.page.goto("/admin");
  }

  get everythingIsHandled(): Locator {
    return this.page.getByText("Everything is handled");
  }

  /** The money of today's orders. */
  get money(): Locator {
    return this.page.getByRole("region", { name: "Orders for today" });
  }
}
