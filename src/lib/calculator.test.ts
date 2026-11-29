import { describe, expect, it } from "vitest";
import { evaluateExpression, formatCalculation } from "@/lib/calculator";

describe("spotlight calculator", () => {
  it("evaluates arithmetic with precedence", () => {
    expect(evaluateExpression("10+2")).toBe(12);
    expect(evaluateExpression("10 + 2 * 3")).toBe(16);
    expect(evaluateExpression("(10 + 2) * 3")).toBe(36);
    expect(evaluateExpression("2^8")).toBe(256);
    expect(evaluateExpression("2^3^2")).toBe(512);
    expect(evaluateExpression("10÷4")).toBe(2.5);
    expect(evaluateExpression("-5 + 3")).toBe(-2);
    expect(evaluateExpression("2^-2")).toBe(0.25);
  });

  it("supports scientific notation", () => {
    expect(evaluateExpression("1e9")).toBe(1_000_000_000);
    expect(evaluateExpression("1.5e3")).toBe(1500);
    expect(evaluateExpression("2e-3")).toBe(0.002);
    expect(formatCalculation(1e9)).toBe(
      new Intl.NumberFormat(undefined).format(1_000_000_000),
    );
  });

  it("ignores normal searches and invalid expressions", () => {
    expect(evaluateExpression("notes")).toBeNull();
    expect(evaluateExpression("2")).toBeNull();
    expect(evaluateExpression("1/0")).toBeNull();
    expect(evaluateExpression("(1+2")).toBeNull();
    expect(evaluateExpression("2 + hello")).toBeNull();
  });

  it("formats results for display", () => {
    expect(formatCalculation(12)).toBe("12");
    expect(formatCalculation(0.30000000000000004)).toBe("0.3");
  });
});
