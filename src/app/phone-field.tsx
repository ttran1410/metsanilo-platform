"use client";

import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type KeyboardEvent } from "react";
import Image from "next/image";
import { ChevronDown } from "lucide-react";
import { CALLING_CODES, phoneCountry, readPhone, spacedPhone, type PhoneCountry } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import "./phone-field.css";

/** The phone field of the admin and the shop (#1157): the country with its flag, then the number. Each sets its own sizes and colours. */

const NEARBY: PhoneCountry[] = ["FI", "SE", "NO", "DK", "EE", "LV", "LT"];
const COUNTRIES = Object.keys(CALLING_CODES) as PhoneCountry[];
const WORDS = {
  fi: { country: "Maatunnus", find: "Hae maata", nearby: "Lähellä", all: "Kaikki maat", none: "Maata ei löytynyt." },
  en: { country: "Country code", find: "Find a country", nearby: "Nearby", all: "All countries", none: "No country found." },
} satisfies Record<Locale, Record<string, string>>;

const names: Partial<Record<Locale, Intl.DisplayNames>> = {};
const countryName = (country: PhoneCountry, locale: Locale) => (names[locale] ??= new Intl.DisplayNames([locale === "fi" ? "fi" : "en-GB"], { type: "region" })).of(country) ?? country;

function Flag({ country }: { country: PhoneCountry }) {
  return <Image className="phone-flag" src={`/flags/${country}.svg`} alt="" width={24} height={16} unoptimized />;
}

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
  home?: PhoneCountry;
  locale?: Locale;
};

/** `value` is what `readPhone` reads. It changes only when the number becomes another one, so a saved number stays as it was, also when somebody types it again. */
export function PhoneField({ value, onChange, home = "FI", locale = "en", className = "", onBlur, ...input }: PhoneFieldProps) {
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
        <button ref={buttonRef} type="button" className="phone-country" disabled={input.disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={`${WORDS[locale].country}: ${countryName(typed.country, locale)}, +${CALLING_CODES[typed.country]}`}
          // An open list keeps the focus, so that this press closes it only once.
          onMouseDown={(event) => { if (open) event.preventDefault(); }} onClick={() => setOpen(!open)}>
          <Flag country={typed.country} /><span>+{CALLING_CODES[typed.country]}</span><ChevronDown aria-hidden="true" />
        </button>
        <input inputMode="tel" {...input} ref={inputRef} type="tel" value={typed.text}
          onChange={({ target: { value: text } }) => change({ country: phoneCountry(text, typed.country) ?? typed.country, text })}
          onBlur={(event) => { leave(); onBlur?.(event); }} />
      </div>
      {open && <CountryList id={listId} home={home} locale={locale} chosen={typed.country}
        onChoose={(country) => { setOpen(false); change({ country, text: withoutCode(typed.text) }); inputRef.current?.focus(); }}
        onEscape={() => { setOpen(false); buttonRef.current?.focus(); }} onLeave={() => setOpen(false)} />}
    </div>
  );
}

function CountryList({ id, home, locale, chosen, onChoose, onEscape, onLeave }: { id: string; home: PhoneCountry; locale: Locale; chosen: PhoneCountry; onChoose: (country: PhoneCountry) => void; onEscape: () => void; onLeave: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const findRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const words = WORDS[locale];
  const wanted = query.trim().toLowerCase().replace(/^(\+|00)/, "");
  const sorted = [...COUNTRIES].sort((one, other) => countryName(one, locale).localeCompare(countryName(other, locale), locale));
  const nearby = [home, ...NEARBY.filter((country) => country !== home)];
  const matches = (country: PhoneCountry) => /^\d+$/.test(wanted)
    ? CALLING_CODES[country].startsWith(wanted)
    // In both languages, from the start of any word.
    : (["fi", "en"] as const).some((language) => ` ${countryName(country, language).toLowerCase().replace(/[-(]/g, " ")}`.includes(` ${wanted}`));
  const groups = wanted
    ? [{ title: words.all, countries: sorted.filter(matches) }]
    : [{ title: words.nearby, countries: nearby }, { title: words.all, countries: sorted.filter((country) => !nearby.includes(country)) }];
  const shown = groups.flatMap(({ countries }) => countries);

  useEffect(() => { findRef.current?.focus({ preventScroll: true }); }, []);
  // In braces: Chrome returns a promise here, and React would take it for a clean-up.
  useEffect(() => { listRef.current?.querySelector("[data-active]")?.scrollIntoView?.({ block: "nearest" }); }, [active, wanted]);

  function press(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.min(Math.max(active + (event.key === "ArrowDown" ? 1 : -1), 0), shown.length - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (shown[active]) onChoose(shown[active]);
    } else if (event.key === "Escape") {
      // Only the list closes, not the dialog around it.
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    }
  }

  return (
    <div className="phone-panel">
      <input ref={findRef} type="text" role="combobox" autoComplete="off" aria-label={words.find} placeholder={words.find} aria-expanded="true" aria-controls={id} aria-autocomplete="list" aria-activedescendant={shown[active] && `${id}-${shown[active]}`}
        value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={press} onBlur={onLeave} />
      {/* The search keeps the focus, so a click or Tab must not bring it here. */}
      <div ref={listRef} id={id} role="listbox" tabIndex={-1} aria-label={words.country} className="phone-list" onMouseDown={(event) => event.preventDefault()}>
        {groups.filter(({ countries }) => countries.length > 0).map(({ title, countries }) => <div key={title} role="group" aria-label={title}>
          {!wanted && <p aria-hidden="true">{title}</p>}
          {countries.map((country) => <div key={country} id={`${id}-${country}`} role="option" aria-selected={country === chosen} data-active={country === shown[active] || undefined} onClick={() => onChoose(country)}>
            <Flag country={country} /><span>{countryName(country, locale)}</span><small>+{CALLING_CODES[country]}</small>
          </div>)}
        </div>)}
      </div>
      <p role="status">{shown.length === 0 && words.none}</p>
    </div>
  );
}
