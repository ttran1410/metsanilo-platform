import { describe, expect, it } from "vitest";
import { markAllFilters, NOTIFICATIONS_ADDRESS, notificationsRequestPath } from "@/app/admin/notifications/url-state";
import { parseAdminListAddress } from "@/app/admin/shared/use-admin-list";
import { parseNotificationFilters } from "@/domain/notification-filters";

const at = (search: string) => parseAdminListAddress(new URLSearchParams(search), NOTIFICATIONS_ADDRESS);

describe("the address of Notifications (#961)", () => {
  it("starts with the unread ones and still reads the older links", () => {
    expect(at("")).toMatchObject({ view: "unread", q: "", page: 1, pageSize: 25, filters: { category: "" } });
    expect(at("state=ALL&category=NEW_ORDER&q=aino&page=3")).toMatchObject({ view: "all", q: "aino", page: 3, filters: { category: "NEW_ORDER" } });
    expect(at("state=ARCHIVED&category=no%20such%3Cthing&page=0")).toMatchObject({ view: "unread", page: 1, filters: { category: "" } });
  });

  it("asks the server for exactly what it says", () => {
    expect(notificationsRequestPath(at(""))).toBe("/api/admin/notifications?state=UNREAD&page=1&pageSize=25");
    expect(notificationsRequestPath(at("state=all&q=%20040%20123%20&category=NEW_ORDER&page=2&pageSize=50"))).toBe("/api/admin/notifications?state=ALL&q=040+123&category=NEW_ORDER&page=2&pageSize=50");
  });

  it("marks only what the search and the type leave, in words the server accepts", () => {
    expect(markAllFilters(at("state=all"))).toEqual({ state: "UNREAD" });
    const filters = markAllFilters(at("state=all&q=%20aino%20&category=NEW_ORDER"));
    expect(filters).toEqual({ state: "UNREAD", query: "aino", category: "NEW_ORDER" });
    expect(parseNotificationFilters(filters)).toEqual({ ...filters, severity: undefined });
  });
});
