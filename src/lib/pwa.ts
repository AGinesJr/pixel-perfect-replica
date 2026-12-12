/** No network or private data is cached by the service worker. */
export async function registerPwa(production = import.meta.env.PROD): Promise<void> {
  if (!production || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  } catch {
    console.warn("Workforce Prep installation support could not be enabled.");
  }
}
/** True when running as an installed PWA (no browser chrome). */
export function isStandalone(
  nav: { standalone?: boolean } | undefined = typeof navigator !== "undefined"
    ? (navigator as { standalone?: boolean })
    : undefined,
  matchMediaFn: ((query: string) => { matches: boolean }) | undefined =
    typeof window !== "undefined" ? window.matchMedia?.bind(window) : undefined,
): boolean {
  if (nav?.standalone) return true;
  try {
    return Boolean(matchMediaFn?.("(display-mode: standalone)").matches);
  } catch {
    return false;
  }
}

/** iOS Safari has no beforeinstallprompt; it needs Share-sheet guidance. */
export function isIosSafari(userAgent: string = typeof navigator !== "undefined" ? navigator.userAgent : ""): boolean {
  const ios = /iPhone|iPad|iPod/i.test(userAgent);
  const safari = /Safari/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS/i.test(userAgent);
  return ios && safari;
}
