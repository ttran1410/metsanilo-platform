import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Makes src/domain/finnish-towns/towns.json from Posti's postal code file (#1229). Get PCF_<date>.dat from
 * https://www.posti.fi/webpcode/unzip/ and the terms from https://www.posti.fi/en/customer-support/postal-code-services,
 * then: npx tsx scripts/finnish-towns.ts <file> <the day you downloaded it, YYYY-MM-DD>
 */

/** A postcode of a place, not of a company, a parcel machine or reply mail. */
const ORDINARY = "1";
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The file has the names of postal towns in capital letters only: "YLI-II" and "ALAVUS AS" are Yli-Ii and Alavus as. */
function written(name: string, municipalities: Set<string>) {
  const [first, ...rest] = name.toLowerCase().split(" ");
  const start = first.split("-").map((part, index) => index > 0 && part === "aho" ? part : capital(part)).join("-");
  // A station, a church village or a factory is a common word, but Norra Vallgrund and Napapiiri Rovaniemi are two names.
  return [start, ...rest.map((word) => word === "tl" || ["Norra", "Södra"].includes(start) || municipalities.has(capital(word)) ? capital(word) : word)].join(" ");
}

/** Every postal town once, in alphabetical order. The ones that are also a municipality come first, or a search would show villages before Pori. */
export function townsOf(file: string): string[] {
  const records = file.split("\n").filter((line) => line.trim());
  if (records.length === 0 || records.some((line) => line.length !== 220)) throw new Error("This is not Posti's postal code file: every line must have 220 characters.");
  const municipalities = new Set(records.map((line) => line.slice(179, 199).trim()));
  const names = new Set(records.filter((line) => line[110] === ORDINARY).map((line) => written(line.slice(18, 48).trim(), municipalities)));
  const sorted = [...names].sort((one, other) => one.localeCompare(other, "fi"));
  return [...sorted.filter((name) => municipalities.has(name)), ...sorted.filter((name) => !municipalities.has(name))];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [path, downloaded] = process.argv.slice(2);
  if (!path || !/^\d{4}-\d{2}-\d{2}$/.test(downloaded ?? "")) throw new Error("Usage: npx tsx scripts/finnish-towns.ts <PCF file> <download date, YYYY-MM-DD>");
  const towns = townsOf(readFileSync(path, "latin1"));
  writeFileSync(new URL("../src/domain/finnish-towns/towns.json", import.meta.url), `${JSON.stringify({ source: "Posti, postal code data file (PCF), https://www.posti.fi/en/customer-support/postal-code-services", terms: "posti-terms-of-use-2015-01-01.pdf", downloaded, towns }, null, 1)}\n`);
  console.log(`${towns.length} towns written.`);
}
