import type { Page } from "@playwright/test";

export class ReviewsPage {
  constructor(private readonly page: Page) {}

  async publish(text: string) {
    await this.page.goto("/admin/reviews");
    await this.page.getByText(text).first().click();
    await this.page.getByRole("button", { name: "Publish", exact: true }).click();
    await this.page
      .getByRole("dialog", { name: "Publish this review?" })
      .getByRole("button", { name: "Publish" })
      .click();
  }
}
