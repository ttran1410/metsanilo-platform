import type { Locator, Page } from "@playwright/test";

/** The list of users, with one person's role and rights beside it. On a phone the person covers the list. */
export class UsersPage {
  constructor(private readonly page: Page) {}

  async goto() {
    await this.page.goto("/admin/users");
  }

  /** Staff is the role that is chosen already. Afterwards the first password is on the screen. */
  async addStaff({ name, email }: { name: string; email: string }) {
    // "Add user" on a computer, "New user" on a phone.
    await this.page.getByRole("button", { name: /^(Add|New) ?user$/ }).click();
    const dialog = this.page.getByRole("dialog", { name: "Add a user" });
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByLabel("Email").fill(email);
    await dialog.getByRole("button", { name: "Create account" }).click();
  }

  get firstPassword(): Locator {
    return this.page.getByLabel("First password", { exact: true });
  }

  async closeFirstPassword() {
    await this.page.getByRole("button", { name: "I have saved it" }).click();
  }

  async open({ name, email }: { name: string; email: string }) {
    await this.page.goto(`/admin/users?q=${encodeURIComponent(email)}`);
    await this.page.getByText(name).first().click();
  }

  /** `group` and `right` as the screen says them, such as "Orders and payments" and "Refund". */
  async allow(group: string, right: string) {
    await this.page.getByText(group, { exact: true }).click();
    await this.page.getByRole("checkbox", { name: new RegExp(`^${right}\\s*(Sensitive)?$`) }).check();
    await this.page.getByRole("button", { name: "Save permissions" }).click();
  }

  async suspend() {
    await this.page.getByRole("button", { name: /^Suspend( account)?$/ }).click();
    await this.page
      .getByRole("alertdialog")
      .or(this.page.getByRole("dialog", { name: /^Suspend/ }))
      .getByRole("button", { name: "Suspend account" })
      .click();
  }

  /** The short message after something was saved. */
  savedMessage(text: string | RegExp): Locator {
    return this.page.getByRole("status").filter({ hasText: text });
  }
}
