import { expect, type Locator, type Page } from "@playwright/test";

/** Chooses a card or a star. Its radio button is there but not drawn, so a person presses the words around it. */
export async function choose(where: Page | Locator, name: string | RegExp) {
  const radio = where.getByRole("radio", { name });
  await radio.locator("xpath=ancestor::label").click();
  await expect(radio).toBeChecked();
}
