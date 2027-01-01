import type { Page } from "@playwright/test";
import { PRICE_CENTS } from "@data/orderBuilder";
import { expect, test } from "@fixtures/shopTest";
import { NewLookReservePage, type Locale } from "@pages/shop/newLookReservePage";

/** The sentences that these tests check, in both languages. */
const texts = {
  fi: {
    sevenBuckets: "7 ämpäriä, 70 l",
    sevenReserved: "7 × 10 l ämpäri (70 l)",
    sevenPrice: "490 €",
    twoReserved: "2 × 10 l ämpäri (20 l)",
    twoPrice: "140 €",
    oneFiveLitres: "5 litran koko: yksi varausta kohti.",
    fiveLitres: "5 l ämpäri",
    fivePrice: "35 €",
    youCollect: "Haet varauksesi",
    weBring: "Tuomme varauksesi",
    call: "Soita",
    text: "Tekstiviesti",
    keptEverything: "Kaikki muu on tallessa.",
    filledUp: "ehti täyttyä",
  },
  en: {
    sevenBuckets: "7 buckets, 70 l",
    sevenReserved: "7 × 10 l bucket (70 l)",
    sevenPrice: "€490",
    twoReserved: "2 × 10 l bucket (20 l)",
    twoPrice: "€140",
    oneFiveLitres: "5 litre size: one per reservation.",
    fiveLitres: "5 l bucket",
    fivePrice: "€35",
    youCollect: "You collect it",
    weBring: "We bring it to you",
    call: "Call",
    text: "Text message",
    keptEverything: "Everything else is kept.",
    filledUp: "just filled up",
  },
};

// Not the city that the field starts with, so a typed city that got lost is noticed.
const address = { street: "Testikatu 2", postalCode: "28400", city: "Ulvila" };

const berryName = (berry: { name: string; nameFi: string }, locale: Locale) =>
  locale === "fi" ? berry.nameFi : berry.name;

/** The phone number of the test shop, as a customer reads it. */
const shopNumber = "+358 40 123 4567";
const callLink = "tel:+358401234567";

/** The phone field and the sent page show spaces between the digits. */
const shownNumber = (mobile: string) => new RegExp([...mobile.slice(-9)].join("\\s?"));

async function frontPage(page: Page, locale: Locale) {
  const shop = new NewLookReservePage(page, locale);
  await shop.gotoFrontPage();
  await expect(shop.tryingBar).toContainText("Sato");
  return shop;
}

