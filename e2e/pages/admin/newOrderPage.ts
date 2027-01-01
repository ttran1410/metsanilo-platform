import { expect, type Locator, type Page } from "@playwright/test";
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
    const phone = this.form.getByRole("combobox", { name: "Phone" });
    const suggestion = this.page.getByRole("option", { name: customerName });
    // What is typed before the page is ready gets lost, so then staff would type it again.
    await expect(async () => {
      await phone.clear();
      await phone.pressSequentially(number);
      await expect(suggestion).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await suggestion.click();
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

  /** For a form that opened with the customer, the berries and the day, such as one from the waiting list. */
  async createAndConfirmWhatIsFilledIn() {
    await this.next();
    // The shop first looks for a saved customer, so the next step comes a moment later.
    await expect(this.form.getByRole("radiogroup", { name: "Day" })).toBeVisible();
    await this.createAndConfirm();
  }

  private async next() {
    if (onPhone(this.page)) await this.form.getByRole("button", { name: "Next" }).click();
  }
}
