import { expect, type Locator, type Page } from "@playwright/test";
import { baseURL } from "@environment/settings";
import type { Customer } from "./reservePage";

export type Locale = "fi" | "en";

/** What a customer reads and presses, in both languages. */
const words = {
  fi: {
    tryingBar: "Ulkoasun kokeilu",
    berryTitle: "Mitä haluat varata?",
    help: "Tarvitsetko apua?",
    contact: /^(Soita|Tekstiviesti|WhatsApp)/,
    dayTitle: "Mikä päivä sopii?",
    detailsTitle: "Kenelle varaus tulee?",
    sentTitle: "Varauspyyntö on lähetetty",
    buckets: (count: number) => (count === 1 ? "1 ämpäri" : `${count} ämpäriä`),
    more: "Enemmän",
    typeNumber: "Kirjoita määrä",
    freeDay: /l\s+jäljellä/,
    fullDay: /Täynnä$/,
    pickup: /^Nouto/,
    delivery: /^Kotiintoimitus/,
    continue: "Jatka",
    name: /^Nimi/,
    mobile: /^Puhelinnumero/,
    street: "Katuosoite",
    postalCode: "Postinumero",
    city: "Postitoimipaikka",
    changeBerry: "Vaihda marja tai koko",
    send: "Lähetä varauspyyntö",
    reference: "Varausnumero",
  },
  en: {
    tryingBar: "Trying a look",
    berryTitle: "What would you like?",
    help: "Need help?",
    contact: /^(Call|Text message|WhatsApp)/,
    dayTitle: "Which day suits you?",
    detailsTitle: "Who is it for?",
    sentTitle: "Your request has been sent",
    buckets: (count: number) => (count === 1 ? "1 bucket" : `${count} buckets`),
    more: "More",
    typeNumber: "Type the number",
    freeDay: /l\s+left/,
    fullDay: /Full$/,
    pickup: /^Pickup/,
    delivery: /^Home delivery/,
    continue: "Continue",
    name: /^Name/,
    mobile: /^Phone number/,
    street: "Street address",
    postalCode: "Postal code",
    city: "City",
    changeBerry: "Change berry or size",
    send: "Send reservation request",
    reference: "Reservation number",
  },
};

export interface Address {
  street: string;
  postalCode: string;
  city: string;
}

/**
 * The reservation in the look that customers get next: from the front page, one step at a time, and with the waiting
 * list.
 */
export class NewLookReservePage {
  /** Only there while the page is really drawn in the look that staff try. */
  readonly tryingBar: Locator;
  readonly berryHeading: Locator;
  /** The phone number in the help line of a step. */
  readonly helpNumber: Locator;
  /** On the sent page: the ways to reach the shop, in their order. */
  readonly contactLinks: Locator;
  readonly dayHeading: Locator;
  readonly detailsHeading: Locator;
  readonly sentHeading: Locator;
  /** The buttons of the days that can be chosen. The chosen one has a ✓ after its name. */
  readonly freeDays: Locator;
  readonly fullDays: Locator;
  readonly pickup: Locator;
  readonly delivery: Locator;
  readonly name: Locator;
  readonly mobile: Locator;
  readonly street: Locator;
  readonly postalCode: Locator;
  readonly city: Locator;
  /** On the sent page: the number, what was reserved and its price. */
  readonly receipt: Locator;
  readonly waitingListJoined: Locator;
  private readonly words: (typeof words)[Locale];

  constructor(
    private readonly page: Page,
    private readonly locale: Locale = "en",
  ) {
    const t = words[locale];
    this.words = t;
    this.tryingBar = page.getByRole("complementary", { name: t.tryingBar });
    this.berryHeading = page.getByRole("heading", { name: t.berryTitle });
    this.helpNumber = page.getByText(t.help).getByRole("link");
    this.contactLinks = page.getByRole("main").getByRole("link", { name: t.contact });
    this.dayHeading = page.getByRole("heading", { name: t.dayTitle });
    this.detailsHeading = page.getByRole("heading", { name: t.detailsTitle });
    this.sentHeading = page.getByRole("heading", { name: t.sentTitle });
    this.freeDays = page.getByRole("button", { name: t.freeDay });
    this.fullDays = page.getByRole("button", { name: t.fullDay });
    this.pickup = page.getByRole("button", { name: t.pickup });
    this.delivery = page.getByRole("button", { name: t.delivery });
    this.name = page.getByLabel(t.name);
    this.mobile = page.getByLabel(t.mobile);
    this.street = page.getByLabel(t.street);
    this.postalCode = page.getByLabel(t.postalCode);
    this.city = page.getByLabel(t.city);
    this.receipt = page.getByRole("region", { name: t.reference });
    this.waitingListJoined = page.getByRole("heading", { name: "Your request has been sent" });
  }

