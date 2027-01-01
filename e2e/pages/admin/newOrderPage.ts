import type { Locator, Page } from "@playwright/test";
import { onPhone } from "@data/screens";
import { choose } from "@helpers/choose";

/** Where staff enter the order of a customer who calls. A phone asks in three steps, a larger screen shows all at once. */
export class NewOrderPage {
  readonly form: Locator;
  readonly name: Locator;

  constructor(private readonly page: Page) {
    this.form = page.getByRole("form", { name: "New order" });
    this.name = this.form.getByRole("combobox", { name: "Name" });
  }

  async goto() {
    await this.page.goto("/admin/manual-orders/new");
  }

  /** Staff type the number while the customer talks, and choose the saved customer that the shop suggests. */
  async chooseCustomerByNumber(number: string, customerName: string) {
    await this.form.getByRole("combobox", { name: "Phone" }).pressSequentially(number);
    await this.page.getByRole("option", { name: customerName }).click();
  }

  async chooseBerries(berry: string, size: string, day: RegExp) {
    await this.next();
    await choose(this.form, new RegExp(berry));
    await choose(this.form, new RegExp(size));
    await choose(this.form.getByRole("radiogroup", { name: "Day" }), day);
  }

  /** Saves the order and opens it. On a phone it opens by itself. */
  async createAndConfirm() {
    await this.next();
    await this.form.getByRole("button", { name: "Create and confirm" }).click();
    if (!onPhone(this.page))
      await this.page
        .getByRole("complementary", { name: /^Preview/ })
        .getByRole("link", { name: "Open order" })
        .click();
    await this.page.waitForURL(/\/admin\/orders\/[^?/]+$/);
  }

  private async next() {
    if (onPhone(this.page)) await this.form.getByRole("button", { name: "Next" }).click();
  }
}
