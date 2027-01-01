import { expect, it } from "vitest";

it("fails on purpose to prove that GitHub blocks the merge (#1388)", () => {
  expect("red").toBe("green");
});
