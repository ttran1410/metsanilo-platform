"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { FieldControl } from "../ui/admin-controls";
import "../../phone-field.css";

const SHOWN = 6;
/** Without capitals and dots, so that "aane" finds Äänekoski on a keyboard without ä. */
const plain = (text: string) => text.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const townsLike = (towns: string[], text: string) => {
  const wanted = plain(text);
  return wanted ? towns.filter((town) => plain(town).startsWith(wanted)).slice(0, SHOWN) : [];
};

/** A text field that suggests towns (#1229). What is typed is the value, also when no town has that name. Without `towns` it suggests nothing. */
export function TownField({ towns, value, disabled, maxLength, onChange, ...control }: FieldControl & { /** The first ones are suggested first. */ towns: string[]; value: string; disabled: boolean; maxLength: number; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  /** The marked town. With -1 the text itself counts, and Enter saves the form. */
  const [active, setActive] = useState(-1);
  const panelRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const found = townsLike(towns, value);
  const done = found.length === 1 && found[0] === value;
  const shown = open && Boolean(value.trim()) && !done;
  const count = found.length;

  // In braces: Chrome returns a promise here, and React would take it for a clean-up.
  useEffect(() => { if (shown) panelRef.current?.scrollIntoView?.({ block: "nearest" }); }, [shown, count]);

  function close() {
    setOpen(false);
    setActive(-1);
  }
  function choose(town: string) {
    onChange(town);
    close();
  }
  function press(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (count === 0 || done) return;
      event.preventDefault();
      setOpen(true);
      // Past either end is the text itself.
      const places = count + 1;
      setActive((active + 1 + (event.key === "ArrowDown" ? 1 : -1) + places) % places - 1);
    } else if (event.key === "Enter") {
      if (shown && active >= 0) {
        event.preventDefault();
        choose(found[active]);
      } else close();
    } else if (event.key === "Escape" && shown) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  const input = { ...control, type: "text", autoComplete: "off", value, disabled, maxLength };
  if (towns.length === 0) return <input {...input} onChange={(event) => onChange(event.target.value)} />;
  return (
    <div className="phone-field ui-settings-town">
      <input {...input} role="combobox" aria-autocomplete="list" aria-expanded={shown && count > 0} aria-controls={listId} aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(event) => { onChange(event.target.value); setOpen(true); setActive(-1); }} onKeyDown={press} onBlur={close} />
      {shown && <div ref={panelRef} className="phone-panel">
        {/* The field keeps the focus, so a click must not take it. */}
        {count > 0 && <div id={listId} role="listbox" aria-label="Towns" className="phone-list" onMouseDown={(event) => event.preventDefault()}>
          {found.map((town, index) => <div key={town} id={`${listId}-${index}`} role="option" aria-selected={index === active} data-active={index === active || undefined} onClick={() => choose(town)}>
            <span><strong>{town.slice(0, value.trim().length)}</strong>{town.slice(value.trim().length)}</span>
          </div>)}
        </div>}
        {count === 0 && <p aria-hidden="true">Not in the list of towns. You can still use it.</p>}
      </div>}
      <span className="sr-only" role="status">{shown && (count > 0 ? `${count} ${count === 1 ? "town" : "towns"}` : "Not in the list of towns. You can still use it.")}</span>
    </div>
  );
}
