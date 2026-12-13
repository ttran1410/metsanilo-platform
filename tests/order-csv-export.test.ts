import { describe, expect, it } from "vitest";
import { csvTextCell } from "@/app/api/admin/orders/export/csv-text-cell";

describe("order CSV text cells", () => {
  it.each(["=1+1", "+SUM(1,2)", "-1+2", "@SUM(1,2)", "  =1+1", "\t=1+1", "\uFEFF=1+1"])(
    "keeps formula-like value %j as text",
    (value) => expect(csvTextCell(value)).toBe(`"'${value}"`),
  );

  it("escapes CSV syntax after formula protection", () => {
    expect(csvTextCell('=HYPERLINK("url","label")\nnext')).toBe('"\'=HYPERLINK(""url"",""label"")\nnext"');
    expect(csvTextCell('Normal, "name"')).toBe('"Normal, ""name"""');
    expect(csvTextCell("+358401234567")).toBe('"\'+358401234567"');
  });
});
