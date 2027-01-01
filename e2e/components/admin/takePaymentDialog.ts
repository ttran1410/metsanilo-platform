import type { Locator, Page } from "@playwright/test";

export class TakePaymentDialog {
  readonly root: Locator;
  readonly amountInput: Locator;
  readonly recordButton: Locator;

  constructor(page: Page) {
    this.root = page.getByRole("dialog", { name: "Take payment" });
    this.amountInput = this.root.getByLabel("Amount €");
    this.recordButton = this.root.getByRole("button", { name: /^Record/ });
  }

  /** `amount` as staff write it, such as "12,50". */
  async record(amount: string) {
    await this.amountInput.fill(amount);
    await this.recordButton.click();
  }
}
