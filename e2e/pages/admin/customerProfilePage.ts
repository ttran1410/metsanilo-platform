import type { Locator, Page } from "@playwright/test";

export class CustomerProfilePage {
  constructor(private readonly page: Page) {}

  async goto(customerId: string) {
    await this.page.goto(`/admin/customers/${customerId}`);
  }

  /** The window that says what is erased and what stays. */
  async openErase(name: string): Promise<Locator> {
    await this.page.getByRole("button", { name: "Erase personal data" }).click();
    return this.page.getByRole("alertdialog", { name: `Erase ${name}’s personal data?` });
  }

  heading(name: string): Locator {
    return this.page.getByRole("heading", { level: 1, name });
  }

  text(words: string): Locator {
    return this.page.getByText(words);
  }

  /** What stands beside a label, such as the names under "Also orders". */
  fact(label: string): Locator {
    return this.page.getByRole("term").filter({ hasText: label }).locator("xpath=following-sibling::dd[1]");
  }
}
