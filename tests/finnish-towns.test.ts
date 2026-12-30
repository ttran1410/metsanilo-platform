import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import finnishTowns from "@/domain/finnish-towns/towns.json";
import { townsOf } from "../scripts/finnish-towns";

/** One line of Posti's file: the postal town in capital letters, the kind of the postcode, and the municipality. */
const line = (town: string, municipality: string, kind = "1") => `${"PONOT20261230".padEnd(13)}${"00000"}${town.padEnd(30)}`.padEnd(110) + kind + "".padEnd(68) + municipality.padEnd(41);
const file = (...lines: string[]) => `${lines.join("\n")}\n`;

describe("the list of Finnish towns (#1229)", () => {
  it("has every postal town once, with the municipalities first", () => {
    expect(townsOf(file(line("POHJA", "Raasepori"), line("PORVOO", "Porvoo"), line("PORI", "Pori"), line("PORI", "Pori"), line("AHLAINEN", "Pori")))).toEqual(["Pori", "Porvoo", "Ahlainen", "Pohja"]);
  });

  it("leaves out the postcodes of companies, parcel machines and reply mail", () => {
    expect(townsOf(file(line("PORI", "Pori"), line("OP-POHJOLA", "Helsinki", "3"), line("VASTAUSLÄHETYS", "Helsinki", "5")))).toEqual(["Pori"]);
  });

  it.each([["YLI-II", "Yli-Ii"], ["LUOMA-AHO", "Luoma-aho"], ["ALAVUS AS", "Alavus as"], ["KOSKI TL", "Koski Tl"], ["NAPAPIIRI ROVANIEMI", "Napapiiri Rovaniemi"], ["NORRA VALLGRUND", "Norra Vallgrund"], ["ÄHTÄRI", "Ähtäri"]])("writes %s as %s", (name, written) => {
    expect(townsOf(file(line(name, "Rovaniemi")))).toEqual([written]);
  });

  it("refuses a file that is something else", () => {
    expect(() => townsOf("<html></html>")).toThrow("not Posti's postal code file");
    expect(() => townsOf("")).toThrow("not Posti's postal code file");
  });

  it("stands beside Posti's terms and the day it was downloaded, which they ask for", () => {
    const { towns, terms, downloaded } = finnishTowns;
    expect(existsSync(`src/domain/finnish-towns/${terms}`)).toBe(true);
    expect(downloaded).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Set(towns).size).toBe(towns.length);
    expect(towns.filter((town) => town.startsWith("Po")).slice(0, 6)).toEqual(["Polvijärvi", "Pomarkku", "Pori", "Pornainen", "Porvoo", "Posio"]);
  });
});
