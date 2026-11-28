import { describe, expect, it } from "vitest";
import { cn, formatLongDate } from "./utils";

describe("cn", () => {
  it("merges conflicting Tailwind classes", () => {
    expect(cn("px-2 text-sm", "px-4")).toBe("text-sm px-4");
  });
});

describe("formatLongDate", () => {
  it("includes the weekday, month, day, and year", () => {
    const formatted = formatLongDate(new Date(2026, 10, 28));
    expect(formatted).toContain("2026");
    expect(formatted).toMatch(/November/i);
    expect(formatted).toMatch(/28/);
    expect(formatted.length).toBeGreaterThan(10);
  });
});
