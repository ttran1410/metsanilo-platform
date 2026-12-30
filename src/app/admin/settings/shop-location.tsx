"use client";

import { useEffect, useMemo, useState } from "react";
import { Info } from "lucide-react";
import { CALLING_CODES, type PhoneCountry } from "@/domain/phone-number";
import { dateKeyInTimezone, formatStorefrontDate, localTimeInTimezone } from "@/lib/format";
import { COUNTRIES, countryName, NEARBY } from "../../phone-countries";
import { clock } from "../orders/list/order-presentation";
import { AdminField, AdminSelect } from "../ui/admin-controls";
import { fieldId } from "./settings-model";
import { Block, change, TextField, type SettingsForm } from "./settings-sections";

export type TimeZones = Partial<Record<PhoneCountry, string[]>>;

const zoneCity = (zone: string) => zone.split("/").at(-1)!.replaceAll("_", " ");
/** Such as UTC+2, or null for a zone that this browser is too old to know: no date could be shown in it. */
function zoneOffset(zone: string) {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts().find(({ type }) => type === "timeZoneName")!.value.replace("GMT", "UTC");
  } catch { return null; }
}

function TimeThere({ zone }: { zone: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(interval);
  }, []);
  return <>The time there now: <span className="ui-settings-now">{formatStorefrontDate(dateKeyInTimezone(zone, now), "en", { weekday: "short", day: "numeric", month: "short" }).replace(",", "")}, {clock(localTimeInTimezone(zone, now))}</span></>;
}

/** Where the shop is (#1157): what its phone numbers, addresses, dates and times start from. */
export function ShopLocation({ form, timeZones }: { form: SettingsForm; timeZones: TimeZones }) {
  const row = form.state.draft.shop![0];
  const saved = form.state.saved.shop![0];
  const at = { form, part: "shop" as const, row };
  const disabled = !form.canEdit("shop");
  const others = useMemo(() => COUNTRIES.filter((country) => !NEARBY.includes(country)).sort((one, other) => countryName(one, "en").localeCompare(countryName(other, "en"), "en")), []);
  const zonesOf = (country: PhoneCountry) => (timeZones[country] ?? []).filter(zoneOffset);
  const option = (country: PhoneCountry) => <option key={country} value={country}>{countryName(country, "en")}</option>;

  function move(country: PhoneCountry) {
    const zones = zonesOf(country);
    // A city of another country would be wrong on every order.
    change(at, { country, usualCity: country === saved.country ? saved.usualCity : "", timezone: country === saved.country || zones.includes(saved.timezone) ? saved.timezone : zones[0] ?? saved.timezone });
  }

  // Also one that is not the country's, or the field would show another one than is saved.
  const zones = zonesOf(row.country);
  if (!zones.includes(row.timezone)) zones.unshift(row.timezone);
  const newZone = row.timezone !== saved.timezone;
  const newCountry = row.country !== saved.country;
  return <Block title="Location" help="For phone numbers, addresses, dates and times.">
    <AdminField label="Country" hint={`Phone numbers start with +${CALLING_CODES[row.country]}.`} error={form.errors[fieldId("shop", "shop", "country")]}>{(control) => <AdminSelect {...control} value={row.country} disabled={disabled} onChange={(event) => move(event.target.value as PhoneCountry)}>
      <optgroup label="Nearby">{NEARBY.map(option)}</optgroup><optgroup label="All countries">{others.map(option)}</optgroup>
    </AdminSelect>}</AdminField>
    <TextField {...at} field="usualCity" label="Usual city" help="Leave it empty if there is no usual city." hint="Filled in on new deliveries, for staff and customers." maxLength={100} />
    <AdminField label="Time zone" hint={<TimeThere zone={row.timezone} />} error={form.errors[fieldId("shop", "shop", "timezone")]}>{(control) => <AdminSelect {...control} value={row.timezone} disabled={disabled} onChange={(event) => change(at, { timezone: event.target.value })}>
      {zones.map((zone) => <option key={zone} value={zone}>{zoneCity(zone)} ({zoneOffset(zone)})</option>)}
    </AdminSelect>}</AdminField>
    {(newZone || newCountry) && <div className="ui-settings-wide ui-note ui-note-needs" role="status"><Info aria-hidden="true" /><p>
      {newZone && <><strong>What counts as today, the last time for orders and all times follow {zoneCity(row.timezone)}.</strong> The days of orders you already have do not change.</>}
      {newZone && newCountry && <>{" "}<br /></>}
      {newCountry && `Saved phone numbers do not change. ${saved.country === "FI" ? "Postcodes no longer need five digits. " : row.country === "FI" ? "Postcodes need five digits. " : ""}Prices stay in euros, and the business ID stays Finnish.`}
    </p></div>}
  </Block>;
}
