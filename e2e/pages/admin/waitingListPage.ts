import type { Locator, Page } from "@playwright/test";
import { onPhone } from "@data/screens";

/** What staff see of people who wait for a full day. */
export class WaitingListPage {
  constructor(private readonly page: Page) {}

  async gotoDashboard() {
    await this.page.goto("/admin");
  }

  /** The row about somebody who can get berries now. It is a table on a larger screen and a list on a phone. */
  onDashboard(customerName: string): Locator {
    return this.page.getByRole(onPhone(this.page) ? "listitem" : "row").filter({ hasText: customerName });
  }

  async openFromDashboard(customerName: string) {
    await this.page.getByRole("link", { name: `Write, ${customerName}` }).click();
  }

  /** From the list. `view`: its tab. */
  async open(customerName: string, view: "contacted" | "archive") {
    await this.page.goto(`/admin/waiting-list?view=${view}&q=${encodeURIComponent(customerName)}`);
    await this.page.getByText(customerName).first().click();
  }

  /** The note on a place that ended with an order. */
  get orderIsMade(): Locator {
    return this.page.getByText("The order is made");
  }

  /** Presses the ready text message. The shop then remembers that the person was asked. */
  async writeTextMessage() {
    // The link starts the phone's own app for messages. A computer that runs tests has none, and the browser would wait for it.
    await this.page.evaluate(() =>
      document.addEventListener("click", (event) => {
        if ((event.target as Element).closest('a[href^="sms:"]')) event.preventDefault();
      }),
    );
    await this.page.getByRole("button", { name: "Write", exact: true }).click();
    await this.page.getByRole("dialog").getByRole("link", { name: "Text message" }).click();
  }

  get asked(): Locator {
    return this.page.getByRole("status").filter({ hasText: "was asked" });
  }

  /** The berries, the day and the customer are filled in already. */
  async makeTheOrder() {
    await this.page.getByRole("link", { name: "Make the order" }).click();
    await this.page.waitForURL(/\/admin\/manual-orders/);
  }
}
