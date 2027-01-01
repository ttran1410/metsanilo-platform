import type { Locator, Page } from "@playwright/test";
import { onPhone } from "@data/screens";
import { TakePaymentDialog } from "@components/admin/takePaymentDialog";

export class OrderDetailPage {
  readonly takePaymentDialog: TakePaymentDialog;

  constructor(private readonly page: Page) {
    this.takePaymentDialog = new TakePaymentDialog(page);
  }

  async goto(orderId: string) {
    await this.page.goto(`/admin/orders/${orderId}`);
  }

  /** On a phone this button is under "More actions". */
  async openTakePayment() {
    if (onPhone(this.page)) await this.page.getByRole("button", { name: "TRIAL no such button" }).click();
    await this.page.getByRole("button", { name: "Take payment" }).click();
  }

  /** The short message after something was saved. The page has other status areas, so the text picks the right one. */
  savedMessage(text: string | RegExp): Locator {
    return this.page.getByRole("status").filter({ hasText: text });
  }
}
