import { expect, test as setup } from "@playwright/test";
import { readData } from "@api/readData";
import { newUserSchema } from "@api/schemas";
import { ShopApi } from "@api/shopApi";
import { people, type Person } from "@data/people";
import { baseURL, newPassword, sessionFile } from "@environment/settings";

/** Every first password must be changed, so each person signs in twice. The second sign-in is saved for the tests. */
setup("create the people and sign them in", async ({ playwright }) => {
  const signIn = async (person: Person, firstPassword: string) => {
    const { email, address } = people[person];
    const context = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { origin: baseURL, "x-forwarded-for": address },
    });
    const { users } = new ShopApi(context);
    const password = newPassword();
    await expect(await users.signIn(email, firstPassword)).toBeOK();
    await expect(await users.changePassword(firstPassword, password)).toBeOK();
    await expect(await users.signIn(email, password)).toBeOK();
    await context.storageState({ path: sessionFile(person) });
    return { users, close: () => context.dispose() };
  };

  const admin = await signIn("admin", process.env.QA_ADMIN_PASSWORD!);
  for (const person of ["manager", "staff", "content"] as const) {
    const { email, displayName, role } = people[person];
    const created = await readData(
      await admin.users.create({ email, displayName, role }),
      newUserSchema,
      201,
    );
    await (await signIn(person, created.temporaryPassword)).close();
  }
  await admin.close();
});
