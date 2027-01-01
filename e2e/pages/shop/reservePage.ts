import type { Locator, Page } from "@playwright/test";
import { choose } from "@helpers/choose";

export interface Customer {
  name: string;
  mobile: string;
}

/** The reservation page as customers see it now. */
export class ReservePage {
  readonly alert: Locator;
  readonly sent: Locator;
  readonly ownPageLink: Locator;
  private readonly sendButton: Locator;

  constructor(private readonly page: Page) {
    this.alert = page.locator("form").getByRole("alert");
    this.sent = page.getByRole("heading", { name: "Reservation request received" });
    this.ownPageLink = page.getByRole("link", { name: "Open my reservation page" });
    this.sendButton = page.getByRole("button", { name: "Send reservation request" });
  }

  async goto() {
    await this.page.goto("/en/reserve");
  }

  /** The first free day is chosen by itself, and a berry of the tests has only one. */
  async fillIn(berry: string, customer: Customer, address?: { street: string; city: string }) {
    await choose(this.page, new RegExp(berry));
    if (address) {
      await choose(this.page, /^Delivery/);
      await this.page.getByLabel("Street address").fill(address.street);
      await this.page.getByLabel("City").fill(address.city);
    }
    await this.page.getByLabel(/^Name/).fill(customer.name);
    await this.page.getByLabel(/^Phone number/).fill(customer.mobile);
  }

  async send() {
    await this.sendButton.click();
  }
}
