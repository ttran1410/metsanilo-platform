import type { Locator, Page } from "@playwright/test";
import { pressDay } from "@helpers/pressDay";

/** Where the manager makes, starts, pauses and completes a season. */
export class SeasonsPage {
  /** The form that is open, such as the three steps of a new season. */
  readonly dialog: Locator;
  /** What the last step says about each berry. */
  readonly check: Locator;
  /** Why an action was refused. */
  readonly refusal: Locator;

  constructor(private readonly page: Page) {
    this.dialog = page.getByRole("dialog");
    this.check = this.dialog.getByRole("list", { name: "Berries in this season" });
    this.refusal = page.getByRole("alertdialog").or(this.dialog);
  }

  async goto(seasonId = "") {
    await this.page.goto(seasonId ? `/admin/seasons?open=${seasonId}` : "/admin/seasons");
  }

  /** The first step. The days are YYYY-MM-DD. */
  async startNewSeason(season: { nameFi: string; nameEn: string; startDate: string; endDate: string }) {
    await this.page.getByRole("button", { name: "New season" }).click();
    await this.dialog.getByText("Start empty").click();
    await this.dialog.getByLabel("Name in Finnish").fill(season.nameFi);
    await this.dialog.getByLabel("Name in English").fill(season.nameEn);
    await pressDay(this.dialog, season.startDate);
    await pressDay(this.dialog, season.endDate);
  }

  /** In the second step. Without litres the berry is in the season, but not on sale. */
  async addBerry(name: string, litres?: { perDay: string; on: string }) {
    const berry = this.dialog.getByRole("group", { name, exact: true });
    await berry.getByRole("checkbox").check();
    if (!litres) return;
    await berry.getByLabel("Litres per day").fill(litres.perDay);
    await berry.getByRole("combobox", { name: "On" }).selectOption({ label: litres.on });
  }

  berryInSetup(name: string): Locator {
    return this.dialog.getByRole("group", { name, exact: true }).getByRole("checkbox");
  }

  /** A button of the form that is open. */
  async pressInForm(name: string) {
    await this.dialog.getByRole("button", { name, exact: true }).click();
  }

  async pauseSeason(reason: string) {
    await this.takeAction("Pause");
    await this.dialog.getByLabel("Reason").fill(reason);
    await this.pressInForm("Pause season");
  }

  /** On the page, or under "More actions", depending on the screen and the season. */
  async takeAction(name: string) {
    await this.page.getByRole("group", { name: "Season actions" }).waitFor();
    const button = this.page.getByRole("button", { name, exact: true }).first();
    if (await button.isVisible()) return button.click();
    await this.page
      .getByRole("button", { name: /^More actions for/ })
      .first()
      .click();
    await this.page
      .getByRole("menuitem", { name })
      .or(this.page.getByRole("dialog").getByRole("button", { name }))
      .click();
  }

  savedMessage(text: string | RegExp): Locator {
    return this.page.getByRole("status").filter({ hasText: text });
  }
}
