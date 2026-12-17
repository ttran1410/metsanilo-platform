import { describe, expect, it } from "vitest";
import { parseNotificationsUrlState, serializeNotificationsUrlState } from "@/app/admin/notifications/url-state";

describe("Notifications URL state", () => {
  it("parses state, category, severity, query and page", () => {
    expect(parseNotificationsUrlState(new URLSearchParams("state=READ&category=ORDER&severity=HIGH&q=refund&page=3"))).toEqual({
      state: "READ", category: "ORDER", severity: "HIGH", query: "refund", page: 3,
    });
  });

  it("falls back to the server default UNREAD and page one for invalid values", () => {
    expect(parseNotificationsUrlState(new URLSearchParams("state=ARCHIVED&severity=LOW&page=0"))).toEqual({
      state: "UNREAD", category: undefined, severity: undefined, query: undefined, page: 1,
    });
  });

  it("normalizes filter text and enum casing without truncating over-limit values", () => {
    const query = "q".repeat(121);
    const category = "C".repeat(81);
    expect(parseNotificationsUrlState(new URLSearchParams({
      state: "read",
      category: " ALL ",
      severity: "high",
      q: `  ${query}  `,
    }))).toEqual({
      state: "READ", category: undefined, severity: "HIGH", query, page: 1,
    });
    expect(parseNotificationsUrlState(new URLSearchParams(`category=${category}`))).toMatchObject({
      category,
    });
  });

  it("serializes canonical defaults and filters", () => {
    expect(serializeNotificationsUrlState({ state: "UNREAD", category: "ALL", severity: undefined, query: "", page: 1 }).toString()).toBe("state=UNREAD");
    expect(serializeNotificationsUrlState({ state: "READ", category: "ORDER", severity: "INFO", query: "refund", page: 2 }).toString()).toBe("state=READ&category=ORDER&severity=INFO&q=refund&page=2");
  });
});
