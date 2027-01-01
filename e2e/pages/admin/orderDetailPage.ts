import type { Locator, Page } from "@playwright/test";
import { onPhone } from "@data/screens";
import { TakePaymentDialog } from "@components/admin/takePaymentDialog";
import { choose } from "@helpers/choose";

export class OrderDetailPage {
  readonly takePaymentDialog: TakePaymentDialog;

  constructor(private readonly page: Page) {
    this.takePaymentDialog = new TakePaymentDialog(page);
  }

  async goto(orderId: string) {
    await this.page.goto(`/admin/orders/${orderId}`);
  }

  /** From the list of new orders, the way staff find one. */
  async openNewOrderOf(customerName: string) {
    await this.page.goto(`/admin/orders?view=NEEDS_CONFIRMATION&q=${encodeURIComponent(customerName)}`);
    await this.page.getByText(customerName).first().click();
    // On a phone the row opens the order at once. On a larger screen it opens a preview first.
    if (!onPhone(this.page)) await this.page.getByRole("link", { name: "Open order" }).click();
    await this.page.waitForURL(/\/admin\/orders\/[^?/]+$/);
  }

  /** Of the order that is open now. */
  orderId() {
    return new URL(this.page.url()).pathname.split("/").at(-1)!;
  }

  /** The button for what the order needs next, such as "Start picking". */
  async takeStep(name: string) {
    await this.page.getByRole("button", { name, exact: true }).click();
  }

  get confirmDialog(): Locator {
    return this.page.getByRole("dialog", { name: "Confirm the order" });
  }

  async confirmAfterContact(channel: string) {
    await this.takeStep("Confirm");
    const dialog = this.confirmDialog;
    await choose(dialog, channel);
    await dialog.getByRole("button", { name: "Confirm order" }).click();
  }

  /** At the top of an order that fits no customer for sure, and an answer to it. */
  get whoIsOrdering(): Locator {
    return this.page.getByText("Who is ordering?");
  }

  async answerWhoIsOrdering(answer: string) {
    await this.page.getByRole("button", { name: answer, exact: true }).click();
  }

  /** The address of the customer's private page, from the text message that staff would send. */
  async linkInMessageTo(firstName: string) {
    await this.takeStep(`Write to ${firstName}`);
    const dialog = this.page.getByRole("dialog");
    const message = await dialog.getByRole("link", { name: /text message|SMS/i }).getAttribute("href");
    await dialog.getByRole("button", { name: "Close" }).click();
    return new URL(/https?:\/\/\S+\/order\/[0-9a-f]+/.exec(decodeURIComponent(message!))![0]).pathname;
  }

  /** The yellow note after the customer asked to cancel. */
  customerCannotCome(firstName: string): Locator {
    return this.page.getByText(`${firstName} can’t come.`);
  }

  /** From the note when the customer asked to cancel. The reason is then filled in. */
  async cancel() {
    await this.takeStep("Cancel order");
    await this.page
      .getByRole("dialog", { name: "Cancel this order?" })
      .getByRole("button", { name: "Cancel order" })
      .click();
  }

  async setDeliveryFee(amount: string) {
    await this.takeStep("Set delivery fee");
    const dialog = this.page.getByRole("dialog", { name: "Set delivery fee" });
    await dialog.getByLabel("Fee €").fill(amount);
    await dialog.getByRole("button", { name: /^Set/ }).click();
  }

  /** The question about the money, before an unpaid order leaves. */
  get unpaidDialog(): Locator {
    return this.page.getByRole("dialog").filter({ hasText: "To collect" });
  }

  /** Handing over an unpaid order asks about the money first. `total`: what the button says. */
  async takeCashAnd(step: "Hand over" | "Mark delivered", total: string) {
    await this.takeStep(step);
    const dialog = this.unpaidDialog;
    await dialog.getByLabel("Paid with").selectOption("Cash");
    await dialog.getByRole("button", { name: `Take ${total} and ${step.toLowerCase()}` }).click();
  }

  get moreActions(): Locator {
    return this.page.getByRole("button", { name: "More actions" });
  }

  /** Only after `moreActions`, and only for who may return money. */
  get returnMoneyAction(): Locator {
    return this.page
      .getByRole("menuitem", { name: "Return money" })
      .or(this.page.getByRole("button", { name: "Return money" }));
  }

  async returnMoney(amount: string, reason: string) {
    await this.moreActions.click();
    await this.returnMoneyAction.click();
    const dialog = this.page.getByRole("dialog", { name: "Return money" });
    await dialog.getByLabel("Amount €").fill(amount);
    await dialog.getByLabel("Reason").fill(reason);
    await dialog.getByRole("button", { name: /^Record/ }).click();
  }

  /** On a phone this button is under "More actions". */
  async openTakePayment() {
    if (onPhone(this.page)) await this.page.getByRole("button", { name: "More actions" }).click();
    await this.page.getByRole("button", { name: "Take payment" }).click();
  }

  /** The short message after something was saved. The page has other status areas, so the text picks the right one. */
  savedMessage(text: string | RegExp): Locator {
    return this.page.getByRole("status").filter({ hasText: text });
  }
}
