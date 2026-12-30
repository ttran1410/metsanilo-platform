"use client";

import { useId, useRef, useState, type InputHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { CALLING_CODES, phoneCountry, readPhone, spacedPhone, type PhoneCountry } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import { CountryList, Flag } from "./country-list";
import { countryName } from "./phone-countries";
import "./phone-field.css";

/** The phone field of the admin and the shop (#1157): the country with its flag, then the number. Each sets its own sizes and colours. */

const LABEL: Record<Locale, string> = { fi: "Maatunnus", en: "Country code" };

type Typed = { country: PhoneCountry; text: string };

/** What the form keeps: as it was typed for the home country, and with the code in front for another one. A name or a code that was typed stays as it is. */
const valueOf = ({ country, text }: Typed, home: PhoneCountry) => country !== home && /^[^\d+\p{L}]*(?!00)\d/u.test(text) ? `+${CALLING_CODES[country]} ${text}` : text.trim() && text;
/** The country code moves to the button and the rest gets its spaces. A zero that was typed stays, so people recognise their number. */
function tidy({ country, text }: Typed, home: PhoneCountry): Typed {
  // With its code: +39 393 123 4567 without it would be read as +39 3 123 4567.
  const reading = readPhone(valueOf({ country, text }, home), country);
  if (!reading.saved) return { country, text };
  const zero = /^[\s(]*0(?!0)/.test(text) && !reading.national.startsWith("0");
  return { country: reading.country, text: `${zero ? "0" : ""}${spacedPhone(reading.national, reading.country)}` };
}
const typedOf = (value: string, home: PhoneCountry) => ({ value, given: value, ...tidy({ country: phoneCountry(value, home) ?? home, text: value }, home) });

/** For a country that was chosen from the list: it replaces a code that is still in the text. */
function withoutCode(text: string) {
  const country = phoneCountry(text);
  return country ? text.replace(new RegExp(`^\\D*(?:00)?${[...CALLING_CODES[country]].join("\\D*")}[\\s)-]*`), "") : text;
}

type PhoneFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: string;
  onChange: (value: string) => void;
  /** The country of a number without a code. */
  home: PhoneCountry;
  locale?: Locale;
};

/** `value` is what `readPhone` reads. It changes only when the number becomes another one, so a saved number stays as it was, also when somebody types it again. */
export function PhoneField({ value, onChange, home, locale = "en", className = "", onBlur, ...input }: PhoneFieldProps) {
  const [kept, setKept] = useState(() => typedOf(value, home));
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  // The form changed it, such as by filling in a saved customer.
  const typed = kept.value === value ? kept : typedOf(value, home);
  if (typed !== kept) setKept(typed);

  function change(next: Typed) {
    const { given } = typed;
    const written = valueOf(next, home);
    const { saved } = readPhone(written, home);
    const nextValue = saved && saved === readPhone(given, home).saved ? given : written;
    setKept({ value: nextValue, given, ...next });
    if (nextValue !== value) onChange(nextValue);
  }
  function leave() {
    const neat = tidy(typed, home);
    if (neat.text !== typed.text || neat.country !== typed.country) change(neat);
  }

  return (
    <div className="phone-field">
      {/* A dialog looks at its inputs for changes, and the country is not in the text. */}
      <input type="hidden" value={value} />
      <div className={`phone-box ${className}`.trim()}>
        <button ref={buttonRef} type="button" className="phone-country" disabled={input.disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={`${LABEL[locale]}: ${countryName(typed.country, locale)}, +${CALLING_CODES[typed.country]}`}
          // An open list keeps the focus, so that this press closes it only once.
          onMouseDown={(event) => { if (open) event.preventDefault(); }} onClick={() => setOpen(!open)}>
          <Flag country={typed.country} /><span>+{CALLING_CODES[typed.country]}</span><ChevronDown aria-hidden="true" />
        </button>
        <input inputMode="tel" {...input} ref={inputRef} type="tel" value={typed.text}
          onChange={({ target: { value: text } }) => change({ country: phoneCountry(text, typed.country) ?? typed.country, text })}
          onBlur={(event) => { leave(); onBlur?.(event); }} />
      </div>
      {open && <CountryList id={listId} label={LABEL[locale]} home={home} locale={locale} chosen={typed.country}
        onChoose={(country) => { setOpen(false); change({ country, text: withoutCode(typed.text) }); inputRef.current?.focus(); }}
        onEscape={() => { setOpen(false); buttonRef.current?.focus(); }} onLeave={() => setOpen(false)} />}
    </div>
  );
}
