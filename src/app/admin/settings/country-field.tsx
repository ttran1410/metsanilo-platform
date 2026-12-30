"use client";

import { useId, useRef, useState } from "react";
import type { PhoneCountry } from "@/domain/phone-number";
import { CountryList, Flag } from "../../country-list";
import { countryName } from "../../phone-countries";
import type { FieldControl } from "../ui/admin-controls";

/** The shop's country with its flag (#1229). Spread the props of `AdminField` on it. */
export function CountryField({ value, home, disabled, onChange, ...control }: FieldControl & { value: PhoneCountry; /** Listed first. */ home: PhoneCountry; disabled: boolean; onChange: (country: PhoneCountry) => void }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }
  return (
    <div className="phone-field ui-settings-country">
      <button ref={buttonRef} type="button" {...control} disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={`Country: ${countryName(value, "en")}`}
        // An open list keeps the focus, so that this press closes it only once.
        onMouseDown={(event) => { if (open) event.preventDefault(); }} onClick={() => setOpen(!open)}>
        <Flag country={value} />{countryName(value, "en")}
      </button>
      {open && <CountryList id={listId} label="Country" home={home} locale="en" chosen={value} onChoose={(country) => { close(); if (country !== value) onChange(country); }} onEscape={close} onLeave={() => setOpen(false)} />}
    </div>
  );
}
