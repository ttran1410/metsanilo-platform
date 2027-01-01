import { describe, expect, it } from "vitest";
import { availabilityStatus, bestValuePackageId, isFull, nextPickup, type HomeProduct } from "@/app/[locale]/_shop/catalog";

const day = (date: string, remainingMl: number, closed: Partial<HomeProduct["dates"][number]> = {}) => ({ date, remainingMl, acceptsOrders: true, soldOut: false, ...closed });
const berry = (values: Partial<HomeProduct> = {}): HomeProduct => ({
  id: "berry", name: "Mustikka", description: "", media: [], reservable: true, availableFrom: "2027-07-01", availableThrough: "2027-08-31",
  packages: [{ id: "one", label: "1 L", volumeMl: 1000, priceCents: 1200 }, { id: "five", label: "5 L", volumeMl: 5000, priceCents: 4000 }, { id: "ten", label: "10 L", volumeMl: 10000, priceCents: 7000 }],
  dates: [day("2027-07-20", 9000)], ...values,
});

describe("the next pickup day", () => {
  it("adds up the litres of the berries that can be reserved, on that day only", () => {
    const products = [
      berry({ dates: [day("2027-07-21", 9000), day("2027-07-22", 50000)] }),
      berry({ id: "second", dates: [day("2027-07-21", 4000)] }),
      berry({ id: "staff-only", reservable: false, dates: [day("2027-07-21", 70000)] }),
      berry({ id: "closed", dates: [day("2027-07-21", 30000, { acceptsOrders: false })] }),
    ];
    expect(nextPickup(products, "2027-07-20")).toEqual({ date: "2027-07-21", remainingMl: 13000 });
  });

  it("suggests tomorrow before today, and today when nothing else is open", () => {
    expect(nextPickup([berry({ dates: [day("2027-07-20", 9000), day("2027-07-21", 1000)] })], "2027-07-20")?.date).toBe("2027-07-21");
    expect(nextPickup([berry()], "2027-07-20")?.date).toBe("2027-07-20");
  });

  it("is missing when every day is full or closed", () => {
    expect(nextPickup([berry({ dates: [day("2027-07-21", 0, { soldOut: true }), day("2027-07-22", 9000, { acceptsOrders: false })] })], "2027-07-20")).toBeUndefined();
  });
});

describe("a day with less than the smallest package (#746)", () => {
  const five = [{ id: "five", label: "5 L", volumeMl: 5000, priceCents: 4000 }];
  const three = berry({ packages: five, dates: [day("2027-07-21", 3000)] });

  it("is no offer: not the next pickup, and the berry is not available", () => {
    expect(nextPickup([three], "2027-07-20")).toBeUndefined();
    expect(nextPickup([three, berry({ id: "other", packages: five, dates: [day("2027-07-22", 5000)] })], "2027-07-20")).toEqual({ date: "2027-07-22", remainingMl: 5000 });
    expect(availabilityStatus(three, "2027-07-20", false)).toEqual({ status: "batches_updating" });
  });

  it("makes the berry full, and a closed day does not", () => {
    expect([isFull(three), isFull(berry()), isFull(berry({ dates: [day("2027-07-21", 9000, { acceptsOrders: false })] })), isFull(berry({ dates: [] }))]).toEqual([true, false, false, false]);
  });
});

describe("the best value", () => {
  it("is the lowest price per litre of the packages that fit a day", () => {
    expect(bestValuePackageId(berry({ dates: [day("2027-07-20", 10000)] }))).toBe("ten");
    expect(bestValuePackageId(berry())).toBe("five");
    expect(bestValuePackageId(berry({ dates: [] }))).toBeUndefined();
  });
});

describe("the state of a berry and its packages", () => {
  const today = "2027-07-20";
  it.each([
    ["paused, whatever else is true", berry({ seasonEnded: true }), true, undefined, { status: "paused" }],
    ["paused when its harvest is, and no day is on sale (#1463)", berry({ harvestPaused: true, availableFrom: "2027-08-01", dates: [] }), false, undefined, { status: "paused" }],
    ["available while another harvest still sells days", berry({ harvestPaused: true }), false, undefined, { status: "available" }],
    ["upcoming, with the first day, while no day is on sale yet", berry({ availableFrom: "2027-08-01", dates: [] }), false, undefined, { status: "upcoming", from: "2027-08-01" }],
    ["available before the first day when sold in advance (#1449)", berry({ availableFrom: "2027-08-01", dates: [day("2027-08-02", 9000)] }), false, undefined, { status: "available", from: "2027-08-01" }],
    ["to ask about before the first day when only staff take orders", berry({ availableFrom: "2027-08-01", dates: [day("2027-08-02", 9000)], reservable: false }), false, undefined, { status: "ask", from: "2027-08-01" }],
    ["updating for a package that does not fit a day sold in advance", berry({ availableFrom: "2027-08-01", dates: [day("2027-08-02", 9000)] }), false, 10000, { status: "batches_updating" }],
    ["full before the first day when every day sold in advance is taken (#1475)", berry({ availableFrom: "2027-08-01", dates: [day("2027-08-02", 0, { soldOut: true })] }), false, undefined, { status: "batches_updating", from: "2027-08-01" }],
    ["ended after its last day", berry({ availableThrough: "2027-07-19" }), false, undefined, { status: "season_ended" }],
    ["ended when staff ended it early", berry({ seasonEnded: true }), false, undefined, { status: "season_ended" }],
    ["available", berry(), false, undefined, { status: "available" }],
    ["to ask about when only staff take orders", berry({ reservable: false }), false, undefined, { status: "ask" }],
    ["updating without an open day", berry({ dates: [day(today, 9000, { acceptsOrders: false })] }), false, undefined, { status: "batches_updating" }],
    ["available for a package that fits", berry(), false, 5000, { status: "available" }],
    ["updating for a package that does not fit", berry(), false, 10000, { status: "batches_updating" }],
  ] as const)("is %s", (_name, product, paused, volumeMl, expected) => {
    expect(availabilityStatus(product, today, paused, volumeMl)).toEqual(expected);
  });
});
