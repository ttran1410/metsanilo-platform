import { shopDay } from "@environment/settings";
import { expect, test } from "@fixtures/shopTest";

/** Nine days from today always hold a weekend, and at most seven working days: with more, the shop shows one month at a time. */
const LAST = 8;
const days = Array.from({ length: LAST + 1 }, (_, index) => shopDay(index));
const isWeekend = (day: string) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

test(
  "[E2E-05] A manager opens a season, pauses it for heavy rain, and completes it when its orders are finished",
  { tag: ["@ui", "@workflow"] },
  async ({ customer, staff, manager, managerApi, orderBuilder }) => {
    test.slow();
    const bilberry = await orderBuilder.berry();
    const lingonberry = await orderBuilder.berry();
    const { reservePage, page: customerPage } = customer;
    const { seasonsPage } = manager;
    const season = `Summer ${bilberry.run}`;
    const anna = { name: `Anna ${bilberry.run}`, mobile: bilberry.mobile };
    const liisa = { name: `Liisa ${bilberry.run}`, mobile: lingonberry.mobile };
    const orderOf = async (name: string) => (await managerApi.orders.search(name))[0];

    await test.step("The manager makes a season with two berries. Only the first gets litres: 20 L a day, Monday to Friday", async () => {
      await seasonsPage.goto();
      await seasonsPage.startNewSeason({
        nameFi: `Kesä ${bilberry.run}`,
        nameEn: season,
        startDate: shopDay(0),
        endDate: shopDay(LAST),
      });
      await seasonsPage.pressInForm("Next: berries");
      await seasonsPage.addBerry(bilberry.name, { perDay: "20", on: "Mon–Fri" });
      await seasonsPage.addBerry(lingonberry.name);
      await seasonsPage.pressInForm("Next: check");
      await expect(seasonsPage.check.getByRole("listitem")).toHaveCount(2);
    });

    await test.step("The manager starts selling: the message says that the second berry cannot be ordered yet", async () => {
      await seasonsPage.pressInForm("Start selling");
      await expect(
        seasonsPage.savedMessage(`${season} started. Cannot be ordered yet: ${lingonberry.name}.`),
      ).toBeVisible();
    });

    await test.step("Anna sees only Monday to Friday, and reserves 5 L", async () => {
      await reservePage.goto();
      expect(await reservePage.daysFor(bilberry.name)).toEqual(days.filter((day) => !isWeekend(day)));
      await reservePage.fillIn(bilberry.name, anna);
      await reservePage.send();
      await expect(reservePage.sent).toBeVisible();
    });

    await test.step("Heavy rain: the manager pauses the season and must write a reason. Liisa has the page open", async () => {
      await reservePage.goto();
      await reservePage.fillIn(bilberry.name, liisa);
      await seasonsPage.pauseSeason("");
      await expect(seasonsPage.dialog.getByRole("alert")).toContainText("Write a short reason");
      await seasonsPage.dialog.getByLabel("Reason").fill("Heavy rain");
      await seasonsPage.pressInForm("Pause season");
      await expect(seasonsPage.savedMessage(`${season} paused`)).toBeVisible();
    });

    await test.step("Liisa cannot reserve, and after a reload the berry cannot be chosen", async () => {
      await reservePage.send();
      await expect(reservePage.alert.first()).toBeVisible();
      await expect(reservePage.sent).toBeHidden();
      await reservePage.goto();
      await expect(reservePage.berry(bilberry.name)).toBeDisabled();
      expect(await orderOf(liisa.name)).toBeUndefined();
    });

    await test.step("Staff can still confirm Anna's order", async () => {
      await staff.orderDetailPage.openNewOrderOf(anna.name);
      await staff.orderDetailPage.confirmAfterContact("Phone");
      await expect(staff.orderDetailPage.savedMessage("Order confirmed")).toBeVisible();
    });

    await test.step("The manager resumes the season, and Liisa reserves", async () => {
      await seasonsPage.takeAction("Resume season");
      await seasonsPage.pressInForm("Resume season");
      await expect(seasonsPage.savedMessage(`${season} resumed`)).toBeVisible();
      await reservePage.goto();
      await reservePage.fillIn(bilberry.name, liisa);
      await reservePage.send();
      await expect(reservePage.sent).toBeVisible();
    });

    await test.step("The manager tries to complete the season: refused, because two orders are not finished", async () => {
      await seasonsPage.goto((await managerApi.catalog.seasonCalled(season)).season.id);
      await seasonsPage.takeAction("Complete season");
      await expect(seasonsPage.refusal).toContainText(`${season} cannot be completed yet`);
      await seasonsPage.refusal
        .getByRole("button", { name: /Close|Cancel|Back|Keep/ })
        .first()
        .click();
      expect((await managerApi.catalog.seasonCalled(season)).season.status).toBe("ACTIVE");
    });

    await test.step("Staff finish both orders, and the manager completes the season", async () => {
      await staff.orderDetailPage.openNewOrderOf(liisa.name);
      await staff.orderDetailPage.confirmAfterContact("Phone");
      await expect(staff.orderDetailPage.savedMessage("Order confirmed")).toBeVisible();
      for (const { name } of [anna, liisa]) {
        let { order } = await managerApi.orders.detail((await orderOf(name))!.id);
        for (const step of ["PICKING", "READY", "PICKED_UP"]) order = await orderBuilder.move(order, step);
      }
      await seasonsPage.goto((await managerApi.catalog.seasonCalled(season)).season.id);
      await seasonsPage.takeAction("Complete season");
      await seasonsPage.refusal.getByRole("button", { name: "Complete season" }).click();
      await expect(seasonsPage.savedMessage(`${season} completed`)).toBeVisible();
    });

    await test.step("The shop takes no new orders for it", async () => {
      await customerPage.goto("/en/reserve");
      await expect(reservePage.berry(bilberry.name)).toBeDisabled();
    });
  },
);
