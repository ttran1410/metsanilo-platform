import { describe, expect, it } from "vitest";
import { loadSettingsData, type SettingsLoadErrorSetter, type SettingsLoadErrors } from "@/app/admin/settings/settings-loaders";

describe("independent Settings section loading", () => {
  it("keeps successful sections available when another section fails and clears recovered errors", async () => {
    let errors: SettingsLoadErrors = {};
    const loaded: Record<string, unknown> = {};
    const setErrors: SettingsLoadErrorSetter = (update) => {
      errors = update(errors);
    };
    const save = (key: string) => (value: unknown) => {
      loaded[key] = value;
    };

    await Promise.all([
      loadSettingsData("identity", async () => ({ nameFi: "Metsänilo" }), save("identity"), setErrors),
      loadSettingsData("payments", async () => { throw new Error("Payment settings unavailable"); }, save("payments"), setErrors),
      loadSettingsData("fulfillment", async () => ["Pori pickup"], save("fulfillment"), setErrors),
      loadSettingsData("channels", async () => { throw "channel fetch failed"; }, save("channels"), setErrors),
    ]);

    expect(loaded).toEqual({ identity: { nameFi: "Metsänilo" }, fulfillment: ["Pori pickup"] });
    expect(errors).toEqual({
      payments: "Payment settings unavailable",
      channels: "Settings unavailable",
    });

    await loadSettingsData("payments", async () => ["BANK_TRANSFER"], save("payments"), setErrors);

    expect(loaded.payments).toEqual(["BANK_TRANSFER"]);
    expect(errors).toEqual({ channels: "Settings unavailable" });
  });
});