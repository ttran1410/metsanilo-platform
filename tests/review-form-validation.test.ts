import { describe, expect, it } from "vitest";
import { emptyReview, reviewPayload, validateReview } from "@/app/[locale]/_shop/review-form-validation";

const complete = { rating: 4, text: "Hyviä ja puhtaita marjoja.", name: "Aino E.", withoutName: false, contact: "" };
const wrong = (change: Partial<typeof complete>) => validateReview({ ...complete, ...change }, "fi", "FI");

it("asks for every missing part at once, in the order of the form", () => {
  expect(Object.entries(validateReview(emptyReview, "fi", "FI"))).toEqual([["rating", "Valitse yksi vaihtoehto."], ["text", "Kirjoita vähintään 10 merkkiä."], ["name", "Kirjoita nimi tai valitse ”Julkaise ilman nimeä”."]]);
  expect(Object.keys(validateReview(emptyReview, "en", "FI"))).toEqual(["rating", "text", "name"]);
});

it("takes a complete review, also without a name", () => {
  expect(wrong({})).toEqual({});
  expect(wrong({ name: "", withoutName: true })).toEqual({});
  expect(wrong({ text: "Hyvä         " })).toEqual({ text: "Kirjoita vähintään 10 merkkiä." });
});

describe("the last field", () => {
  it.each([
    "", "   ", "040 555 0116", "+358 40 555 0116", "+372 5123 4567", "aino.esimerkki@example.fi", "H-1A2B3C4D", "#h-1a2b3c4d", "R-00FF12", "aino.esimerkki", "@aino.esimerkki",
    "https://www.facebook.com/aino.esimerkki", "facebook.com/profile.php?id=100012345678901", "m.facebook.com/aino.esimerkki?ref=x", "https://facebook.com/shareholder.aino",
  ])("takes %j", (contact) => expect(wrong({ contact })).toEqual({}));

  it.each([
    ["040 555", "Numero on liian lyhyt."], ["aino@example", "Tarkista sähköpostiosoite."], ["aino esimerkki@example.fi", "Tarkista sähköpostiosoite."],
    ["https://www.facebook.com/", "Tästä osoitteesta ei löydy Facebook-tunnusta."], ["facebook.com/groups/marjat", "Tästä osoitteesta ei löydy Facebook-tunnusta."], ["https://facebook.com/share/1abcDEF", "Tästä osoitteesta ei löydy Facebook-tunnusta."], ["facebook.com/profile.php", "Tästä osoitteesta ei löydy Facebook-tunnusta."],
    ["Päivi Mäki", "Pelkkä nimi ei riitä."], ["Aino", "Pelkkä nimi ei riitä."],
  ])("says what is wrong with %j, and that it can be empty", (contact, text) => {
    const { contact: error, ...others } = wrong({ contact });
    expect(others).toEqual({});
    expect(error).toContain(text);
    expect(error).toMatch(/ Voit myös jättää kentän tyhjäksi\.$/);
  });

  it("reads a number without a country code as one of the shop's country", () => {
    expect(validateReview({ ...complete, contact: "5123 4567" }, "en", "EE")).toEqual({});
    expect(reviewPayload({ ...complete, contact: "5123 4567" }, "en", "EE").contact).toBe("+37251234567");
  });
});

describe("what is sent", () => {
  it("has the permission to publish, and no question about the customer register", () => {
    expect(reviewPayload({ ...complete, contact: " 040 555 0116 " }, "fi", "FI")).toEqual({ rating: 4, reviewText: "Hyviä ja puhtaita marjoja.", locale: "fi", displayName: "Aino E.", contact: "+358405550116", publicationAcknowledgement: true });
  });

  it("writes a reservation number as the shop saved it, so it is found", () => {
    for (const contact of ["r-1a2b3c4d5e", "#R-1A2B3C4D5E"]) expect(reviewPayload({ ...complete, contact }, "fi", "FI").contact).toBe("R-1A2B3C4D5E");
    expect(reviewPayload({ ...complete, contact: "aino@example.fi" }, "fi", "FI").contact).toBe("aino@example.fi");
  });

  it("leaves out a typed name when it is published without one", () => {
    const sent = reviewPayload({ ...complete, withoutName: true }, "fi", "FI");
    expect(sent).toMatchObject({ isAnonymous: true });
    expect(JSON.stringify(sent)).not.toContain("Aino");
  });
});
