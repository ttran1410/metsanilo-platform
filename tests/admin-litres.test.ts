import { describe, expect, it } from "vitest";
import { litresText, parseLitres } from "@/app/admin/availability/day-model";
import { orderLitres, orderMoney } from "@/app/admin/orders/list/order-presentation";
import { litres } from "@/app/admin/seasons/season-model";

/** Intl separates thousands with a no-break space. */
const spaces = (text: string) => text.replace(/\s/g, " ");

describe("litres in the admin", () => {
  it("are written as money is, with a space for thousands and a decimal comma", () => {
    expect(spaces(orderMoney(140_050))).toBe("1 400,50 €");
    for (const write of [orderLitres, litres]) {
      expect(spaces(write(1_400_000))).toBe("1 400 L");
      expect(spaces(write(2_500))).toBe("2,5 L");
    }
  });

  it("fill a field without thousands separators, and are read back exactly", () => {
    expect([1_400_000, 1_234_500, 2_500, 125].map(litresText)).toEqual(["1400", "1234,5", "2,5", "0,125"]);
    for (const ml of [1_400_000, 1_234_500, 2_500, 125]) expect([litresText(ml), orderLitres(ml)].map(parseLitres)).toEqual([ml, ml]);
  });
});
