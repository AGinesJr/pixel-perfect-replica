/**
 * Theme decision (pure, unit-tested).
 *
 * Dark navy/cyan/lime is the product identity and the first-visit default
 * (Fayt, Dec 12 2026). A saved choice always wins, so the toggle works both
 * ways; prefers-color-scheme does not override the dark default on first
 * visit. Light mode is fully supported once chosen.
 */
export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "workforce-prep-theme";

export function resolveInitialTheme(saved: string | null | undefined): Theme {
  if (saved === "light") return "light";
  if (saved === "dark") return "dark";
  return "dark";
}

/** Inline pre-paint script for the document head (avoids a theme flash). */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");var dark=t!=="light";document.documentElement.classList.toggle("dark",dark);document.documentElement.style.colorScheme=dark?"dark":"light";}catch(e){document.documentElement.classList.add("dark");document.documentElement.style.colorScheme="dark";}})();`;
