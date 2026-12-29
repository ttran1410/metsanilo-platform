"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { fetchAdminQuery, isAbortError, type AdminQueryFailure } from "./admin-query-result";

export const ADMIN_PAGE_SIZES = [25, 50, 100] as const;

export type AdminListAddress<View extends string, Filter extends string> = {
  view: View;
  q: string;
  filters: Record<Filter, string>;
  sort: string;
  page: number;
  pageSize: number;
  /** The record in the side preview. */
  open: string;
};

type AddressOptions<View extends string, Filter extends string> = {
  /** The first view is the one without a parameter. */
  views: readonly View[];
  viewKey?: string;
  /** Each filter with the values it accepts: a list, or a pattern for IDs and dates. */
  filters: Record<Filter, readonly string[] | RegExp>;
};

export function parseAdminListAddress<View extends string, Filter extends string>(params: URLSearchParams, { views, viewKey = "view", filters }: AddressOptions<View, Filter>): AdminListAddress<View, Filter> {
  const page = Number(params.get("page"));
  const pageSize = Number(params.get("pageSize"));
  return {
    // Older links write some views in lower case.
    view: views.find((view) => view.toLowerCase() === params.get(viewKey)?.toLowerCase()) ?? views[0],
    q: params.get("q") ?? "",
    filters: Object.fromEntries(Object.entries<readonly string[] | RegExp>(filters).map(([name, accepted]) => {
      const value = params.get(name) ?? "";
      return [name, (accepted instanceof RegExp ? accepted.test(value) : accepted.includes(value)) ? value : ""];
    })) as Record<Filter, string>,
    sort: params.get("sort") ?? "",
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
    pageSize: ADMIN_PAGE_SIZES.find((size) => size === pageSize) ?? ADMIN_PAGE_SIZES[0],
    open: params.get("open") ?? "",
  };
}

/** Defaults stay out of the address, and parameters the list does not own stay in it. */
export function serializeAdminListAddress<View extends string, Filter extends string>(current: URLSearchParams, address: AdminListAddress<View, Filter>, { views, viewKey = "view" }: AddressOptions<View, Filter>) {
  const next = new URLSearchParams(current);
  next.delete("_rsc");
  const values: Record<string, string> = {
    [viewKey]: address.view === views[0] ? "" : address.view,
    q: address.q,
    ...address.filters,
    sort: address.sort,
    page: address.page > 1 ? String(address.page) : "",
    pageSize: address.pageSize === ADMIN_PAGE_SIZES[0] ? "" : String(address.pageSize),
    open: address.open,
  };
  for (const [name, value] of Object.entries(values)) if (value) next.set(name, value); else next.delete(name);
  return next;
}

/** The address is the only copy of what a list shows, so a link, a reload and Back give the same list. */
export function useAdminListAddress<View extends string, Filter extends string>(options: AddressOptions<View, Filter>) {
  const address = parseAdminListAddress(useSearchParams(), options);
  /** Anything but another page or record starts again at page one, without a preview. */
  function change(update: Partial<AdminListAddress<View, Filter>>) {
    const current = new URLSearchParams(window.location.search);
    const restart = Object.keys(update).some((key) => key !== "page" && key !== "open");
    const next = serializeAdminListAddress(current, { ...parseAdminListAddress(current, options), ...(restart ? { page: 1, open: "" } : "page" in update && { open: "" }), ...update }, options);
    const url = `${window.location.pathname}${next.size ? `?${next}` : ""}`;
    // Pass null: Next skips syncing useSearchParams when the state already carries its internal marker.
    // Opening the preview is a step of its own, so Back on a phone returns to the list. Another record in the open preview is not.
    if (update.open && !current.get("open")) window.history.pushState(null, "", url); else window.history.replaceState(null, "", url);
  }
  return [address, change] as const;
}

/** Loads the list at `path`, or nothing while it is null. New rows replace old ones only when they arrive for the same path; `reload` keeps them in view. */
export function useAdminListData<Data>(path: string | null, scope: string, name: string) {
  const [loaded, setLoaded] = useState<{ path: string; data?: Data; failure?: AdminQueryFailure } | null>(null);
  // What the last answer said, such as the counts on the tabs, while the next one is on its way.
  const [latest, setLatest] = useState<Data | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (path === null) return;
    const request = new AbortController();
    const fallbackMessage = `${name} did not load`;
    void fetchAdminQuery<Data>({ path, scope, fallbackMessage, signal: request.signal, readData: (data) => (data ?? null) as Data | null })
      .catch((error): AdminQueryFailure | null => isAbortError(error) ? null : { ok: false, status: 0, message: fallbackMessage })
      .then((result) => {
        if (!result || request.signal.aborted) return;
        if (result.ok) { setLoaded({ path, data: result.data }); setLatest(result.data); }
        else setLoaded({ path, failure: result });
      });
    return () => request.abort();
  }, [name, path, scope, version]);
  const reload = useCallback(() => setVersion((current) => current + 1), []);
  const retry = useCallback(() => { setLoaded(null); reload(); }, [reload]);
  const current = loaded?.path === path ? loaded : null;
  return { data: current?.data ?? null, failure: current?.failure ?? null, latest, reload, retry };
}

/**
 * The open record, or the way it last was while its own answer is on its way after it left the view. The preview then
 * stays, with the focus in it (#1015). Pass the same object until the record changes, so memoize one that is put together.
 */
export function useOpenRecord<Item>(loaded: Item | null | undefined, openId: string, failed: boolean, idOf: (item: Item) => string = (item) => (item as { id: string }).id): Item | null {
  const [last, setLast] = useState(loaded);
  if (loaded && loaded !== last) setLast(loaded);
  return loaded ?? (!failed && last && idOf(last) === openId ? last : null);
}