for (const locale of ["fi", "en"] as const) {
  const t = texts[locale];

  test.describe(`A whole reservation in the look Sato, ${locale}`, { tag: ["@ui", "@sato"] }, () => {
    // A whole flow with its own berries takes up to half a minute in Safari's engine on GitHub.
    test.slow();

    test("[SHOP-01] Several buckets, pickup. Before: a day has plenty of berries, and 10 l costs 70 €. Anna takes 7 buckets, picks a day and pickup, writes name and phone, and sends. Result: she sees a reservation number, 70 l and 490 €. The shop keeps 70 l for that day.", async ({
      newLookCustomer: { page },
      orderBuilder,
      managerApi,
    }) => {
      const berry = await orderBuilder.berryForSale({ tenLitresToo: true });
      await expect(await managerApi.catalog.setCapacity(berry.productId, berry.day, 100_000)).toBeOK();
      const customer = { name: `Anna ${berry.run}`, mobile: berry.mobile };
      const shop = await frontPage(page, locale);
      await shop.chooseOnFrontPage(berryName(berry, locale), 10);

      await shop.chooseBuckets(3);
      await shop.typeBuckets(7);
      await expect(page.getByText(t.sevenBuckets)).toBeVisible();
      await shop.chooseFreeDay();
      await expect(shop.pickup).toHaveAttribute("aria-pressed", "true");
      await shop.continueToDetails();
      await shop.fillDetails(customer);
      await shop.send();

      await expect(shop.sentHeading).toBeFocused();
      await expect(shop.receipt).toContainText(`${berryName(berry, locale)}, ${t.sevenReserved}`);
      await expect(shop.receipt).toContainText(t.sevenPrice);
      await expect(page.getByText(t.youCollect)).toBeVisible();
      await expect(page.getByText(shownNumber(customer.mobile))).toBeVisible();
      const reference = await shop.receipt.getByText(/^R-[0-9A-F]{10}$/).innerText();
      expect(await managerApi.orders.search(reference)).toMatchObject([
        {
          productId: berry.productId,
          quantity: 7,
          volumeMl: 70_000,
          itemSubtotalCents: 14 * PRICE_CENTS,
          fulfillmentDate: berry.day,
          fulfillmentMethod: "PICKUP",
          customerName: customer.name,
          mobile: customer.mobile,
        },
      ]);
      expect(await managerApi.catalog.reservedMl(berry.productId, berry.day)).toBe(70_000);
    });

    test('[SHOP-02] A small size, delivery. Before: 5 l costs 35 €. Eino picks 5 l and delivery, writes name, phone and street, and sends. Result: one bucket only for this size. The page says "We bring it to you", 35 €.', async ({
      newLookCustomer: { page },
      orderBuilder,
      managerApi,
    }) => {
      const berry = await orderBuilder.berryForSale({ tenLitresToo: true });
      const customer = { name: `Eino ${berry.run}`, mobile: berry.mobile };
      const shop = await frontPage(page, locale);
      await shop.chooseOnFrontPage(berryName(berry, locale), 5);

      await expect(page.getByText(t.oneFiveLitres)).toBeVisible();
      await shop.chooseFreeDay();
      await shop.chooseDelivery();
      await shop.continueToDetails();
      await shop.fillDetails(customer, address);
      await shop.send();

      await expect(shop.sentHeading).toBeFocused();
      await expect(shop.receipt).toContainText(`${berryName(berry, locale)}, ${t.fiveLitres}`);
      await expect(shop.receipt).toContainText(t.fivePrice);
      await expect(page.getByText(t.weBring)).toBeVisible();
      await expect(page.getByText(`${address.street}, ${address.postalCode} ${address.city}`)).toBeVisible();
      const reference = await shop.receipt.getByText(/^R-[0-9A-F]{10}$/).innerText();
      expect(await managerApi.orders.search(reference)).toMatchObject([
        {
          productId: berry.productId,
          quantity: 1,
          volumeMl: 5000,
          itemSubtotalCents: PRICE_CENTS,
          fulfillmentDate: berry.day,
          fulfillmentMethod: "DELIVERY",
          mobile: customer.mobile,
          streetAddress: address.street,
          postalCode: address.postalCode,
          city: address.city,
        },
      ]);
      expect(await managerApi.catalog.reservedMl(berry.productId, berry.day)).toBe(5000);
    });

    test("[SHOP-03] Changing the berry on the last step. Before: Liisa has written name, phone and address. She changes to another berry. Result: what she typed stays. Only if that berry isn't sold that day, she picks the day again.", async ({
      newLookCustomer: { page },
      orderBuilder,
      managerApi,
    }) => {
      const first = await orderBuilder.berryForSale({ tenLitresToo: true });
      const sameDay = await orderBuilder.berryForSale({ tenLitresToo: true });
      const otherDay = await orderBuilder.berryForSale({ tenLitresToo: true, inDays: 8 });
      const customer = { name: `Liisa ${first.run}`, mobile: first.mobile };
      const shop = await frontPage(page, locale);
      const expectTyped = async () => {
        await expect(shop.name).toHaveValue(customer.name);
        await expect(shop.mobile).toHaveValue(shownNumber(customer.mobile));
        await expect(shop.street).toHaveValue(address.street);
        await expect(shop.postalCode).toHaveValue(address.postalCode);
        await expect(shop.city).toHaveValue(address.city);
      };

      await shop.chooseOnFrontPage(berryName(first, locale), 10);
      await shop.chooseBuckets(2);
      await shop.chooseFreeDay();
      await shop.chooseDelivery();
      await shop.continueToDetails();
      await shop.fillDetails(customer, address);

      await test.step("Another berry of the same day: the customer stays on the last step", async () => {
        await shop.changeBerry(berryName(sameDay, locale), 10);
        await expect(
          page.getByText(`${berryName(sameDay, locale)}, ${t.twoReserved}`, { exact: false }),
        ).toBeVisible();
        await expect(shop.detailsHeading).toBeVisible();
        await expectTyped();
      });

      await test.step("A berry that is not sold that day: only the day is asked again", async () => {
        await shop.changeBerry(berryName(otherDay, locale), 10);
        await expect(shop.dayHeading).toBeVisible();
        await expect(shop.refusal(t.keptEverything)).toBeVisible();
        await expect(shop.delivery).toHaveAttribute("aria-pressed", "true");
        await shop.chooseFreeDay();
        await shop.continueToDetails();
        await expectTyped();
      });

      await shop.send();

      await expect(shop.sentHeading).toBeFocused();
      await expect(shop.receipt).toContainText(`${berryName(otherDay, locale)}, ${t.twoReserved}`);
      await expect(shop.receipt).toContainText(t.twoPrice);
      expect(await managerApi.orders.search(customer.name)).toMatchObject([
        {
          productId: otherDay.productId,
          quantity: 2,
          fulfillmentDate: otherDay.day,
          fulfillmentMethod: "DELIVERY",
          streetAddress: address.street,
        },
      ]);
      expect(await managerApi.catalog.reservedMl(otherDay.productId, otherDay.day)).toBe(20_000);
      expect(await managerApi.catalog.reservedMl(first.productId, first.day)).toBe(0);
      expect(await managerApi.catalog.reservedMl(sameDay.productId, sameDay.day)).toBe(0);
    });

    test("[SHOP-04] The day fills up while she types. Before: a day has 20 l left, and Anna chooses all 20. Someone else reserves them by phone, then Anna presses Send. Result: she is told the day filled up, and no order is made. Her name and phone stay, and she picks another day.", async ({
      newLookCustomer: { page },
      orderBuilder,
      managerApi,
    }) => {
      const berry = await orderBuilder.berryForSale({ tenLitresToo: true, nextDayToo: true });
      const customer = { name: `Anna ${berry.run}`, mobile: berry.mobile };
      const shop = await frontPage(page, locale);
      await shop.chooseOnFrontPage(berryName(berry, locale), 10);
      await shop.chooseBuckets(2);
      // The first of the two days.
      await expect(shop.freeDays).toHaveCount(2);
      await shop.chooseDay(0);
      await shop.continueToDetails();
      await shop.fillDetails(customer);

      // Meanwhile somebody else reserves all 20 l of that day by phone.
      await expect(
        await managerApi.orders.createByPhone({
          productId: berry.productId,
          packageId: berry.tenLitresPackageId!,
          quantity: 2,
          fulfillmentDate: berry.day,
          fulfillmentMethod: "PICKUP",
          customerName: `QA Other ${berry.run}`,
          email: `qa-${berry.run}@example.com`,
          status: "CONFIRMED",
          source: "PHONE",
        }),
      ).toBeOK();
      await shop.send();

      await expect(shop.refusal(t.filledUp)).toBeVisible();
      await expect(shop.dayHeading).toBeFocused();
      await expect(shop.fullDays).toHaveCount(1);
      expect(await managerApi.orders.search(customer.name)).toEqual([]);
      expect(await managerApi.catalog.reservedMl(berry.productId, berry.day)).toBe(20_000);

      await shop.chooseFreeDay();
      await shop.continueToDetails();
      await expect(shop.name).toHaveValue(customer.name);
      await expect(shop.mobile).toHaveValue(shownNumber(customer.mobile));
      await shop.send();

      await expect(shop.sentHeading).toBeFocused();
      await expect(shop.receipt).toContainText(`${berryName(berry, locale)}, ${t.twoReserved}`);
      expect(await managerApi.orders.search(customer.name)).toMatchObject([
        { quantity: 2, volumeMl: 20_000, fulfillmentDate: berry.nextDay },
      ]);
      expect(await managerApi.catalog.reservedMl(berry.productId, berry.nextDay)).toBe(20_000);
    });

    test("[SHOP-05] On every step of the reservation the shop's number is there to call. On the confirmation page the customer can call, send a text or use WhatsApp, in that order.", async ({
      newLookCustomer: { page },
      orderBuilder,
    }) => {
      const berry = await orderBuilder.berryForSale();
      const shop = new NewLookReservePage(page, locale);
      const expectNumberToCall = async () => {
        await expect(shop.helpNumber).toHaveText(shopNumber);
        await expect(shop.helpNumber).toHaveAttribute("href", callLink);
      };

      await shop.goto();
      await expect(shop.berryHeading).toBeVisible();
      await expectNumberToCall();
      await shop.chooseBerry(berryName(berry, locale), t.fiveLitres);
      await expectNumberToCall();
      await shop.chooseFreeDay();
      await shop.continueToDetails();
      await expectNumberToCall();
      await shop.fillDetails({ name: `Aino ${berry.run}`, mobile: berry.mobile });
      await shop.send();

      await expect(shop.sentHeading).toBeVisible();
      await expect(shop.contactLinks).toHaveText([`${t.call} ${shopNumber}`, t.text, "WhatsApp"]);
      for (const [index, address] of [callLink, "sms:+358401234567", "https://wa.me/358401234567"].entries())
        await expect(shop.contactLinks.nth(index)).toHaveAttribute("href", address);
    });
  });
}
