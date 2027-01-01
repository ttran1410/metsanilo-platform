import type { Locator, Page } from "@playwright/test";
import { onPhone } from "@data/screens";
import { choose } from "@helpers/choose";

/** The three screens for today: Packing, Pickup desk and Deliveries. */
export class DayBoardPage {
  constructor(readonly page: Page) {}

  async goto(screen: "Packing" | "Pickup desk" | "Deliveries") {
    const mode = { Packing: "KANBAN", "Pickup desk": "TERMINAL", Deliveries: "DELIVERIES" }[screen];
    await this.page.goto(`/admin/orders?mode=${mode}`);
  }

  /** The cards in one step of Packing. A phone shows one step at a time. */
  async cardsIn(step: "Confirmed" | "Picking" | "Ready"): Promise<Locator> {
    if (!onPhone(this.page))
      return this.page.getByRole("region", { name: step, exact: true }).getByRole("listitem");
    const tab = step === "Confirmed" ? "To pick" : step;
    await this.page
      .getByRole("navigation", { name: "Packing steps" })
      .getByRole("button", { name: tab })
      .click();
    return this.page.locator("main").getByRole("listitem");
  }

  /** What is left to pick, or that nothing is. A phone says it for the step it shows. */
  leftToPick(text: string): Locator {
    return this.page.getByText(text, { exact: true });
  }

  async press(card: Locator, button: string) {
    await card.getByRole("button", { name: button, exact: true }).click();
  }

  async findPickup(text: string) {
    await this.page.getByRole("searchbox", { name: "Find a pickup" }).fill(text);
  }

  orderOf(customerName: string): Locator {
    return this.page.getByRole("listitem").filter({ hasText: customerName });
  }

  async takeCash(button: string) {
    await choose(this.page.getByRole("radiogroup", { name: "Paid with" }), "Cash");
    await this.page.getByRole("button", { name: button, exact: true }).click();
  }

  /** Before berries leave the shop, it asks. */
  async sendOut(card: Locator) {
    await this.press(card, "Send out");
    await this.page.getByRole("alertdialog").getByRole("button", { name: "Send out" }).click();
  }

  savedMessage(text: string): Locator {
    return this.page.getByRole("status").filter({ hasText: text });
  }
}