  async goto() {
    await this.tryTheLook();
    await this.page.goto(`/${this.locale}/reserve`);
  }

  async gotoFrontPage() {
    await this.tryTheLook();
    await this.page.goto(`/${this.locale}`);
  }

  /** Presses a size on the berry's card on the front page, which leads to its days. */
  async chooseOnFrontPage(berry: string, litres: number) {
    await this.berryCard(berry, 3)
      .getByRole("link", { name: sizeName(litres) })
      .click();
    await expect(this.dayHeading).toBeVisible();
  }

  async chooseBuckets(count: number) {
    await this.press(this.page.getByRole("button", { name: this.words.buckets(count), exact: true }));
  }

  /** More than five buckets are typed in. */
  async typeBuckets(count: number) {
    await this.page.getByRole("button", { name: this.words.more }).click();
    await this.page.getByLabel(this.words.typeNumber).fill(String(count));
  }

  /** For a berry with one free day. */
  async chooseFreeDay() {
    await this.press(this.freeDays);
  }

  /** For a berry with more free days. `index`: 0 is the first of them. */
  async chooseDay(index: number) {
    await this.press(this.freeDays.nth(index));
  }

  async chooseDelivery() {
    await this.press(this.delivery);
  }

  async continueToDetails() {
    await this.page.getByRole("button", { name: this.words.continue }).click();
    await expect(this.detailsHeading).toBeVisible();
  }

  async fillDetails(customer: Customer, address?: Address) {
    await this.name.fill(customer.name);
    await this.mobile.fill(customer.mobile);
    if (!address) return;
    await this.street.fill(address.street);
    await this.postalCode.fill(address.postalCode);
    await this.city.fill(address.city);
  }

  /** On a later step: opens the list of berries in place and presses a size of another one. */
  async changeBerry(berry: string, litres: number) {
    await this.page.getByRole("button", { name: this.words.changeBerry }).click();
    await this.berryCard(berry, 2)
      .getByRole("button", { name: sizeName(litres) })
      .click();
  }

  /** On the first step: presses a size of a berry, which leads to its days. */
  async chooseBerry(berry: string, size: string) {
    const bucket = this.berryCard(berry, 2).getByRole("button", { name: size });
    // A press before the page is ready does nothing, so a customer presses again.
    await expect(async () => {
      if (await bucket.isVisible()) await bucket.click({ timeout: 2_000 });
      await expect(this.dayHeading).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  }

  /** For a berry with one free day. Unlike in the old look, the customer chooses it. */
  async fillIn(berry: string, size: string, customer: Customer) {
    await this.chooseBerry(berry, size);
    await this.freeDays.click();
    await this.continueToDetails();
    await this.fillDetails(customer);
  }

  async send() {
    await this.page.getByRole("button", { name: this.words.send }).click();
  }

  /** Why the reservation was not made, above the days. */
  refusal(text: string | RegExp): Locator {
    return this.page.getByRole("alert").filter({ hasText: text });
  }

  /** From the days: presses the full day and asks for a message when it frees up. In English. */
  async askForFullDay() {
    await this.fullDays.click();
    await this.page.getByRole("button", { name: /^Tell me if .* frees up$/ }).click();
  }

  async joinWaitingList() {
    await this.page.getByRole("button", { name: "Send my number" }).click();
  }

  private tryTheLook() {
    return this.page.context().addCookies([{ name: "metsanilo-try-look", value: "1", url: baseURL }]);
  }

  /** The front page heads a berry one level lower than the list in the reservation. */
  private berryCard(berry: string, level: 2 | 3) {
    return this.page
      .getByRole("listitem")
      .filter({ has: this.page.getByRole("heading", { level, name: berry, exact: true }) });
  }

  /** A button that stays pressed. The page may not be ready at the first press, so a customer presses again. */
  private async press(button: Locator) {
    await expect(async () => {
      await button.click({ timeout: 2_000 });
      await expect(button).toHaveAttribute("aria-pressed", "true", { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  }
}

/** A size by its litres, however its button starts: "10 l bucket", "2 × 10 l bucket", "QA berry, 5 l, €35". */
const sizeName = (litres: number) => new RegExp(`(^|, |× )${litres}\\s+l`);
