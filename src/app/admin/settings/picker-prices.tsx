"use client";

import { Info } from "lucide-react";
import { AdminButtonLink } from "../ui/admin-controls";
import { colorStyle } from "../products/product-presentation";
import { Block, TextField, type SettingsForm } from "./settings-sections";

/** What the shop usually pays a picker for one litre of each berry, and what the two levels mean (#1188). */
export function PickerPrices({ form, canReadProducts }: { form: SettingsForm; canReadProducts: boolean }) {
  const prices = form.state.draft.prices!;
  const levels = { form, part: "pickerLevels" as const, row: form.state.draft.pickerLevels![0] };
  return <>
    {prices.length === 0 && <Block title="Berries" help="Usual price for one litre.">
      <div className="ui-settings-wide ui-note ui-note-new"><Info aria-hidden="true" /><p>No berries in use. Add a berry or bring one back in Products, and its prices show here.</p></div>
      {canReadProducts && <div className="ui-settings-wide"><AdminButtonLink href="/admin/products" size="small">Open Products</AdminButtonLink></div>}
    </Block>}
    {prices.map((row) => {
      const at = { form, part: "prices" as const, row };
      return <Block key={row.productId} title={row.nameEn} mark={<span className="ui-settings-berry" style={colorStyle(row.color)} aria-hidden="true" />} help="Usual price for one litre.">
        <TextField {...at} field="clean" label="Clean €" inputMode="decimal" />
        <TextField {...at} field="needsCleaning" label="Needs cleaning €" optional inputMode="decimal" hint={row.needsCleaning.trim() === "" ? "Empty: you buy only clean ones." : undefined} />
      </Block>;
    })}
    <Block title="What is clean" help="Pickers read this next to the price." wide><TextField {...levels} field="cleanFi" label="Finnish" lang="fi" /><TextField {...levels} field="cleanEn" label="English" lang="en" /></Block>
    <Block title="What needs cleaning" help="Good berries, but more work for you." wide><TextField {...levels} field="needsCleaningFi" label="Finnish" lang="fi" /><TextField {...levels} field="needsCleaningEn" label="English" lang="en" /></Block>
    <Block title="Not bought"><p className="ui-settings-wide">Spoiled, crushed or wet berries. Do not record them.</p></Block>
  </>;
}
