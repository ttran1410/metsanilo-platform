import type { Locator, Page } from "@playwright/test";
import { onPhone } from "@data/screens";

/** Signing in, choosing a first own password, and what a person sees of the admin afterwards. */
export class SignInPage {
  constructor(private readonly page: Page) {}

  async goto() {
    await this.page.goto("/admin/login");
  }

  async signIn(email: string, password: string) {
    await this.page.getByLabel("Email").fill(email);
    await this.page.getByLabel("Password", { exact: true }).fill(password);
    await this.page.getByRole("button", { name: "Sign in", exact: true }).click();
  }

  get newPassword(): Locator {
    return this.page.getByLabel("New password", { exact: true });
  }

  async choosePassword(firstPassword: string, password: string) {
    await this.page.getByLabel("First password", { exact: true }).fill(firstPassword);
    await this.newPassword.fill(password);
    await this.page.getByRole("button", { name: "Save password" }).click();
  }

  get passwordSaved(): Locator {
    return this.page.getByText("Password saved.");
  }

  get suspended(): Locator {
    return this.page.getByText("Your account is suspended.");
  }

  /** Covers a page that was open when the sign-in ended. */
  get signedOut(): Locator {
    return this.page.getByRole("alertdialog", { name: "You have been signed out" });
  }

  async signInAgain() {
    await this.signedOut.getByRole("button", { name: "Sign in again" }).click();
  }

  /** Opens the menu. On a phone it opens from the bar at the bottom. */
  async openMenu() {
    if (onPhone(this.page))
      await this.page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Menu" }).click();
    await this.page.getByRole("navigation", { name: "Modules" }).waitFor();
  }

  /** A page in the menu, or on a phone also in the bar at the bottom. Open the menu first. */
  menuLink(name: RegExp): Locator {
    return this.page.getByRole("navigation").getByRole("link", { name });
  }
}
