"use client";

import { useId, useState } from "react";
import Image from "next/image";
import type { Locale } from "@/lib/format";
import type { PublicProduct } from "../../_shop/catalog";

type Photo = PublicProduct["media"][number];

/** One large photo, and a button that opens the others under it. Nothing moves by itself. */
export function Photos({ locale, name, large, more }: { locale: Locale; name: string; large?: Photo; more: Photo[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const fi = locale === "fi";
  if (!large) return <div className="sato-photo sato-no-photo" aria-hidden="true">{name.charAt(0)}</div>;
  return <>
    <div className="sato-photo">
      <Image src={large.url} alt={large.alt || name} width={720} height={420} unoptimized />
      {more.length > 0 && <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{open ? (fi ? "Piilota kuvat" : "Hide photos") : `${fi ? "Lisää kuvia" : "More photos"} (${more.length})`}<span className="sr-only">, {name}</span></button>}
    </div>
    {more.length > 0 && <div className="sato-more-photos" id={id} hidden={!open}>{open && more.map((photo, index) => <Image key={photo.id} src={photo.url} alt={photo.alt || `${name}, ${fi ? "kuva" : "photo"} ${index + 2}`} width={720} height={480} unoptimized />)}</div>}
  </>;
}
