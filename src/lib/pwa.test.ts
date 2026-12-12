import { afterEach, expect, it, vi } from "vitest";
import { registerPwa } from "./pwa";
afterEach(() => vi.unstubAllGlobals());
it("does not register a service worker in development", async () => {
  const register = vi.fn();
  vi.stubGlobal("navigator", { serviceWorker: { register } });
  await registerPwa(false);
  expect(register).not.toHaveBeenCalled();
});
it("registers the network-only worker in production", async () => {
  const register = vi.fn().mockResolvedValue({});
  vi.stubGlobal("navigator", { serviceWorker: { register } });
  await registerPwa(true);
  expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/", updateViaCache: "none" });
});
import { isIosSafari, isStandalone } from "./pwa";
it("detects iOS Safari for Add-to-Home-Screen guidance", () => {
  expect(isIosSafari("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toBe(true);
  expect(isIosSafari("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1")).toBe(false);
  expect(isIosSafari("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36")).toBe(false);
});
it("detects standalone display mode", () => {
  expect(isStandalone({ standalone: true }, undefined)).toBe(true);
  expect(isStandalone({}, () => ({ matches: true }))).toBe(true);
  expect(isStandalone({}, () => ({ matches: false }))).toBe(false);
});
