import { shopDay } from "@environment/settings";
import { expect, test } from "@fixtures/ownShopTest";
import { PickersPage } from "@pages/admin/pickersPage";
import { PickerOwnPage, PickerSignUpPage } from "@pages/shop/pickerPages";

test(
  "[E2E-11] Liisa becomes a picker, and the shop buys her berries",
  { tag: ["@ui", "@workflow", "@money"] },
  async ({ openBrowser, managerApi, orderBuilder }) => {
    test.slow();
    const manager = new PickersPage(await openBrowser("manager"));
    const liisasBrowser = await openBrowser();
    const signUpPage = new PickerSignUpPage(liisasBrowser);
    const ownPage = new PickerOwnPage(liisasBrowser);
    const berry = await orderBuilder.berry();
    const liisa = { name: "Liisa Laine", mobile: berry.mobile };

    await test.step('The page "Become a picker" is on. The usual price for blueberries is 2.50 € a litre for clean ones and 1.50 € for ones that need cleaning', async () => {
      expect((await managerApi.settings.update({ pickersVisible: true })).ok()).toBe(true);
      const prices = { cleanCents: 250, needsCleaningCents: 150 };
      expect((await managerApi.pickers.setUsualPrice(berry.productId, prices)).ok()).toBe(true);
    });

    await test.step("Liisa signs up in the shop: she is thanked, and the manager gets a notification without her name", async () => {
      await signUpPage.goto();
      await signUpPage.signUp(liisa);
      await expect(signUpPage.thanks).toBeVisible();
      await manager.page.goto("/admin/notifications");
      await expect(manager.page.getByText("Somebody signed up in the shop.").first()).toBeVisible();
      await expect(manager.page.getByText("Liisa")).toHaveCount(0);
    });

    const link =
      await test.step("The manager calls her, adds her to the team, and gets her private link to send", async () => {
        await manager.goto();
        await manager.open(liisa.name);
        await manager.press("Mark as called");
        await expect(manager.savedMessage("Saved as called")).toBeVisible();
        // The page loads her again. Before that, the next step is refused as somebody else's change.
        await expect(manager.page.getByRole("button", { name: "Mark as called" })).toHaveCount(0);
        await manager.press("Add to the team");
        await expect(manager.savedMessage("Liisa Laine is in the team")).toBeVisible();
        return manager.privateLink("Liisa");
      });

    await test.step("The manager plans a blueberry trip with 2 places", async () => {
      await manager.goto("/trips");
      // Today, so that litres can be recorded. Late, so that it has not started when Liisa answers.
      await manager.planTrip({
        berry: berry.name,
        day: shopDay(0),
        starts: "23:58",
        ends: "23:59",
        place: "Market square",
        places: 2,
      });
      await expect(manager.savedMessage(/^Trip on .* created/)).toBeVisible();
      await expect(manager.onTrip(liisa.name)).toContainText("No answer");
    });

    await test.step("Liisa opens her link and says that she is coming: 1 place is left", async () => {
      await ownPage.open(link);
      const trip = ownPage.trip(berry.name);
      await expect(trip).toContainText("2 places free");
      await expect(trip).toContainText("2.50");
      await expect(trip).toContainText("1.50");
      await ownPage.say(berry.name, "I'm coming");
      await expect(trip).toContainText("You are coming. See you then!");
      await manager.page.reload();
      await expect(manager.onTrip(liisa.name)).toContainText("Coming");
      await expect(manager.page.getByText("1 of 2 coming")).toBeVisible();
    });

    await test.step("Liisa brings 10 l clean and 4 l that need cleaning: the manager checks the quality and records them, 31 €", async () => {
      const dialog = await manager.openLitres(liisa.name);
      await dialog.getByLabel("We looked at the berries together, and they pass").check();
      await dialog.getByLabel("Clean, litres").fill("10");
      await dialog.getByLabel("Needs cleaning, litres").fill("4");
      await expect(dialog).toContainText(/You pay\s*31\s€/);
      await dialog.getByRole("button", { name: "Save litres" }).click();
      await expect(manager.onTrip(liisa.name)).toContainText("10 L clean, 4 L need cleaning");
    });

    await test.step("The manager pays her with MobilePay and marks it as paid", async () => {
      await manager.goto("/to-pay");
      await manager.open(liisa.name);
      await manager.markAsPaid("31 €");
      await expect(manager.savedMessage(/31\s€ marked as paid with MobilePay/)).toBeVisible();
    });

    await test.step('Liisa opens her link again: she sees her litres, 31 € and "Paid"', async () => {
      await ownPage.open(link);
      await expect(ownPage.berries).toContainText(/14 L, 31\s€|14 L, €31/);
      await expect(ownPage.berries).toContainText("Paid");
      await expect(ownPage.berries).not.toContainText("We pay you soon");
    });
  },
);
