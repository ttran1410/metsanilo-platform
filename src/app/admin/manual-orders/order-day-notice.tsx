"use client";

import { useEffect, useState } from "react";
import type { checkOrderDay } from "@/domain/order-day-check";
import { AdminNotice } from "../presentation";
import { bilingualName, litres, SEASON_STATUS_LABELS } from "../seasons/season-model";
import { fetchAdminQuery } from "../shared/admin-query-result";
import { isCompleteDay } from "../shared/day-input";

type DayCheck = Awaited<ReturnType<typeof checkOrderDay>>;

/**
 * The season, state and litres of the chosen day, and why saving would refuse the order (#825). It never stops staff
 * from saving: the server decides again, also when this could not load.
 */
export function OrderDayNotice({ productId, packageId, quantity, date, override, canOverride }: { productId: string; packageId: string; quantity: number; date: string; override: boolean; canOverride: boolean }) {
  const query = productId && packageId && isCompleteDay(date) ? new URLSearchParams({ productId, packageId, quantity: String(quantity), fulfillmentDate: date }).toString() : "";
  const [answer, setAnswer] = useState<{ query: string; check: DayCheck | null } | null>(null);

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const answered = (check: DayCheck | null) => { if (!controller.signal.aborted) setAnswer({ query, check }); };
    // A quantity is often typed in steps, so wait for a short pause.
    const timer = window.setTimeout(() => {
      void fetchAdminQuery<DayCheck>({ path: `/api/admin/orders/external/check?${query}`, scope: "order-day-check", fallbackMessage: "Could not check this day", signal: controller.signal, readData: (data) => data ? data as DayCheck : null })
        .then((result) => answered(result.ok ? result.data : null), () => answered(null));
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);

  // An answer for an earlier choice is never shown for this one.
  const current = answer?.query === query ? answer : null;
  return <div role="status" className="md:col-span-2">{query && (!current ? <p className="muted">Checking this day…</p>
    : !current.check ? <AdminNotice>This day could not be checked. You can still save the order; it is checked again then.</AdminNotice>
      : <DaySummary check={current.check} override={override} canOverride={canOverride} />)}</div>;
}

function DaySummary({ check, override, canOverride }: { check: DayCheck; override: boolean; canOverride: boolean }) {
  const { season, status, remainingMl, refusal, overrideRefusal } = check;
  const refused = override ? overrideRefusal : refusal;
  return <AdminNotice tone={refused || refusal ? "warning" : "neutral"}>
    <p className="m-0"><strong>{season ? bilingualName(season) : "No season"}</strong>{status && status !== "NO_SEASON" && ` · ${SEASON_STATUS_LABELS[status]}`} · {remainingMl === null ? "No capacity planned" : `${litres(remainingMl)} left`}</p>
    {refused && <p className="m-0 mt-1">This order would be refused: {refused.message}</p>}
    {!refused && refusal && <p className="m-0 mt-1">This order is an exception: {refusal.message}</p>}
    {!override && refusal && !overrideRefusal && canOverride && <p className="m-0 mt-1">You can still take it with <strong>Override closed day</strong>.</p>}
  </AdminNotice>;
}
