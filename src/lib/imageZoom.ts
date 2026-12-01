export const IMAGE_ZOOM_MIN = 0.5;
export const IMAGE_ZOOM_MAX = 8;
export const IMAGE_ZOOM_STEP = 1.25;

/** Keep zoom values finite and inside the viewer's supported range. */
export function clampImageZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(IMAGE_ZOOM_MAX, Math.max(IMAGE_ZOOM_MIN, scale));
}

export function zoomImageBy(scale: number, factor: number): number {
  return clampImageZoom(scale * factor);
}

export function zoomImageFromWheel(scale: number, deltaY: number): number {
  // Exponential so trackpads and mouse wheels feel similar.
  return clampImageZoom(scale * Math.exp(-deltaY * 0.0015));
}

export function formatImageZoom(scale: number): string {
  return `${Math.round(clampImageZoom(scale) * 100)}%`;
}
