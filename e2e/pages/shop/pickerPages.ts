import type { Locator, Page } from "@playwright/test";

/** "Become a picker" in the shop: the page, and its form in three steps. */
export class PickerSignUpPage {
  constructor(private readonly page: Page) {}

  async goto() {
    await this.page.goto("/en/become-a-picker");
  }

  async signUp({ name, mobile }: { name: string; mobile: string }) {
    const form = this.page.getByRole("main");
    const go = () => form.getByRole("button", { name: "Continue" }).click();
    await form.getByRole("button", { name: "Sign up" }).click();
    await form.getByLabel("Name", { exact: true }).fill(name);
    await form.getByLabel("Phone number").fill(mobile);
    await form.getByLabel("Town where you live").fill("Pori");
    await go();
    await form.getByLabel("Weekends").check();
    await form.getByRole("group", { name: "Do you have a car?" }).getByLabel("Yes").check();
    await form.getByLabel("Often").check();
    await go();
    await form.getByLabel("I am 18 or over and live in Finland").check();
    await form.getByRole("button", { name: "Send" }).click();
  }

  get thanks(): Locator {
    return this.page.getByRole("heading", { name: "Thank you for signing up!" });
  }
}

/** A picker's own page, behind the private link: the trips, and what the shop bought. */
export class PickerOwnPage {
  constructor(private readonly page: Page) {}

  async open(link: string) {
    await this.page.goto(link);
  }

  trip(berry: string): Locator {
    return this.page
      .getByRole("listitem")
      .filter({ has: this.page.getByRole("heading", { name: berry, exact: true }) });
  }

  async say(berry: string, answer: "I'm coming" | "I can't come") {
    await this.trip(berry).getByRole("button", { name: answer, exact: true }).click();
  }

  get berries(): Locator {
    return this.page.getByRole("region", { name: "Your berries" });
  }
}
