"use client";

import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type CSSProperties, type ReactNode, type SelectHTMLAttributes } from "react";
import Link from "next/link";
import { CircleAlert, Info, LoaderCircle } from "lucide-react";
import type { products } from "@/db/schema";

/** Shared parts of the admin redesign (#939). When to use which: docs/design/admin-redesign/rules.md. */

type ButtonKind = "main" | "second" | "quiet" | "danger";
/** 30, 36 and 44 px. Every size is at least 44 px on touch screens and phones. */
type ButtonSize = "small" | "medium" | "large";

function buttonClass(kind: ButtonKind, size: ButtonSize, className = "") {
  return `ui-button ui-button-${kind} ui-button-${size} ${className}`.trim();
}

type AdminButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: ButtonKind;
  size?: ButtonSize;
  icon?: ReactNode;
  /** The request is running: the button says so, keeps the focus and ignores clicks and Enter. Pass `false` when idle, so the button already has room for "Saving…" and keeps its width. */
  saving?: boolean;
};

export function AdminButton({ kind = "second", size = "medium", icon, saving, type = "button", className, onClick, children, ...button }: AdminButtonProps) {
  return <button {...button} type={type} className={buttonClass(kind, size, className)} aria-busy={saving || undefined} aria-disabled={saving || button["aria-disabled"]} onClick={(event) => { if (saving) event.preventDefault(); else onClick?.(event); }}>
    {saving === undefined ? <>{icon}{children}</> : <span className="ui-button-states">
      <span aria-hidden={saving}>{icon}{children}</span>
      <span aria-hidden={!saving}><LoaderCircle aria-hidden="true" />Saving…</span>
    </span>}
  </button>;
}

/** A link that looks like a button, for a next step that is another page. */
export function AdminButtonLink({ kind = "second", size = "medium", icon, className, children, ...link }: ComponentProps<typeof Link> & { kind?: ButtonKind; size?: ButtonSize; icon?: ReactNode }) {
  return <Link {...link} className={buttonClass(kind, size, className)}>{icon}{children}</Link>;
}

/** Only for repeated, well-known actions. `label` names it for everybody: on hover, on focus and to screen readers. */
export function AdminIconButton({ label, icon, kind = "second", size = "medium", type = "button", className = "", ...button }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> & { label: string; icon: ReactNode; kind?: "second" | "quiet"; size?: ButtonSize }) {
  return <AdminTooltip text={label} namesControl><button {...button} type={type} aria-label={label} className={buttonClass(kind, size, `ui-button-icon ${className}`)}>{icon}</button></AdminTooltip>;
}

/** Shows `text` while the control inside is pointed at or has keyboard focus, and closes with Escape. */
export function AdminTooltip({ text, id, namesControl = false, children }: { text: string; id?: string; /** The text only repeats the control's name, so a click acts and closes it. Otherwise a tap opens it. */ namesControl?: boolean; children: ReactNode }) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const anchor = anchorRef.current; const tooltip = tooltipRef.current;
    if (!open || !anchor || !tooltip) return;
    const place = () => {
      const target = anchor.getBoundingClientRect(); const box = tooltip.getBoundingClientRect();
      const left = target.left + target.width / 2 - box.width / 2;
      tooltip.style.left = `${Math.max(8, Math.min(left, document.documentElement.clientWidth - box.width - 8))}px`;
      tooltip.style.top = `${target.top >= box.height ? target.top - box.height : target.bottom}px`;
    };
    // Before a dialog around it, which then stays. A text that only repeats a name is no layer of its own.
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key !== "Escape") return; if (!namesControl) event.preventDefault(); setOpen(false); };
    const closeOutside = (event: PointerEvent) => { if (!anchor.contains(event.target as Node)) setOpen(false); };
    tooltip.showPopover();
    place();
    document.addEventListener("keydown", closeOnEscape, true);
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      tooltip.hidePopover();
      document.removeEventListener("keydown", closeOnEscape, true);
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, namesControl]);
  return (
    <span
      ref={anchorRef}
      className="ui-tooltip-anchor"
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setOpen(true); }}
      onPointerLeave={(event) => { if (event.pointerType === "mouse") setOpen(false); }}
      onFocus={(event) => { if (event.target.matches(":focus-visible")) setOpen(true); }}
      onBlur={() => setOpen(false)}
      onClick={() => setOpen(!namesControl)}
    >
      {children}
      <span ref={tooltipRef} id={id} className="ui-tooltip" popover="manual" role="tooltip" aria-hidden={namesControl || undefined}><span>{text}</span></span>
    </span>
  );
}

