import { shopDay } from "@environment/settings";
import { expect, test } from "@fixtures/shopTest";

/** The same day a year later. 29 February becomes 28 February. */
const nextYear = (day: string) => `${Number(day.slice(0, 4)) + 1}${day.slice(4).replace("-02-29", "-02-28")}`;

test(
  "[SEA-10] Copying last summer brings its berries and days, but no orders or litres, and nothing is on sale yet",
  { tag: "@ui" },
  async ({ manager, managerApi, orderBuilder }) => {
    const { seasonsPage } = manager;
    const berry = await orderBuilder.berry();
    // The summer that is copied: a berry with litres and an order.
    const [startDate, endDate] = [shopDay(3), shopDay(5)];
    const names = { nameFi: `Kesä 2026 ${berry.run}`, nameEn: `Summer 2026 ${berry.run}` };
    await expect(
      await managerApi.catalog.createSeason({ ...names, startDate: shopDay(2), endDate: shopDay(6) }),
    ).toBeOK();
    const { season } = await managerApi.catalog.seasonCalled(names.nameEn);
    await expect(
      await managerApi.catalog.openHarvest(season.id, {
        productId: berry.productId,
        startDate,
        endDate,
        days: [startDate],
        capacityMl: 20_000,
      }),
    ).toBeOK();
    await expect(
      await managerApi.orders.createByPhone({
        productId: berry.productId,
        packageId: berry.packageId,
        quantity: 1,
        fulfillmentDate: startDate,
        fulfillmentMethod: "PICKUP",
        customerName: `QA Customer ${berry.run}`,
        email: `qa-${berry.run}@example.com`,
        status: "CONFIRMED",
        source: "PHONE",
      }),
    ).toBeOK();
    const before = await managerApi.catalog.seasonCalled(names.nameEn);
    expect(before.assignments).toMatchObject([{ usage: { orderCount: 1, plannedDays: 1 } }]);

    await seasonsPage.goto(season.id);
    await seasonsPage.takeAction("Duplicate season");
    await seasonsPage.pressInForm("Next: berries");
    await expect(seasonsPage.berryInSetup(berry.name)).toBeChecked();
    await seasonsPage.pressInForm("Next: check");
    await expect(seasonsPage.check.getByRole("listitem")).toContainText(["No litres"]);
    await seasonsPage.pressInForm("Save for later");
    await expect(seasonsPage.savedMessage("saved for later. It is not on sale yet.")).toBeVisible();

    const copy = await managerApi.catalog.seasonCalled(`Summer 2027 ${berry.run}`);
    expect(copy.season).toMatchObject({
      status: "UPCOMING",
      startDate: nextYear(season.startDate),
      endDate: nextYear(season.endDate),
    });
    expect(copy.assignments).toMatchObject([
      {
        productId: berry.productId,
        startDate: nextYear(startDate),
        endDate: nextYear(endDate),
        status: "UPCOMING",
        usage: { orderCount: 0, plannedDays: 0 },
      },
    ]);
    expect(await managerApi.catalog.seasonCalled(names.nameEn)).toEqual(before);
  },
);
