import { describe, expect, it } from "vitest";
import { hasNextPage, liveJobBadge } from "./live-jobs";

describe("liveJobBadge", () => {
  it("only badges the federal source as Federal government", () => {
    expect(liveJobBadge({ source: "USAJOBS", isRemote: false })).toBe("Federal government");
    expect(liveJobBadge({ source: "Adzuna", isRemote: false })).toBe("On-site / hybrid");
    expect(liveJobBadge({ source: "JSearch", isRemote: false })).toBe("On-site / hybrid");
    expect(liveJobBadge({ source: "Himalayas", isRemote: true })).toBe("Remote · US eligible");
    expect(liveJobBadge({ source: "Adzuna", isRemote: true })).toBe("Remote · US eligible");
  });
});

describe("hasNextPage", () => {
  it("disables Next at the last page / while loading / when empty", () => {
    expect(hasNextPage({ page: 1, jobCount: 25, hasMore: true })).toBe(true);
    expect(hasNextPage({ page: 3, jobCount: 25, hasMore: false })).toBe(false);
    expect(hasNextPage({ page: 1, jobCount: 0, hasMore: true })).toBe(false);
    expect(hasNextPage({ page: 1, jobCount: 25, hasMore: true, loading: true })).toBe(false);
    expect(hasNextPage({ page: 20, jobCount: 25, hasMore: true })).toBe(false);
  });
});
