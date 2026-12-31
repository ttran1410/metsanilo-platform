import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadPickerPage, pageLocale } from "../_shop/load";
import { PickerSignUp } from "../_shop/picker-sign-up";
import { pickerWords } from "../_shop/picker-words";
import { showLook } from "../_looks/show-look";

type Params = { params: Promise<{ locale: string }> };

/** No title of its own while the page is off: the address must look like any page that does not exist. */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const data = await loadPickerPage(pageLocale((await params).locale));
  return data ? { title: `${pickerWords[data.locale].title} | METSÄNILO` } : {};
}

/** Become a picker (#1186). Off, or a setting that cannot be read, is the shop's normal "page not found". */
export default async function BecomeAPickerPage({ params, searchParams }: Params & { searchParams: Promise<{ from?: string }> }) {
  const data = await loadPickerPage(pageLocale((await params).locale));
  if (!data) notFound();
  return showLook(data.shop, ({ picker: { Page, parts } }, theme) => <Page {...data} theme={theme}><PickerSignUp {...data} parts={parts} /></Page>, { opening: { page: "BECOME_A_PICKER", from: (await searchParams).from } });
}
