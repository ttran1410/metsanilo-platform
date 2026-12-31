"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import { PURCHASE_LIST_CHOICES, type PurchaseListChoice } from "@/domain/berry-purchase-values";
import { AdminRequestError, fetchAdminFile } from "../../shared/admin-response";
import { AdminButton, AdminField, AdminSelect } from "../../ui/admin-controls";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminDialog } from "../../ui/primitives";

const CHOICES: Record<PurchaseListChoice, string> = { paid: "Paid", to_pay: "To pay", cancelled: "Cancelled", all: "All" };

/** The list of one year for the accountant (#1191). */
export function DownloadPurchasesDialog({ years, onClose }: { years: number[]; onClose: () => void }) {
  const [year, setYear] = useState(years[0]);
  const [which, setWhich] = useState<PurchaseListChoice>("paid");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setFailure(null);
    try {
      const { file, name } = await fetchAdminFile("/api/admin/berry-purchases/export", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ year, which }) });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = name ?? "metsanilo-poimijaostot.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      showAdminToast("List downloaded");
      onClose();
    } catch (error) {
      setFailure(error instanceof AdminRequestError && error.status < 500 ? error.message : "Check your connection, then try again.");
      setBusy(false);
    }
  }

  return <AdminDialog title="Download the list" description="Your accountant can open it in Excel." busy={busy} unsaved={false} onClose={onClose} onSubmit={() => void download()} actions={<AdminButton type="submit" kind="main" saving={busy}>Download</AdminButton>}>
    {failure && <AdminNote kind="blocking-error" title="The list was not downloaded." text={failure} />}
    <div className="ui-season-form">
      <div className="ui-season-pair">
        <AdminField label="Year">{(control) => <AdminSelect {...control} value={year} onChange={(event) => { setYear(Number(event.target.value)); setFailure(null); }}>{years.map((value) => <option key={value} value={value}>{value}</option>)}</AdminSelect>}</AdminField>
        <AdminField label="Which">{(control) => <AdminSelect {...control} value={which} onChange={(event) => { setWhich(event.target.value as PurchaseListChoice); setFailure(null); }}>{PURCHASE_LIST_CHOICES.map((value) => <option key={value} value={value}>{CHOICES[value]}</option>)}</AdminSelect>}</AdminField>
      </div>
      <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>One row for each purchase: day, name, berry, litres and price of each level, sum, and how it was paid. It has names in it, so keep it safe.</p></div>
    </div>
  </AdminDialog>;
}
