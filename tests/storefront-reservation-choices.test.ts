import { describe, expect, it } from "vitest";
import { isBestPrice, mostBuckets, nextBucketDay, packageSizes, type HomeProduct } from "@/app/[locale]/_shop/catalog";
import { calendarMonth, shopDays } from "@/app/[locale]/_shop/days";
import { howToPayText, price, pricePerLitre, sizeText } from "@/app/[locale]/_shop/reservation-words";

type Day = HomeProduct["dates"][number];
const day = (date: string, litres: number, more: Partial<Day> = {}): Day => ({ date, remainingMl: litres * 1000, acceptsOrders: true, soldOut: false, ...more });
const size = (litres: number, euros: number) => ({ id: `${litres}l`, label: `${litres} l`, volumeMl: litres * 1000, priceCents: euros * 100, isDefault: false });
const berry = (more: Partial<HomeProduct> = {}): HomeProduct => ({ id: "berry", name: "Mustikka", description: "", media: [], reservable: true, packages: [size(5, 25), size(10, 47), size(2, 12)], dates: [day("2027-08-04", 40)], ...more });
const plain = (text: string) => text.replaceAll("\u00a0", " ");

describe("sizes", () => {
  it("puts the 10 l bucket first, also when there is a larger size, and the others from large to small", () => {
    const { main, smaller } = packageSizes(berry({ packages: [size(1, 7), size(20, 90), size(10, 47), size(5, 25)] }));
    expect(main!.id).toBe("10l");
    expect(smaller.map(({ id }) => id)).toEqual(["20l", "5l", "1l"]);
  });

  it("puts the largest size first without a 10 l bucket", () => {
    expect(packageSizes(berry({ packages: [size(1, 7), size(5, 25)] })).main!.id).toBe("5l");
    expect(packageSizes(berry({ packages: [] })).main).toBeUndefined();
  });

  it("marks the best price only when it is the best, and when there is a choice", () => {
    const best = (packages: HomeProduct["packages"]) => packages.filter((item) => isBestPrice(berry({ packages }), item)).map(({ id }) => id);
    expect(best([size(5, 25), size(10, 47)])).toEqual(["10l"]);
    expect(best([size(5, 20), size(10, 47)])).toEqual(["5l"]);
    expect(best([size(5, 25), size(10, 50)])).toEqual([]);
    expect(best([size(10, 47)])).toEqual([]);
  });
});

describe("how many buckets", () => {
  it("is what the day with the most room can take, and never more than the server accepts", () => {
    expect(mostBuckets(berry({ dates: [day("2027-08-04", 40), day("2027-08-05", 128), day("2027-08-06", 500, { acceptsOrders: false }), day("2027-08-07", 500, { soldOut: true })] }))).toBe(12);
    expect(mostBuckets(berry({ dates: [day("2027-08-04", 9)] }))).toBe(0);
    expect(mostBuckets(berry({ dates: [day("2027-08-04", 5000)] }))).toBe(100);
  });
});

describe("the next pickup on the front page", () => {
  it("is the first day with room for a bucket, with the litres of every berry on it", () => {
    const products = [berry({ dates: [day("2027-08-03", 8), day("2027-08-04", 40)] }), berry({ id: "other", dates: [day("2027-08-04", 30), day("2027-08-05", 90)] }), berry({ id: "ask", reservable: false, dates: [day("2027-08-01", 90)] })];
    expect(nextBucketDay(products)).toEqual({ date: "2027-08-04", remainingMl: 70_000 });
    expect(nextBucketDay([berry({ dates: [day("2027-08-03", 8)] })])).toBeUndefined();
  });
});

describe("days", () => {
  const product = berry({ dates: [day("2027-09-02", 30), day("2027-08-30", 8), day("2027-08-31", 0, { soldOut: true }), day("2027-09-01", 50, { acceptsOrders: false })] });

  it("keeps every day on sale in order, and says why one cannot be chosen", () => {
    expect(shopDays(product, 10_000).map(({ date, reason }) => [date, reason])).toEqual([["2027-08-30", "few"], ["2027-08-31", "full"], ["2027-09-01", "closed"], ["2027-09-02", undefined]]);
    // The number of days decides between buttons and a calendar, so more buckets must not change it.
    expect(shopDays(product, 40_000)).toHaveLength(4);
    expect(shopDays(product, 5_000)[0].reason).toBeUndefined();
  });

  it("opens the calendar on the month of the first free day, then of the chosen one", () => {
    const days = shopDays(product, 10_000);
    expect(calendarMonth(days, "")).toMatchObject({ month: "2027-09", severalMonths: true, previous: "2027-08", next: undefined });
    expect(calendarMonth(shopDays(product, 5_000), "")).toMatchObject({ month: "2027-08", previous: undefined, next: "2027-09" });
    expect(calendarMonth(shopDays(product, 5_000), "2027-09-02").month).toBe("2027-09");
    // Nothing is free: the first month.
    expect(calendarMonth(shopDays(product, 90_000), "").month).toBe("2027-08");
  });

  it("stays between the first and the last month with days, over the end of a year too", () => {
    const days = shopDays(berry({ dates: [day("2027-12-30", 40), day("2028-02-01", 40)] }), 10_000);
    expect(calendarMonth(days, "", "2027-12")).toMatchObject({ previous: undefined, next: "2028-01" });
    expect(calendarMonth(days, "", "2028-01")).toMatchObject({ previous: "2027-12", next: "2028-02" });
    expect(calendarMonth(days, "", "2029-05").month).toBe("2028-02");
  });

  it("has whole weeks from Monday, and dates that are not on sale", () => {
    const { cells } = calendarMonth(shopDays(product, 10_000), "", "2027-09");
    expect(cells.length % 7).toBe(0);
    // 1 September 2027 is a Wednesday.
    expect(cells.slice(0, 5).map((cell) => cell && [cell.date.slice(8), cell.reason])).toEqual([null, null, ["01", "closed"], ["02", undefined], ["03", "closed"]]);
  });
});

describe("words", () => {
  it("names the ways to pay that Settings has, without \"Other\"", () => {
    expect(howToPayText(["CASH", "BANK_TRANSFER", "MOBILEPAY", "OTHER"], "fi")).toBe("Maksutapa: käteinen, tilisiirto tai MobilePay.");
    expect(howToPayText(["CASH", "CARD"], "en")).toBe("How to pay: cash or card.");
    expect(howToPayText(["OTHER"], "fi")).toBe("");
    expect(howToPayText([], "en")).toBe("");
  });

  it("shows cents only when there are some", () => {
    expect([4700, 450, 0].map((cents) => plain(price(cents, "fi")))).toEqual(["47 €", "4,50 €", "0 €"]);
    // The thousands of an English price look like cents.
    expect([4700, 450, 100_000, 200_050, 1_000_000].map((cents) => price(cents, "en"))).toEqual(["€47", "€4.50", "€1,000", "€2,000.50", "€10,000"]);
    expect(plain(price(100_000, "fi"))).toBe("1 000 €");
    expect(plain(pricePerLitre(size(10, 47), "fi"))).toBe("4,70 €/l");
  });

  it("says one bucket or several", () => {
    expect(plain(sizeText({ volumeMl: 10_000 }, 1, "fi"))).toBe("10 l ämpäri");
    expect(plain(sizeText({ volumeMl: 10_000 }, 3, "en"))).toBe("3 × 10 l bucket (30 l)");
  });
});
