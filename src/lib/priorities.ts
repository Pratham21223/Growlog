export const PRIORITY_COLORS: Record<number, string> = {
  1: "#5b8def",
  2: "#d6a24a",
  3: "#e27b72",
};

export const PRIORITY_LABELS: Record<number, string> = {
  0: "Default",
  1: "Low",
  2: "Medium",
  3: "High",
};

export function normalizePriority(value: number | null | undefined) {
  return value === 1 || value === 2 || value === 3 ? value : 0;
}
