import { describe, expect, it } from "vitest";
import { resolveInitialTheme, THEME_INIT_SCRIPT } from "./theme";

describe("resolveInitialTheme", () => {
  it("defaults to dark on first visit", () => {
    expect(resolveInitialTheme(null)).toBe("dark");
    expect(resolveInitialTheme(undefined)).toBe("dark");
    expect(resolveInitialTheme("junk")).toBe("dark");
  });

  it("respects a saved choice both ways", () => {
    expect(resolveInitialTheme("light")).toBe("light");
    expect(resolveInitialTheme("dark")).toBe("dark");
  });

  it("init script defaults dark and honors saved light", () => {
    expect(THEME_INIT_SCRIPT).toContain('t!=="light"');
    expect(THEME_INIT_SCRIPT).toContain("workforce-prep-theme");
  });
});