/** Explains a word or how a number is counted, in one or two sentences. Never an error, a missing permission or a required step. */
export function AdminHelp({ about, text }: { about: string; text: string }) {
  const id = useId();
  return <AdminTooltip id={id} text={text}><button type="button" className="ui-help" aria-label={`About ${about}`} aria-describedby={id}><Info aria-hidden="true" /></button></AdminTooltip>;
}

export type FieldControl = { id: string; className: string; "aria-invalid": true | undefined; "aria-describedby": string | undefined };

/** Label, control, hint and error as one. Spread the given props on an `input`, `textarea` or `AdminSelect`. */
export function AdminField({ label, optional = false, help, hint, error, children }: { label: string; optional?: boolean; help?: string; hint?: ReactNode; error?: string; children: (control: FieldControl) => ReactNode }) {
  const id = useId();
  const hintId = `${id}-hint`; const errorId = `${id}-error`;
  return (
    <div className="ui-field">
      <div className="ui-field-label"><label htmlFor={id}>{label}{optional && <small>optional</small>}</label>{help && <AdminHelp about={label} text={help} />}</div>
      {children({ id, className: "ui-control", "aria-invalid": error ? true : undefined, "aria-describedby": [error && errorId, hint && hintId].filter(Boolean).join(" ") || undefined })}
      {error && <p className="ui-field-error" id={errorId} role="alert"><CircleAlert aria-hidden="true" />{error}</p>}
      {hint && <p className="ui-field-hint" id={hintId}>{hint}</p>}
    </div>
  );
}

export function AdminSelect({ className = "ui-control", children, ...select }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...select} className={className}>{children}</select>;
}

/** One choice of two to four, all in view. Arrow keys move between them. */
export function AdminSegmented<Value extends string>({ label, value, options, onChange }: { label: string; value: Value; options: Array<{ value: Value; label: string; icon?: ReactNode; disabled?: boolean }>; onChange: (value: Value) => void }) {
  const name = useId();
  return (
    <div className="ui-segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <label className="ui-segment" key={option.value}>
          {option.icon}<span>{option.label}</span>
          <input type="radio" name={name} value={option.value} checked={option.value === value} disabled={option.disabled} onChange={() => onChange(option.value)} />
        </label>
      ))}
    </div>
  );
}

/** One choice of a few, each on its own line. Nothing is chosen while `value` is null. */
export function AdminRadioCards<Value extends string>({ label, value, options, error, onChange }: { label: string; value: Value | null; options: Array<{ value: Value; label: string; /** What the choice means. */ text?: string }>; error?: string; onChange: (value: Value) => void }) {
  const name = useId();
  return (
    <div className="ui-radio-cards" role="radiogroup" aria-label={label} aria-describedby={error && `${name}-error`} aria-invalid={error ? true : undefined}>
      {options.map((option) => <label key={option.value}><input type="radio" name={name} checked={option.value === value} onChange={() => onChange(option.value)} />{option.text ? <span>{option.label}<small>{option.text}</small></span> : option.label}</label>)}
      {error && <p className="ui-field-error" id={`${name}-error`} role="alert"><CircleAlert aria-hidden="true" />{error}</p>}
    </div>
  );
}

/** A state in words with its icon. Grey is normal; a colour says that somebody must act, or that it worked. */
export function AdminBadge({ tone = "neutral", icon, children }: { tone?: "neutral" | "good" | "needs" | "blocked" | "new" | "vip"; icon: ReactNode; children: ReactNode }) {
  return <span className={`ui-badge ui-badge-${tone}`}>{icon}{children}</span>;
}

/** For the circle beside a person's name. */
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();

/** A product's name behind its colour. A product without a colour gets a hollow dot. Where the name is shortened, `amount` stays whole. */
export function AdminProductName({ color, amount, children }: { color: typeof products.$inferSelect["color"]; amount?: string; children: ReactNode }) {
  return <span className="ui-product" style={color ? { "--ui-product-color": `var(--ui-product-${color})` } as CSSProperties : undefined}>{amount ? <><span className="ui-product-name">{children}</span> <span className="ui-product-amount">{amount}</span></> : children}</span>;
}
