import type { Locator, Page } from "@playwright/test";
import { onPhone } from "@data/screens";
import { choose } from "@helpers/choose";

/** Where staff change a saved order. A phone asks in three steps, a larger screen shows all at once. */
export class EditOrderPage {
  readonly form: Locator;

  constructor(private readonly page: Page) {
    this.form = page.getByRole("form", { name: /^Edit / });
  }

  /** From the order that is open now. */
  async open() {
    await this.page.getByRole("link", { name: /^Edit( order)?$/ }).click();
    await this.page.waitForURL(/\/edit/);
  }

  async chooseSizeAndDay(size: string, day: RegExp) {
    await this.next();
    await choose(this.form, new RegExp(size));
    await choose(this.form.getByRole("radiogroup", { name: "Day" }), day);
  }

  /** Saves, and goes back to the order. */
  async save() {
    await this.next();
    await this.form.getByRole("button", { name: "Save changes" }).click();
    await this.page.waitForURL(/\/admin\/orders\/[^?/]+(\?.*)?$/);
  }

  private async next() {
    if (onPhone(this.page)) await this.form.getByRole("button", { name: "Next" }).click();
  }
}
