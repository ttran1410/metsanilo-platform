import { newPassword } from "@environment/settings";
import { expect, test } from "@fixtures/shopTest";
import { OrderDetailPage } from "@pages/admin/orderDetailPage";
import { SignInPage } from "@pages/admin/signInPage";
import { UsersPage } from "@pages/admin/usersPage";

test(
  "[E2E-10] A new worker starts, and later leaves",
  { tag: ["@ui", "@workflow"] },
  async ({ openBrowser, managerApi, orderBuilder }) => {
    test.slow();
    const run = crypto.randomUUID().slice(0, 8);
    const pekka = { name: `Pekka ${run}`, email: `qa-pekka-${run}@example.com` };
    const ownPassword = newPassword();
    const usersPage = new UsersPage(await openBrowser("admin"));
    const page = await openBrowser();
    const signInPage = new SignInPage(page);
    const orderDetailPage = new OrderDetailPage(page);
    const paid = await orderBuilder.create({ status: "PICKED_UP", paidCents: 3500 });
    const waiting = await orderBuilder.create({ status: "NEW" });
    // The shop takes three sign-ins in ten seconds from one address. A person is slower than this test.
    let address = parseInt(run, 16) % 60_000;
    const signIn = async (password: string) => {
      address += 1;
      await page
        .context()
        .setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${address >> 8}.${address & 255}` });
      await signInPage.signIn(pekka.email, password);
    };
    const status = (path: string) => page.evaluate(async (url) => (await fetch(url)).status, path);

    const firstPassword =
      await test.step("The admin adds Pekka as Staff: a first password is shown once", async () => {
        await usersPage.goto();
        await usersPage.addStaff(pekka);
        const shown = await usersPage.firstPassword.inputValue();
        await usersPage.closeFirstPassword();
        await usersPage.open(pekka);
        await expect(usersPage.firstPassword).toHaveCount(0);
        return shown;
      });

    await test.step("Pekka signs in with it, and must choose his own password before he can do anything else", async () => {
      await signInPage.goto();
      await signIn(firstPassword);
      await expect(signInPage.newPassword).toBeVisible();
      await page.goto("/admin/orders");
      await expect(signInPage.newPassword).toBeVisible();
      expect(await status("/api/admin/orders")).toBe(403);
      await signInPage.choosePassword(firstPassword, ownPassword);
      await expect(signInPage.passwordSaved).toBeVisible();
    });

    await test.step("Pekka signs in with his new password: he sees orders, but not Users or Settings", async () => {
      await signIn(ownPassword);
      await signInPage.openMenu();
      await expect(signInPage.menuLink(/^Orders/)).toBeVisible();
      await expect(signInPage.menuLink(/Users|Settings/)).toHaveCount(0);
      expect(await status("/api/admin/orders")).toBe(200);
      for (const closed of ["users", "shop-settings"]) expect(await status(`/api/admin/${closed}`)).toBe(403);
    });

    await test.step("Pekka confirms an order", async () => {
      await orderDetailPage.goto(waiting.id);
      await orderDetailPage.confirmAfterContact("Phone");
      await expect(orderDetailPage.savedMessage(/confirmed/i)).toBeVisible();
      expect((await managerApi.orders.detail(waiting.id)).order.status).toBe("CONFIRMED");
    });

    await test.step("The admin lets Pekka return money: Pekka is signed out, and can do it after he signs in again", async () => {
      await orderDetailPage.goto(paid.id);
      await expect(orderDetailPage.moreActions).toBeVisible();
      await orderDetailPage.moreActions.click();
      await expect(orderDetailPage.returnMoneyAction).toHaveCount(0);
      await page.keyboard.press("Escape");

      await usersPage.open(pekka);
      await usersPage.allow("Orders and payments", "Refund");
      await expect(usersPage.savedMessage(/^Saved/)).toBeVisible();
      await page.reload();
      await signIn(ownPassword);
      await page.waitForURL(`**/admin/orders/${paid.id}`);
      await orderDetailPage.returnMoney("5", "One box was soft");
      await expect
        .poll(async () => (await managerApi.orders.detail(paid.id)).paymentSummary)
        .toMatchObject({
          refundedCents: 500,
        });
    });

    await test.step("Pekka leaves, and the admin suspends him: his open page stops working", async () => {
      await usersPage.open(pekka);
      await usersPage.suspend();
      await expect(usersPage.savedMessage(/suspended/i)).toBeVisible();
      expect(await status("/api/admin/orders")).toBe(401);
      // He comes back to the open page.
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(signInPage.signedOut).toBeVisible();
    });

    await test.step("Pekka tries to sign in: he is told that his account is suspended", async () => {
      await signInPage.signInAgain();
      await signIn(ownPassword);
      await expect(signInPage.suspended).toBeVisible();
    });
  },
);
