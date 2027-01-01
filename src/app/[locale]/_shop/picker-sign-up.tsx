"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { PhoneField } from "@/app/phone-field";
import { phoneProblemText } from "@/app/phone-text";
import { formatPhone, readPhone } from "@/domain/phone-number";
import { PICKER_EXPERIENCES, PICKER_TIMES, PICKER_TRAP_FIELD, type PickerExperience } from "@/domain/picker-values";
import type { PickerData } from "./load";
import { pickerWords } from "./picker-words";

/** The class names a look gives the shared pages, as it gives `legal` its own: "Become a picker" (#1186) and the picker's own page (#1190). */
export type PickerParts = {
  /** Around the page and each step. */
  main: string; label: string; lead: string; button: string; quietButton: string;
  steps: string; levels: string; level: string; strong: string;
  field: string; fieldWrong: string; error: string; choices: string; choice: string; phoneBox: string;
  note: string; noteBad: string; link: string; fine: string; contact: string; actions: string;
  /** The picker's own page (#1190): the list of trips, one trip, its day and place, a price, what to bring, and what the shop bought (#1191), inside `box`. */
  trips: string; trip: string; facts: string; price: string; box: string; bought: string;
};

type Typed = { name: string; mobile: string; town: string; weekdays: boolean; evenings: boolean; weekends: boolean; hasCar: "" | "yes" | "no"; experience: "" | PickerExperience; message: string; adult: boolean };
type Field = "name" | "mobile" | "town" | "times" | "car" | "experience" | "adult";
type Step = "page" | 1 | 2 | 3 | "sent";
type Problem = "no answer" | "too many" | "closed";
type Kept = { locale: string; key: string; step: Step; typed: Typed };

const EMPTY: Typed = { name: "", mobile: "", town: "", weekdays: false, evenings: false, weekends: false, hasCar: "", experience: "", message: "", adult: false };
const STEP_FIELDS: Record<1 | 2 | 3, Field[]> = { 1: ["name", "mobile", "town"], 2: ["times", "car", "experience"], 3: ["adult"] };

/** What was typed stays when the language changes, as in the reservation; loading the page again loses it. */
let kept: Kept | undefined;

