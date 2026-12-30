"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import Image from "next/image";
import { CALLING_CODES, type PhoneCountry } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import { COUNTRIES, countryName, NEARBY } from "./phone-countries";
import "./phone-field.css";

/** The list of countries of the phone field (#1157) and of the shop's country in Settings (#1229). */

const WORDS = {
  fi: { find: "Hae maata", nearby: "Lähellä", all: "Kaikki maat", none: "Maata ei löytynyt." },
  en: { find: "Find a country", nearby: "Nearby", all: "All countries", none: "No country found." },
} satisfies Record<Locale, Record<string, string>>;

export function Flag({ country }: { country: PhoneCountry }) {
  return <Image className="phone-flag" src={`/flags/${country}.svg`} alt="" width={24} height={16} unoptimized />;
}

type CountryListProps = {
  id: string;
  /** What is chosen, for screen readers. */
  label: string;
  /** Listed first. */
  home: PhoneCountry;
  locale: Locale;
  chosen: PhoneCountry;
  onChoose: (country: PhoneCountry) => void;
  onEscape: () => void;
  onLeave: () => void;
};

/** Every country with its flag and code, with a search. It opens under its button, in a `phone-field` box. */
export function CountryList({ id, label, home, locale, chosen, onChoose, onEscape, onLeave }: CountryListProps) {
  const [query, setQuery] = useState("");
  /** Null until somebody searches or presses an arrow key: then the chosen country is marked, so Enter changes nothing. */
  const [moved, setMoved] = useState<number | null>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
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
  const active = moved ?? shown.indexOf(chosen);

  // In braces: Chrome returns a promise here, and React would take it for a clean-up.
  useEffect(() => { listRef.current?.querySelector("[data-active]")?.scrollIntoView?.({ block: "nearest" }); }, [active, wanted]);
  useEffect(() => {
    findRef.current?.focus({ preventScroll: true });
    // Last, because marking a country scrolls the page too. The margins are in the styles of the admin.
    panelRef.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  function press(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setMoved(Math.min(Math.max(active + (event.key === "ArrowDown" ? 1 : -1), 0), shown.length - 1));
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
    <div ref={panelRef} className="phone-panel">
      <input ref={findRef} type="text" role="combobox" autoComplete="off" aria-label={words.find} placeholder={words.find} aria-expanded="true" aria-controls={id} aria-autocomplete="list" aria-activedescendant={shown[active] && `${id}-${shown[active]}`}
        value={query} onChange={(event) => { setQuery(event.target.value); setMoved(0); }} onKeyDown={press} onBlur={onLeave} />
      {/* The search keeps the focus, so a click or Tab must not bring it here. */}
      <div ref={listRef} id={id} role="listbox" tabIndex={-1} aria-label={label} className="phone-list" onMouseDown={(event) => event.preventDefault()}>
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
