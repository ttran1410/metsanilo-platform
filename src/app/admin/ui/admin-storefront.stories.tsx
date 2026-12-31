import type { Meta, StoryObj } from "@storybook/react";
import { StorefrontTheme } from "../theme/storefront-theme";
import type { ThemeState, ThemeVersion } from "../theme/theme-requests";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";

const first: ThemeVersion = { id: "v0", version: 0, lookKey: "classic", themeKey: "forest-harvest", status: "SUPERSEDED", updatedAt: "2026-06-02T07:12:00.000Z", publishedAt: null, publishedByName: null };
const versions: ThemeVersion[] = [
  { id: "v3", version: 3, lookKey: "classic", themeKey: "forest-harvest", status: "PUBLISHED", updatedAt: "2026-12-01T10:00:00.000Z", publishedAt: "2026-12-01T10:00:00.000Z", publishedByName: "Maija Mäkinen" },
  { id: "v2", version: 2, lookKey: "classic", themeKey: "arctic-mist", status: "SUPERSEDED", updatedAt: "2026-12-01T10:00:00.000Z", publishedAt: "2026-10-15T08:30:00.000Z", publishedByName: "Shop Admin" },
  { id: "v1", version: 1, lookKey: "classic", themeKey: "berry-season", status: "SUPERSEDED", updatedAt: "2026-10-15T08:30:00.000Z", publishedAt: "2026-06-02T07:12:00.000Z", publishedByName: "Maija Mäkinen" },
  first,
];
const start: ThemeState = { publishedLook: "classic", publishedTheme: "forest-harvest", draft: null, versions, beforeRedesign: versions[0] };

/** Plays the server, because Storybook has none. */
function server({ from = start, conflict = false, fails = false, waits = false } = {}) {
  return () => {
    let state = from;
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const { pathname } = new URL(String(input), window.location.origin);
      if (!pathname.startsWith("/api/admin/storefront-theme")) return original(input, init);
      if (waits) return new Promise(() => {});
      if (fails) return Response.json({ code: "INTERNAL_ERROR", message: "Failed" }, { status: 500 });
      const now = new Date().toISOString();
      const publish = (themeKey: ThemeState["publishedTheme"]) => {
        state = { ...state, publishedTheme: themeKey, draft: null, versions: [{ id: now, version: state.versions.length, lookKey: "classic", themeKey, status: "PUBLISHED", updatedAt: now, publishedAt: now, publishedByName: "Shop Admin" }, ...state.versions.map((version) => version.status === "PUBLISHED" ? { ...version, status: "SUPERSEDED" as const, updatedAt: now } : version)] };
      };
      if (pathname.endsWith("/publish")) {
        if (conflict) { state = { ...state, draft: { id: "draft", lookKey: "classic", themeKey: "berry-season" } }; return Response.json({ code: "STALE_VERSION", message: "Changed" }, { status: 409 }); }
        publish(state.draft!.themeKey);
      } else if (pathname.endsWith("/rollback")) publish(state.versions.find(({ id }) => pathname.includes(`/${id}/`))!.themeKey);
      else if (init?.method === "PUT") state = { ...state, draft: { id: "draft", ...JSON.parse(String(init.body)) } };
      else if (init?.method === "DELETE") state = { ...state, draft: null };
      return Response.json({ data: state });
    };
    return () => { window.fetch = original; };
  };
}

const meta = {
  title: "Admin / Storefront", component: StorefrontTheme,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/theme" } } },
  args: { view: "theme", access: { photos: true, theme: true } },
  beforeEach: server(),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-shell-header" style={{ margin: 0 }}><div className="ui-header-row"><h1 className="ui-header-title">Storefront</h1><div id="ui-header-actions" className="ui-header-actions" /></div></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof StorefrontTheme>;
export default meta;
type Story = StoryObj<typeof meta>;
/** Choose a theme, publish it and undo it. */
export const Theme: Story = {};
export const NotPublished: Story = { beforeEach: server({ from: { ...start, draft: { id: "draft", lookKey: "classic", themeKey: "nordic-ink" } } }) };
export const MidnightSpruce: Story = { beforeEach: server({ from: { ...start, draft: { id: "draft", lookKey: "classic", themeKey: "midnight-spruce" } } }) };
/** Publish: a colleague chose another theme meanwhile. */
export const Conflict: Story = { beforeEach: server({ from: { ...start, draft: { id: "draft", lookKey: "classic", themeKey: "nordic-ink" } }, conflict: true }) };
export const History: Story = { args: { view: "history" } };
export const HistoryBeforeTheFirstPublish: Story = { args: { view: "history" }, beforeEach: server({ from: { ...start, versions: [] } }) };
export const WithoutPhotos: Story = { args: { access: { photos: false, theme: true } } };
export const Loading: Story = { beforeEach: server({ waits: true }) };
export const DidNotLoad: Story = { beforeEach: server({ fails: true }) };
