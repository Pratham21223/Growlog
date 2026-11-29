/** Platform checks for the shared desktop and Android interface. */
export const isAndroid =
  typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

export const isMobile =
  isAndroid ||
  (typeof navigator !== "undefined" &&
    /iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent));
