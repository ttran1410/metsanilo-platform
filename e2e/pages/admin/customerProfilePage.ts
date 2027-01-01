import type { Locator, Page } from "@playwright/test";

export class CustomerProfilePage {
  constructor(private readonly page: Page) {}

  async goto(customerId: string) {
    await this.page.goto(`/admin/customers/${customerId}`);
  }

  /** What stands beside a label, such as the names under "Also orders". */
  fact(label: string): Locator {
    return this.page.getByRole("term").filter({ hasText: label }).locator("xpath=following-sibling::dd[1]");
  }
}
