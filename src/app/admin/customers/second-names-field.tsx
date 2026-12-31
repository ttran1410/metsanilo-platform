"use client";

import { useId, useRef } from "react";
import { CircleAlert, Plus, Trash2 } from "lucide-react";
import { isSameName, MAX_SECOND_NAMES } from "@/domain/customer-search";
import { AdminButton, AdminIconButton } from "../ui/admin-controls";

/** What is wrong with each name, by its place. An empty one is left out when the form is saved, so nothing is wrong with it. */
export function secondNameErrors(names: string[], firstName: string): Record<number, string> {
  return Object.fromEntries(names.flatMap((name, index) => {
    if (!name.trim()) return [];
    if (name.trim().length < 2) return [[index, "Write the whole name, or remove it."]];
    return [firstName, ...names.slice(0, index)].some((other) => isSameName(name, other)) ? [[index, "This name is on the profile already."]] : [];
  }));
}

/** The names somebody else saved in the meantime, with what was removed and added here. Saving replaces the whole list, so a name that is missing here would be deleted. */
export function mergedSecondNames(before: string[], mine: string[], theirs: string[]) {
  const kept = theirs.filter((name) => mine.includes(name) || !before.includes(name));
  return [...kept, ...mine.filter((name) => !before.includes(name) && !kept.some((other) => isSameName(name, other)))];
}

/** The other people who order as this customer (#1175). */
export function SecondNamesField({ names, errors = {}, onChange }: { names: string[]; errors?: Record<number, string>; onChange: (names: string[]) => void }) {
  const id = useId();
  const box = useRef<HTMLFieldSetElement>(null);
  /** The field at `index`, else the last one, else the button that adds one. */
  function focusOn(index: number) {
    setTimeout(() => {
      const inputs = box.current?.querySelectorAll("input") ?? [];
      (inputs[Math.min(index, inputs.length - 1)] ?? box.current?.querySelector<HTMLElement>(":scope > button"))?.focus();
    });
  }
  return (
    <fieldset ref={box} className="ui-customer-names" aria-describedby={`${id}-hint`}>
      <legend>Also orders</legend>
      <p className="ui-field-hint" id={`${id}-hint`}>Other people who order with this phone number. Their names find this profile.</p>
      {names.map((name, index) => <div key={index}>
        <input className="ui-control" aria-label={`Other name ${index + 1}`} autoComplete="off" maxLength={120} value={name} aria-invalid={errors[index] ? true : undefined} aria-describedby={errors[index] && `${id}-${index}`} onChange={(event) => onChange(names.map((old, at) => at === index ? event.target.value : old))} />
        <AdminIconButton kind="quiet" label={`Remove ${name.trim() || "this name"}`} icon={<Trash2 aria-hidden="true" />} onClick={() => { onChange(names.filter((_, at) => at !== index)); focusOn(index); }} />
        {errors[index] && <p className="ui-field-error" id={`${id}-${index}`} role="alert"><CircleAlert aria-hidden="true" />{errors[index]}</p>}
      </div>)}
      {names.length < MAX_SECOND_NAMES && <AdminButton kind="quiet" icon={<Plus aria-hidden="true" />} onClick={() => { onChange([...names, ""]); focusOn(names.length); }}>Add a name</AdminButton>}
    </fieldset>
  );
}
