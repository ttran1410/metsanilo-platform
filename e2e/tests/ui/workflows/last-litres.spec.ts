import { shopIsReady } from "@data/shopIsReady";
import { expect, test } from "@fixtures/shopTest";

test(
  "[E2E-03] Two customers want the last litres, and the one who was too late gets them after a cancellation",
  { tag: ["@ui", "@workflow"] },
  async ({ customer, newLookCustomer, staff, managerApi }) => {
    test.slow();
    const berry = await shopIsReady(managerApi);
    const { newOrderPage, orderDetailPage, waitingListPage } = staff;
    const anna = { name: `Anna ${berry.run}`, mobile: berry.mobile.replace("+35840", "+35841") };
    const liisa = { name: `Liisa ${berry.run}`, mobile: berry.mobile };
    // The field shows spaces between the digits.
    const shownNumber = new RegExp(`${[...anna.mobile.slice(-9)].join("\\s?")}$`);
    const reservedMl = () => managerApi.catalog.reservedMl(berry.productId, berry.day);

    await test.step("The day has only 5 L left, and the waiting list is switched on", async () => {
      await expect(await managerApi.catalog.setCapacity(berry.productId, berry.day, 5000)).toBeOK();
    });

    await test.step("Anna and Liisa both open the reservation page and choose 5 L", async () => {
      await newLookCustomer.reservePage.goto();
      await newLookCustomer.reservePage.fillIn(berry.name, "5 l bucket", anna);
      await customer.reservePage.goto();
      await customer.reservePage.fillIn(berry.name, liisa);
    });

    await test.step("Liisa sends first and gets them", async () => {
      await customer.reservePage.send();
      await expect(customer.reservePage.sent).toBeVisible();
      expect(await reservedMl()).toBe(5000);
    });

    await test.step("Anna sends: the day just filled up, and no order is made", async () => {
      await newLookCustomer.reservePage.send();
      await expect(newLookCustomer.reservePage.refusal("just filled up")).toBeVisible();
      expect(await reservedMl()).toBe(5000);
    });

    await test.step("Anna joins the waiting list. Her name and number are still there", async () => {
      await newLookCustomer.reservePage.askForFullDay();
      await expect(newLookCustomer.reservePage.name).toHaveValue(anna.name);
      await expect(newLookCustomer.reservePage.mobile).toHaveValue(shownNumber);
      await newLookCustomer.reservePage.joinWaitingList();
      await expect(newLookCustomer.reservePage.waitingListJoined).toBeVisible();
    });

    await test.step("Liisa can't come. Staff cancel her order, and the day has 5 L again", async () => {
      await customer.reservePage.ownPageLink.click();
      await customer.ownOrderPage.askToCancel();
      await expect(customer.page.getByText("You asked to cancel")).toBeVisible();
      await orderDetailPage.openNewOrderOf(liisa.name);
      await orderDetailPage.cancel();
      await expect(orderDetailPage.savedMessage("1 person who waits can get them")).toBeVisible();
      expect(await reservedMl()).toBe(0);
    });

    await test.step("The dashboard tells staff that Anna can get berries now", async () => {
      await waitingListPage.gotoDashboard();
      await expect(waitingListPage.onDashboard(anna.name)).toContainText("Free today");
    });

    await test.step("Staff write to Anna and make her order from the waiting list", async () => {
      await waitingListPage.openFromDashboard(anna.name);
      await waitingListPage.writeTextMessage();
      await expect(waitingListPage.asked).toBeVisible();
      // Anna answers yes, so staff open her place again.
      await waitingListPage.open(anna.name, "contacted");
      await waitingListPage.makeTheOrder();
      await newOrderPage.createAndConfirmWhatIsFilledIn();
    });

    await test.step("Her place on the waiting list closes, and the day is full again", async () => {
      expect(await reservedMl()).toBe(5000);
      await waitingListPage.open(anna.name, "archive");
      await expect(waitingListPage.orderIsMade).toBeVisible();
    });
  },
);
