import type { Locator, Page } from "@playwright/test";
import { choose } from "@helpers/choose";

/** Pickers in the admin: the list, the trips, and what the shop owes them. */
export class PickersPage {
  constructor(readonly page: Page) {}

  async goto(part: "" | "/trips" | "/to-pay" = "") {
    await this.page.goto(`/admin/pickers${part}`);
  }

  async open(name: string) {
    await this.page.getByText(name).first().click();
  }

  async press(button: string) {
    await this.page.getByRole("button", { name: button, exact: true }).click();
  }

  /** The address in the message that the manager sends from their own phone. */
  async privateLink(name: string) {
    await this.press("Send the private link");
    const dialog = this.page.getByRole("dialog", { name: `Send ${name} the private link` });
    const message = await dialog.getByRole("link", { name: "Open text message" }).getAttribute("href");
    await dialog.getByRole("button", { name: "Close" }).first().click();
    return /https?:\/\/\S+\/picker\/[0-9a-f]{32}/.exec(decodeURIComponent(message!))![0];
  }

  /** The prices stay as the form fills them in. */
  async planTrip(trip: {
    berry: string;
    day: string;
    starts: string;
    ends: string;
    place: string;
    places: number;
  }) {
    // On an empty list there are two such buttons.
    await this.page
      .getByRole("button", { name: /^New ?trip$/ })
      .first()
      .click();
    const dialog = this.page.getByRole("dialog", { name: "New trip" });
    await dialog.getByLabel("Berry").selectOption({ label: trip.berry });
    await dialog.getByLabel("Day").fill(trip.day);
    await dialog.getByLabel("Places").fill(String(trip.places));
    await dialog.getByLabel("Starts").fill(trip.starts);
    await dialog.getByLabel("Ends").fill(trip.ends);
    await dialog.getByLabel("Meeting place").fill(trip.place);
    await dialog.getByRole("button", { name: "Create trip" }).click();
  }

  /** Who is on the open trip, with the answer and the litres. */
  onTrip(name: string): Locator {
    return this.page
      .getByRole("list", { name: "Pickers and their answers" })
      .getByRole("listitem")
      .filter({ hasText: name });
  }

  async openLitres(name: string) {
    await this.page.getByRole("button", { name: `Record litres for ${name}` }).click();
    return this.page.getByRole("dialog", { name: "Record litres" });
  }

  async markAsPaid(sum: string) {
    await this.press("Mark as paid");
    const dialog = this.page.getByRole("dialog", { name: "Mark as paid" });
    await choose(dialog.getByRole("radiogroup", { name: "Paid with" }), "MobilePay");
    await dialog.getByRole("button", { name: `Mark ${sum} as paid` }).click();
  }

  /** The short message after something was saved. */
  savedMessage(text: string | RegExp): Locator {
    return this.page.getByRole("status").filter({ hasText: text });
  }
}
