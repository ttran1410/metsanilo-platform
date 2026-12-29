"use client";

import { useEffect, useState } from "react";
import { Info } from "lucide-react";
import { LEVEL_PERIOD_MONTHS, type CustomerLevelRule } from "@/domain/customer-levels";
import { customerLevelsSchema } from "@/app/api/admin/shop-settings/schema";
import { permissionLabel } from "@/lib/permissions";
import { adminRequest } from "../shared/admin-response";
import { AdminButton, AdminSelect } from "../ui/admin-controls";
import { fieldId } from "./settings-model";
import { Block, change, type SettingsForm } from "./settings-sections";

type Amount = Exclude<keyof CustomerLevelRule, "periodMonths">;

/** Who counts as VIP or regular, with the result before saving (#951). */
export function CustomerLevels({ form, canReadCustomers }: { form: SettingsForm; canReadCustomers: boolean }) {
  const row = form.state.draft.shop![0];
  const rule = row.customerLevels;
  const canEdit = form.canEdit("shop");
  const set = (values: Partial<CustomerLevelRule>) => change({ form, part: "shop", row }, { customerLevels: { ...rule, ...values } });
  // The four numbers are one setting, so its message goes to the number that is wrong.
  const checked = customerLevelsSchema.safeParse(rule);
  const problem = form.errors[fieldId("shop", "shop", "customerLevels")] && !checked.success ? checked.error.issues[0] : undefined;
  const amount = (field: Amount, label: string, unit: number, words: string) => {
    const wrong = problem?.path[0] === field;
    const id = `customer-levels-${field}`;
    return <span className="ui-settings-amount">
      <input className="ui-control" type="number" inputMode="numeric" min={1} aria-label={label} aria-invalid={wrong || undefined} aria-describedby={wrong ? `${id}-error` : undefined} disabled={!canEdit} value={Number.isNaN(rule[field]) ? "" : rule[field] / unit} onChange={(event) => set({ [field]: Math.round(event.target.valueAsNumber * unit) })} />
      <span>{words}</span>
      {wrong && <span id={`${id}-error`} className="ui-field-error" role="alert">{problem.message}</span>}
    </span>;
  };
  return <>
    <Block title="Period" help="Only orders from this time count.">
      <div className="ui-settings-wide">
        <AdminSelect aria-label="Period" disabled={!canEdit} value={rule.periodMonths ?? "all"} onChange={(event) => set({ periodMonths: event.target.value === "all" ? null : Number(event.target.value) })}>
          {LEVEL_PERIOD_MONTHS.map((months) => <option key={months} value={months}>Last {months} months</option>)}<option value="all">All time</option>
        </AdminSelect>
        <p className="ui-field-hint">24 months covers two berry seasons.</p>
      </div>
    </Block>
    <Block title="VIP" help="One of the two is enough."><div className="ui-settings-line ui-settings-wide">{amount("vipMinOrders", "VIP: orders", 1, "orders or more")}<span>or</span>{amount("vipMinVolumeMl", "VIP: litres", 1000, "litres or more")}</div></Block>
    <Block title="Regular" help="Comes back, but is not a VIP yet."><div className="ui-settings-line ui-settings-wide">{amount("regularMinOrders", "Regular: orders", 1, "orders or more")}</div></Block>
    <Block title="What counts" help="The same for both levels."><p className="ui-settings-wide">Orders that were picked up or delivered. Cancelled, declined and missed orders do not count.</p></Block>
    <Block title="Result" help="With the numbers above.">
      <div className="ui-settings-wide">
        {!canEdit || !canReadCustomers
          ? <p>To see how many customers each level has, you need the {canEdit ? "permission" : "permissions"} {[...(canEdit ? [] : [permissionLabel("settings.operational")]), ...(canReadCustomers ? [] : [permissionLabel("customers.read")])].map((name) => `“${name}”`).join(" and ")}.</p>
          : checked.success ? <Result rule={checked.data} /> : <p role="status">Correct the numbers above to see the result.</p>}
        <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>Levels are only for staff. Customers do not see them, and prices do not change.</p></div>
      </div>
    </Block>
  </>;
}

type Counts = { vip: number; regular: number; others: number };

function Result({ rule }: { rule: CustomerLevelRule }) {
  const query = new URLSearchParams({ periodMonths: String(rule.periodMonths ?? "all"), vipMinOrders: String(rule.vipMinOrders), vipMinVolumeMl: String(rule.vipMinVolumeMl), regularMinOrders: String(rule.regularMinOrders) }).toString();
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ query: string; counts: Counts | null } | null>(null);
  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      void adminRequest<Counts>(`/api/admin/customers/level-counts?${query}`, { cache: "no-store", signal: request.signal }).catch(() => null).then((counts) => { if (!request.signal.aborted) setAnswer({ query, counts }); });
    }, 300);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [attempt, query]);
  // An old result must not look like the result of the new numbers.
  const counts = answer?.query === query ? answer.counts : undefined;
  if (counts === null) return <p role="alert">The numbers did not load. <AdminButton size="small" onClick={() => { setAnswer(null); setAttempt(attempt + 1); }}>Try again</AdminButton></p>;
  return <p className="ui-settings-result" role="status" aria-busy={!counts || undefined}>{([["vip", "VIP"], ["regular", "regular"], ["others", "others"]] as const).map(([key, label]) => <span key={key}><strong>{counts ? counts[key] : "…"}</strong> {label}</span>)}</p>;
}
