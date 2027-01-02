import type { Locator, Page } from "@playwright/test";
import { onPhone } from "@data/screens";
import { pressDay } from "@helpers/pressDay";

/** Where the manager adds a berry, plans its harvest, changes a price and archives it. */
export class ProductPage {
  private readonly dialog: Locator;

  constructor(private readonly page: Page) {
    this.dialog = page.getByRole("dialog");
  }

  /** The new berry's own page opens by itself. */
  async addBerry(berry: {
    nameFi: string;
    nameEn: string;
    size: { nameFi: string; nameEn: string; litres: string; price: string };
  }) {
    await this.page.goto("/admin/products");
    await this.page.getByRole("button", { name: "New product" }).click();
    await this.dialog.getByLabel("Name in Finnish").fill(berry.nameFi);
    await this.dialog.getByLabel("Name in English").fill(berry.nameEn);
    await this.dialog.getByLabel("Package in Finnish").fill(berry.size.nameFi);
    await this.dialog.getByLabel("Package in English").fill(berry.size.nameEn);
    await this.dialog.getByLabel("Litres").fill(berry.size.litres);
    await this.dialog.getByLabel("Price").fill(berry.size.price);
    await this.dialog.getByRole("button", { name: "Create product" }).click();
    await this.heading(berry.nameEn).waitFor();
  }

  /** One day of the season, with litres for sale on it. */
  async planHarvest(season: string, day: string, litres: string) {
    await this.openSection("Harvest");
    await this.page.getByRole("button", { name: "Plan harvest" }).click();
    await this.dialog.getByLabel("Litres per day").waitFor();
    // Other tests may have a season open too. With only one, there is nothing to choose.
    const seasons = this.dialog.getByLabel("Season", { exact: true });
    if (await seasons.isVisible()) {
      const option = seasons.getByRole("option", { name: new RegExp(`^${season},`) });
      await seasons.selectOption(await option.getAttribute("value"));
    }
    await pressDay(this.dialog, day);
    await pressDay(this.dialog, day);
    await this.dialog.getByLabel("Litres per day").fill(litres);
    await this.dialog.getByRole("button", { name: "Save harvest" }).click();
  }

  async changePrice(size: string, price: string) {
    await this.openSection("Packages");
    await this.page.getByRole("button", { name: `Edit ${size}` }).click();
    await this.dialog.getByLabel("Price").fill(price);
    await this.dialog.getByRole("button", { name: "Save package" }).click();
  }

  /** With open orders or waiting people, the page asks first. */
  async archive() {
    await this.page.getByRole("button", { name: "More actions", exact: true }).click();
    await this.page
      .getByRole("menuitem", { name: "Archive product" })
      .or(this.dialog.getByRole("button", { name: "Archive product" }))
      .click();
    await this.page.getByRole("alertdialog").getByRole("button", { name: "Archive product" }).click();
  }

  heading(name: string): Locator {
    return this.page.getByRole("heading", { level: 1, name });
  }

  savedMessage(text: string | RegExp): Locator {
    return this.page.getByRole("status").filter({ hasText: text });
  }

  /** On a phone the page shows one section at a time. */
  private async openSection(name: string) {
    if (!onPhone(this.page)) return;
    await this.page
      .getByRole("navigation", { name: "Product sections" })
      .getByRole("button", { name })
      .click();
  }
}