/** The page "Become a picker" and its form in three steps, the same in every look. A look draws only the frame around it. */
export function PickerSignUp({ locale, country, levels, shop, parts }: PickerData & { parts: PickerParts }) {
  const t = pickerWords[locale];
  // Only after a change of language: the other language's page starts from the same step with the same key. Otherwise a key
  // of its own each time the form opens, never one from the server: Back draws the page from memory, with the key that the
  // last person used, and the server would take the next person for a repeat (#1420).
  const [start] = useState(() => kept && kept.locale !== locale ? kept : { locale, key: crypto.randomUUID(), step: "page" as Step, typed: EMPTY });
  const [step, setStep] = useState<Step>(start.step);
  const [typed, setTyped] = useState<Typed>(start.typed);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState("");
  const top = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const contact = { phone: shop.contactPhone ?? "", email: shop.contactEmail ?? "" };

  // After sending there is nothing to keep: the form opens from the beginning again.
  useEffect(() => { kept = step === "sent" ? undefined : { locale, key: start.key, step, typed }; }, [locale, start.key, step, typed]);
  // The heading of a new step gets the focus, so a screen reader starts from it; not on the first page.
  useEffect(() => {
    if (!moved.current) return;
    top.current?.querySelector<HTMLElement>("h1")?.focus();
    window.scrollTo({ top: 0 });
  }, [step]);

  const type = <Name extends keyof Typed>(name: Name, value: Typed[Name]) => {
    setTyped((now) => ({ ...now, [name]: value }));
    const field: Field = name === "weekdays" || name === "evenings" || name === "weekends" ? "times" : name === "hasCar" ? "car" : name as Field;
    setErrors((now) => ({ ...now, [field]: undefined }));
  };
  const go = (next: Step) => { moved.current = true; setProblem(null); setStep(next); };

  function problemOf(field: Field) {
    if (field === "name") return typed.name.trim().length < 2 ? t.errors.name : undefined;
    if (field === "town") return typed.town.trim().length < 2 ? t.errors.town : undefined;
    if (field === "mobile") {
      if (!typed.mobile.trim()) return t.errors.mobile;
      const reading = readPhone(typed.mobile, country);
      return reading.problem ? phoneProblemText[locale][reading.problem] : undefined;
    }
    if (field === "times") return typed.weekdays || typed.evenings || typed.weekends ? undefined : t.errors.times;
    if (field === "car") return typed.hasCar ? undefined : t.errors.car;
    if (field === "experience") return typed.experience ? undefined : t.errors.experience;
    return typed.adult ? undefined : t.errors.adult;
  }

  /** The step's fields are checked here; the first wrong one gets the focus. */
  function checked(current: 1 | 2 | 3) {
    const found = Object.fromEntries(STEP_FIELDS[current].map((field) => [field, problemOf(field)]).filter(([, text]) => text));
    setErrors(found);
    const first = STEP_FIELDS[current].find((field) => found[field]);
    if (first) requestAnimationFrame(() => top.current?.querySelector<HTMLElement>(`[data-field="${first}"] :is(input, textarea)`)?.focus());
    return !first;
  }

  async function send() {
    if (sending || !checked(3)) return;
    setSending(true);
    setProblem(null);
    const trap = top.current?.querySelector<HTMLInputElement>(`input[name="${PICKER_TRAP_FIELD}"]`)?.value ?? "";
    try {
      const response = await fetch("/api/public/picker-applications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: typed.name, mobile: typed.mobile, town: typed.town, weekdays: typed.weekdays, evenings: typed.evenings, weekends: typed.weekends,
          hasCar: typed.hasCar === "yes", experience: typed.experience, message: typed.message.trim() || null, language: locale,
          confirmedAdultInFinland: true, idempotencyKey: start.key, ...(trap && { [PICKER_TRAP_FIELD]: trap }),
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok) { /* Also for somebody who left the page meanwhile. */ kept = undefined; setSent(typed.mobile); go("sent"); return; }
      if (response.status === 429) return setProblem("too many");
      if (body.code === "NOT_AVAILABLE") return setProblem("closed");
      const fieldErrors = (body.fieldErrors ?? {}) as Record<string, string>;
      const back = (["name", "mobile", "town"] as const).filter((field) => fieldErrors[field]);
      if (back.length) {
        const mobile = fieldErrors.mobile as keyof (typeof phoneProblemText)["fi"] | undefined;
        setErrors(Object.fromEntries(back.map((field) => [field, field === "mobile" ? phoneProblemText[locale][mobile!] ?? t.errors.mobile : t.errors[field]])));
        moved.current = true;
        setStep(1);
        return;
      }
      setProblem("no answer");
    } catch {
      setProblem("no answer");
    } finally {
      setSending(false);
    }
  }

  const described = (field: Field) => ({ "aria-invalid": errors[field] ? true : undefined, "aria-describedby": errors[field] ? `picker-${field}-error` : undefined });
  const fieldClass = (field: Field) => `${parts.field}${errors[field] ? ` ${parts.fieldWrong}` : ""}`;
  const error = (field: Field) => errors[field] && <p id={`picker-${field}-error`} className={parts.error}>{errors[field]}</p>;
  const text = (field: "name" | "town", label: string, autoComplete: string) => <div className={fieldClass(field)} data-field={field}>
    <label htmlFor={`picker-${field}`}>{label}</label>{error(field)}
    <input id={`picker-${field}`} name={field} autoComplete={autoComplete} maxLength={120} value={typed[field]} onChange={(event) => type(field, event.target.value)} {...described(field)} />
  </div>;
  /** Yes or no, and the experience: one answer from a few, each a big box. */
  const oneOf = <Name extends "hasCar" | "experience">(field: "car" | "experience", name: Name, legend: string, options: Array<[Typed[Name], string]>) => <fieldset className={`${parts.choices} ${fieldClass(field)}`} data-field={field} {...described(field)}>
    <legend>{legend}</legend>{error(field)}
    {options.map(([value, label]) => <label key={value} className={parts.choice}><input type="radio" name={name} value={value} checked={typed[name] === value} onChange={() => type(name, value)} /><span>{label}</span></label>)}
  </fieldset>;
  const contactBox = (contact.phone || contact.email) && <section className={parts.contact}>
    <h2>{t.questions}</h2>
    <a className={parts.quietButton} href={contact.phone ? `tel:${contact.phone}` : `mailto:${contact.email}`}>{contact.phone ? `${t.call} ${formatPhone(contact.phone)}` : t.email}</a>
  </section>;
  const note = (bad: boolean, title: string, body: string) => <div className={`${parts.note}${bad ? ` ${parts.noteBad}` : ""}`}><strong>{title}</strong><p>{body}</p></div>;
  const problemNote = problem === "no answer" ? note(true, t.noAnswer, t.noAnswerText) : problem === "too many" ? note(true, t.tooMany, t.tooManyText) : problem === "closed" ? note(true, t.closed, t.closedText) : null;

  let body: ReactNode;
  if (step === "page") body = <>
    <BucketPicture />
    <h1 tabIndex={-1}>{t.title}</h1>
    <p className={parts.lead}>{t.lead}</p>
    <button type="button" className={parts.button} onClick={() => go(1)}>{t.signUp}</button>
    <h2>{t.how}</h2>
    <ol className={parts.steps}>{t.steps.map(([title, text], index) => <li key={title}><span aria-hidden="true">{index + 1}</span><div><strong>{title}</strong><p>{text}</p></div></li>)}</ol>
    <h2>{t.which}</h2>
    <p>{t.twoLevels}</p>
    <ul className={parts.levels}>
      <li className={parts.level}><strong>{t.clean}</strong><p>{levels.clean}</p></li>
      <li className={parts.level}><strong>{t.needsCleaning}</strong><p>{levels.needsCleaning}</p></li>
    </ul>
    <p className={parts.strong}>{t.notBought}</p>
    <h2>{t.pay}</h2>
    <p>{t.payText}</p>
    <p>{t.payLess}</p>
    {contactBox}
  </>;
  else if (step === "sent") body = <>
    <h1 tabIndex={-1}>{t.thanks}</h1>
    <p className={parts.lead}>{t.weCall} <strong>{sent}</strong>. {t.nothingElse}</p>
    {contactBox}
    <Link className={parts.link} href={`/${locale}`} prefetch={false}>{t.home}</Link>
  </>;
  else body = <form noValidate onSubmit={(event) => { event.preventDefault(); if (step === 3) void send(); else if (checked(step)) go(step + 1 as Step); }}>
    <p className={parts.label}>{t.step(step)}</p>
    <h1 tabIndex={-1}>{step === 1 ? t.who : step === 2 ? t.when : t.last}</h1>
    {step === 1 && <>
      {text("name", t.name, "name")}
      <div className={fieldClass("mobile")} data-field="mobile">
        <label htmlFor="picker-mobile">{t.mobile}</label>{error("mobile")}
        <PhoneField id="picker-mobile" name="mobile" className={parts.phoneBox} home={country} locale={locale} value={typed.mobile} onChange={(value) => type("mobile", value)} autoComplete="tel" maxLength={30} {...described("mobile")} />
      </div>
      {text("town", t.town, "address-level2")}
    </>}
    {step === 2 && <>
      <fieldset className={`${parts.choices} ${fieldClass("times")}`} data-field="times" {...described("times")}>
        <legend>{t.times}</legend>{error("times")}
        {PICKER_TIMES.map((time) => <label key={time} className={parts.choice}><input type="checkbox" name={time} checked={typed[time]} onChange={(event) => type(time, event.target.checked)} /><span>{t[time]}</span></label>)}
      </fieldset>
      {oneOf("car", "hasCar", t.car, [["yes", t.yes], ["no", t.no]])}
      {oneOf("experience", "experience", t.experience, PICKER_EXPERIENCES.map((value) => [value, t[value]]))}
    </>}
    {step === 3 && <>
      <div className={parts.field}>
        <label htmlFor="picker-message">{t.message}</label>
        <textarea id="picker-message" name="message" rows={4} maxLength={1000} value={typed.message} onChange={(event) => type("message", event.target.value)} />
      </div>
      <div className={fieldClass("adult")} data-field="adult">
        {error("adult")}
        <label className={parts.choice}><input type="checkbox" name="adult" checked={typed.adult} onChange={(event) => type("adult", event.target.checked)} {...described("adult")} /><span>{t.adult}</span></label>
      </div>
      <p className={parts.fine}>{t.dataUse} <Link className={parts.link} href={locale === "fi" ? "/fi/tietosuoja" : "/en/privacy"} prefetch={false}>{t.privacy}</Link></p>
    </>}
    {/* Only a robot fills this in: hidden from people, the keyboard and screen readers, and with a name no browser fills in. */}
    <input type="text" name={PICKER_TRAP_FIELD} defaultValue="" autoComplete="off" tabIndex={-1} aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }} />
    <div role="alert">{problemNote}</div>
    <div className={parts.actions}>
      <button type="submit" className={parts.button} aria-disabled={sending || undefined}>{step === 3 ? sending ? t.sending : t.send : t.next}</button>
      <button type="button" className={parts.quietButton} onClick={() => { setErrors({}); go(step === 1 ? "page" : step - 1 as Step); }}>{t.back}</button>
    </div>
    {problem && problem !== "no answer" && contactBox}
  </form>;

  return <div ref={top} className={parts.main}>{body}</div>;
}

/** A bucket of berries in the forest, as in the approved picture. Only a picture: the heading says the same. */
function BucketPicture() {
  return <svg viewBox="0 0 320 150" role="presentation" aria-hidden="true" focusable="false" style={{ display: "block", width: "100%", height: "auto", borderRadius: 12 }}>
    <rect width="320" height="150" fill="#dfe8d8" />
    <circle cx="255" cy="40" r="22" fill="#f2cf63" />
    <path d="M0 110 L60 60 L120 110 Z M200 110 L260 55 L320 110 Z" fill="#a9c39b" />
    <path d="M0 150 V112 C80 95 240 95 320 112 V150 Z" fill="#5f8f55" />
    <path d="M45 120 L68 40 L90 120 Z M275 125 L295 60 L315 125 Z" fill="#2f5d34" />
    <path d="M128 80 C128 50 192 50 192 80" fill="none" stroke="#9aa39a" strokeWidth="5" />
    <path d="M122 82 H198 L188 138 H132 Z" fill="#f4f1ea" />
    <g fill="#3b4a9a">{[[136, 80], [150, 74], [164, 78], [178, 74], [190, 80], [143, 86], [158, 86], [172, 86], [185, 87]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="7" />)}</g>
  </svg>;
}
