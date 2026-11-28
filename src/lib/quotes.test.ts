import { describe, expect, it } from "vitest";
import { thoughtFor } from "./quotes";

describe("thoughtFor", () => {
  it("is stable for a date and changes when rerolled", () => {
    const base = thoughtFor("2026-11-28");
    expect(thoughtFor("2026-11-28")).toBe(base);
    expect(thoughtFor("2026-11-28", 1)).not.toBe(base);
    expect(thoughtFor("2026-11-28", -1)).not.toBe(base);
  });
});
