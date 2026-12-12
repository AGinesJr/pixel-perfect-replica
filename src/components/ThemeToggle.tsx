import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { resolveInitialTheme, THEME_STORAGE_KEY, type Theme } from "@/lib/theme";

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
}

/** Header theme toggle. Dark is the default identity; light is one tap away. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("dark");

  useEffect(() => {
    const initial = resolveInitialTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
    setTheme(initial);
    applyTheme(initial);
  }, []);

  const toggleTheme = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    applyTheme(next);
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  };

  const isDark = theme === "dark";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      onClick={toggleTheme}
      className="group inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-border bg-background px-2 py-1 text-foreground shadow-sm transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Sun
        className={`hidden h-4 w-4 transition-colors sm:block ${isDark ? "text-muted-foreground" : "text-amber-500"}`}
        aria-hidden="true"
      />
      <span
        className={`relative h-6 w-9 rounded-full p-0.5 transition-colors sm:w-11 ${isDark ? "bg-primary" : "bg-slate-300"}`}
      >
        <span
          className={`block h-5 w-5 rounded-full bg-white shadow-md transition-transform ${isDark ? "translate-x-3 sm:translate-x-5" : "translate-x-0"}`}
        />
      </span>
      <Moon
        className={`hidden h-4 w-4 transition-colors sm:block ${isDark ? "text-primary" : "text-muted-foreground"}`}
        aria-hidden="true"
      />
      <span className="sr-only">{isDark ? "Dark theme enabled" : "Light theme enabled"}</span>
    </button>
  );
}
