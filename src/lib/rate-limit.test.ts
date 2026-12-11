import { describe, expect, it } from "vitest";
import { checkRateLimit } from "./rate-limit";

describe("checkRateLimit", () => {
  it("allows up to the limit, then blocks within the window", () => {
    const t = 1_000_000;
    expect(checkRateLimit("test-a", 2, 60_000, t).allowed).toBe(true);
    expect(checkRateLimit("test-a", 2, 60_000, t + 1).allowed).toBe(true);
    const blocked = checkRateLimit("test-a", 2, 60_000, t + 2);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("resets after the window and isolates keys", () => {
    const t = 2_000_000;
    expect(checkRateLimit("test-b", 1, 1_000, t).allowed).toBe(true);
    expect(checkRateLimit("test-c", 1, 1_000, t).allowed).toBe(true);
    expect(checkRateLimit("test-b", 1, 1_000, t + 500).allowed).toBe(false);
    expect(checkRateLimit("test-b", 1, 1_000, t + 1_001).allowed).toBe(true);
  });
});
