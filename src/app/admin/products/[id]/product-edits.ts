import { isCompleteDay } from "../../shared/day-input";
import type { ProductRecord } from "../product-presentation";
import type { ProductSection } from "../url-state";

/** The fields the page saves with its one button. Packages, photos and harvests save by themselves. */
export type ProductFields = Pick<ProductRecord, "nameFi" | "nameEn" | "descriptionFi" | "descriptionEn" | "color" | "showOnHomepage" | "showOnReserve" | "offSeasonDisplay" | "code" | "slug" | "availableFrom" | "availableThrough">;
export type ProductField = keyof ProductFields;

export const FIELDS: Record<ProductField, { label: string; section: ProductSection }> = {
  nameFi: { label: "Name in Finnish", section: "text" },
  nameEn: { label: "Name in English", section: "text" },
  descriptionFi: { label: "Finnish description", section: "text" },
  descriptionEn: { label: "English description", section: "text" },
  color: { label: "Colour", section: "text" },
  availableFrom: { label: "First day of sale", section: "harvest" },
  availableThrough: { label: "Last day of sale", section: "harvest" },
  showOnReserve: { label: "Reservation page", section: "visibility" },
  showOnHomepage: { label: "Front page", section: "visibility" },
  offSeasonDisplay: { label: "When it is out of season", section: "visibility" },
  code: { label: "Code", section: "visibility" },
  slug: { label: "Web name", section: "visibility" },
};
export const FIELD_LABELS: Record<string, string> = Object.fromEntries(Object.entries(FIELDS).map(([field, { label }]) => [field, label]));

/**
 * Each changed field with the value it had when the change began. A reload in between can bring a colleague's newer value,
 * and the save must still compare with the older one, or it would overwrite that change (#726).
 */
type Edit = { value: ProductFields[ProductField]; from: ProductFields[ProductField] };
export type Edits = Partial<Record<ProductField, Edit>>;
export const editsOf = (edits: Edits) => Object.entries(edits) as Array<[ProductField, Edit]>;

export function withEdit(edits: Edits, saved: ProductFields, values: Partial<ProductFields>): Edits {
  const next = { ...edits };
  for (const [field, value] of Object.entries(values) as Array<[ProductField, Edit["value"]]>) {
    const from = edits[field] ? edits[field].from : saved[field];
    if (value === from) delete next[field]; else next[field] = { value, from };
  }
  return next;
}
export const shownFields = (saved: ProductFields, edits: Edits): ProductFields => ({ ...saved, ...Object.fromEntries(editsOf(edits).map(([field, { value }]) => [field, value])) });

/** As the server stores it. */
export function storedValue(field: ProductField, value: Edit["value"]) {
  if (typeof value !== "string") return value;
  return field === "code" ? value.trim().toUpperCase() : field === "slug" ? value.trim().toLowerCase() : value.trim();
}

/** What the server would refuse, by field. Only changed fields: an old value must not stop the save of another. */
export function wrongFields(edits: Edits, saved: ProductFields): Partial<Record<ProductField, string>> {
  const { nameFi, nameEn, code, slug, availableFrom, availableThrough } = shownFields(saved, edits);
  const wrong: Partial<Record<ProductField, string>> = {
    ...(!nameFi.trim() && { nameFi: "Write the name in Finnish." }),
    ...(!nameEn.trim() && { nameEn: "Write the name in English." }),
    ...(!/^[A-Z0-9][A-Z0-9_-]{1,39}$/i.test(code.trim()) && { code: "Use 2 to 40 letters, digits, - or _." }),
    ...(!/^[a-z0-9][a-z0-9-]{1,79}$/i.test(slug.trim()) && { slug: "Use 2 to 80 letters a–z, digits or -." }),
    ...(!isCompleteDay(availableFrom) && { availableFrom: "Choose a day." }),
    ...(!isCompleteDay(availableThrough) ? { availableThrough: "Choose a day." } : availableFrom > availableThrough && { [edits.availableThrough ? "availableThrough" : "availableFrom"]: "The last day must not be before the first." }),
  };
  return Object.fromEntries(Object.entries(wrong).filter(([field]) => field in edits));
}
