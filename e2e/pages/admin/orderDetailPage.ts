import type { Locator, Page } from "@playwright/test";
import { TakePaymentDialog } from "@components/admin/takePaymentDialog";

export class OrderDetailPage {
  readonly takePaymentButton: Locator;
  readonly takePaymentDialog: TakePaymentDialog;

  constructor(private readonly page: Page) {
    this.takePaymentButton = page.getByRole("button", { name: "Take payment" });
    this.takePaymentDialog = new TakePaymentDialog(page);
  }

  async goto(orderId: string) {
    await this.page.goto(`/admin/orders/${orderId}`);
  }

  /** The short message after something was saved. The page has other status areas, so the text picks the right one. */
  savedMessage(text: string | RegExp): Locator {
    return this.page.getByRole("status").filter({ hasText: text });
  }
}
