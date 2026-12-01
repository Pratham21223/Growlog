import { describe, expect, it } from "vitest";
import {
  IMAGE_ZOOM_MAX,
  IMAGE_ZOOM_MIN,
  clampImageZoom,
  formatImageZoom,
  zoomImageBy,
  zoomImageFromWheel,
} from "./imageZoom";

describe("clampImageZoom", () => {
  it("keeps values inside the supported range", () => {
    expect(clampImageZoom(0.1)).toBe(IMAGE_ZOOM_MIN);
    expect(clampImageZoom(100)).toBe(IMAGE_ZOOM_MAX);
    expect(clampImageZoom(2.5)).toBe(2.5);
  });

  it("falls back to fit for non-finite input", () => {
    expect(clampImageZoom(Number.NaN)).toBe(1);
    expect(clampImageZoom(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe("zoomImageBy", () => {
  it("multiplies and clamps", () => {
    expect(zoomImageBy(1, 2)).toBe(2);
    expect(zoomImageBy(4, 4)).toBe(IMAGE_ZOOM_MAX);
    expect(zoomImageBy(1, 0.1)).toBe(IMAGE_ZOOM_MIN);
  });
});

describe("zoomImageFromWheel", () => {
  it("zooms in when scrolling up and out when scrolling down", () => {
    expect(zoomImageFromWheel(1, -100)).toBeGreaterThan(1);
    expect(zoomImageFromWheel(1, 100)).toBeLessThan(1);
  });

  it("stays within the supported range", () => {
    expect(zoomImageFromWheel(1, -100000)).toBe(IMAGE_ZOOM_MAX);
    expect(zoomImageFromWheel(1, 100000)).toBe(IMAGE_ZOOM_MIN);
  });
});

describe("formatImageZoom", () => {
  it("renders a rounded percentage", () => {
    expect(formatImageZoom(1)).toBe("100%");
    expect(formatImageZoom(1.234)).toBe("123%");
  });
});
