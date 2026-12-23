export type OrdersView = "TRIAGE" | "IDENTITY_REVIEW" | "ALL" | "TODAY" | "NEEDS_CONFIRMATION" | "PICKUP_TODAY" | "DELIVERY_TODAY" | "UNPAID" | "ARCHIVED";
export type WorkspaceMode = "TABLE" | "KANBAN" | "TERMINAL";
export type DatePreset = "TODAY" | "TOMORROW" | "YESTERDAY" | "THIS_WEEK" | "LAST_WEEK" | "LAST_7_DAYS" | "ALL" | "CUSTOM";
export type ArchiveScope = "ACTIVE_ONLY" | "ARCHIVED_ONLY" | "ALL";
export type EntryTypeFilter = "ALL" | "LIVE_ONLY" | "HISTORICAL_ONLY";

export type OrdersUrlState = {
  view: OrdersView;
  mode: WorkspaceMode;
  query: string;
  from: string;
  to: string;
  preset: DatePreset;
  method: string;
  status: string;
  source: string;
  entry: EntryTypeFilter;
  productId: string;
  /** The season orders count towards, or `UNASSIGNED_SEASON`; empty for all. */
  sharedSeasonId: string;
  /** Only set when the URL names a scope; otherwise the view decides (archived view or active orders). */
  archive?: ArchiveScope;
};

const views = new Set<OrdersView>(["TRIAGE", "IDENTITY_REVIEW", "ALL", "TODAY", "NEEDS_CONFIRMATION", "PICKUP_TODAY", "DELIVERY_TODAY", "UNPAID", "ARCHIVED"]);
const presets = new Set<DatePreset>(["TODAY", "TOMORROW", "YESTERDAY", "THIS_WEEK", "LAST_WEEK", "LAST_7_DAYS", "ALL", "CUSTOM"]);
const entries = new Set<EntryTypeFilter>(["ALL", "LIVE_ONLY", "HISTORICAL_ONLY"]);
const archiveScopes = new Set<ArchiveScope>(["ACTIVE_ONLY", "ARCHIVED_ONLY", "ALL"]);

export function parseOrdersUrlState(params: URLSearchParams, defaults: Pick<OrdersUrlState, "view" | "status" | "from" | "to" | "preset">): OrdersUrlState {
  const requestedView = params.get("view") as OrdersView | null;
  const requestedMode = params.get("mode") as WorkspaceMode | null;
  const requestedPreset = params.get("preset") as DatePreset | null;
  const requestedEntry = params.get("entry") as EntryTypeFilter | null;
  const requestedArchive = params.get("archive") as ArchiveScope | null;
  return {
    view: requestedView && views.has(requestedView) ? requestedView : defaults.view,
    mode: requestedMode === "KANBAN" || requestedMode === "TERMINAL" ? requestedMode : "TABLE",
    query: params.get("q") ?? "",
    from: params.get("from") ?? defaults.from,
    to: params.get("to") ?? defaults.to,
    preset: requestedPreset && presets.has(requestedPreset) ? requestedPreset : defaults.preset,
    method: params.get("method") ?? "ALL",
    status: params.get("status") ?? defaults.status,
    source: params.get("source") ?? "ALL",
    entry: requestedEntry && entries.has(requestedEntry) ? requestedEntry : "ALL",
    productId: params.get("productId") ?? "",
    sharedSeasonId: params.get("sharedSeasonId") ?? "",
    ...(requestedArchive && archiveScopes.has(requestedArchive) ? { archive: requestedArchive } : {}),
  };
}

export function serializeOrdersUrlState(current: URLSearchParams, state: OrdersUrlState) {
  const next = new URLSearchParams(current.toString());
  next.delete("_rsc");
  next.set("view", state.view);
  next.set("mode", state.mode);
  if (state.query) next.set("q", state.query); else next.delete("q");
  if (state.from) next.set("from", state.from); else next.delete("from");
  if (state.to) next.set("to", state.to); else next.delete("to");
  if (state.preset !== "ALL") next.set("preset", state.preset); else next.delete("preset");
  if (state.method !== "ALL") next.set("method", state.method); else next.delete("method");
  if (state.status !== "ALL") next.set("status", state.status); else next.delete("status");
  if (state.source !== "ALL") next.set("source", state.source); else next.delete("source");
  if (state.entry !== "ALL") next.set("entry", state.entry); else next.delete("entry");
  if (state.productId) next.set("productId", state.productId); else next.delete("productId");
  if (state.sharedSeasonId) next.set("sharedSeasonId", state.sharedSeasonId); else next.delete("sharedSeasonId");
  if (state.archive && state.archive !== "ACTIVE_ONLY") next.set("archive", state.archive); else next.delete("archive");
  return next;
}
