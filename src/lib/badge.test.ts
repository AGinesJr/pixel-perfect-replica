import { describe, expect, it } from "vitest";
import {
  BADGE_INDUSTRY_THRESHOLD,
  badgeExpiry,
  badgeStatus,
  computeBadgeScores,
  generateBadgeSlug,
  isBadgeSlug,
  linkedInAutofillUrl,
  linkedInFields,
  type BadgeRecord,
} from "@/lib/badge";
import type { Application } from "@/lib/progress";

function app(id: string, industry: string, evaluation?: number, interview?: number): Application {
  return {
    id,
    jobId: id,
    submittedAt: "2026-12-01T00:00:00.000Z",
    resume: "",
    coverLetter: "",
    ...(evaluation !== undefined
      ? {
          evaluation: {
            decision: "interview" as const,
            score: evaluation,
            summary: "",
            strengths: [],
            gaps: [],
            criteria: [],
          },
        }
      : {}),
    ...(interview !== undefined
      ? {
          interview: {
            overall: interview,
            summary: "",
            scores: [],
            improvements: [],
          },
        }
      : {}),
    jobSnapshot: { industry } as unknown as NonNullable<Application["jobSnapshot"]>,
  };
}

const industryFor = (application: Application) => application.jobSnapshot?.industry;

describe("computeBadgeScores threshold logic", () => {
  it("lists EVERY industry at or above the threshold, best first", () => {
    const scores = computeBadgeScores(
      [
        app("a", "Healthcare", 90),
        app("b", "Technology", 80),
        app("c", "Finance", 70),
        app("d", "Retail", 69),
      ],
      industryFor,
    );
    expect(BADGE_INDUSTRY_THRESHOLD).toBe(70);
    expect(scores.industryScores.map((entry) => entry.industry)).toEqual([
      "Healthcare",
      "Technology",
      "Finance",
    ]);
    expect(scores.eligible).toBe(true);
    expect(scores.generalScore).toBe(77);
  });

  it("is not eligible when no industry reaches the threshold", () => {
    const scores = computeBadgeScores(
      [app("a", "Healthcare", 69), app("b", "Retail", 40)],
      industryFor,
    );
    expect(scores.industryScores).toEqual([]);
    expect(scores.eligible).toBe(false);
    expect(scores.allIndustryScores).toHaveLength(2);
  });

  it("blends evaluation + interview and averages per industry", () => {
    const scores = computeBadgeScores(
      [app("a", "Healthcare", 60, 100), app("b", "Healthcare", 80)],
      industryFor,
    );
    // Blended: 80 and 80 -> industry 80, general 80.
    expect(scores.industryScores).toEqual([{ industry: "Healthcare", score: 80, attempts: 2 }]);
    expect(scores.generalScore).toBe(80);
  });

  it("shows a below-threshold general score as-is when an industry qualifies", () => {
    const scores = computeBadgeScores(
      [app("a", "Healthcare", 95), app("b", "Retail", 10), app("c", "Retail", 10)],
      industryFor,
    );
    expect(scores.eligible).toBe(true);
    expect(scores.generalScore).toBe(38);
  });

  it("ignores unscored applications and clamps out-of-range scores", () => {
    const scores = computeBadgeScores(
      [app("a", "Healthcare"), app("b", "Healthcare", 150), app("c", "Retail", -20)],
      industryFor,
    );
    expect(scores.scoredAttempts).toBe(2);
    expect(scores.industryScores).toEqual([{ industry: "Healthcare", score: 100, attempts: 1 }]);
  });

  it("counts unresolvable industries toward general only", () => {
    const orphan = app("a", "Healthcare", 100);
    delete orphan.jobSnapshot;
    const scores = computeBadgeScores([orphan], () => null);
    expect(scores.generalScore).toBe(100);
    expect(scores.eligible).toBe(false);
  });
});

describe("badge lifecycle", () => {
  it("expires 12 calendar months after issue", () => {
    expect(badgeExpiry(new Date("2026-12-12T10:00:00.000Z")).toISOString()).toBe(
      "2027-12-12T10:00:00.000Z",
    );
  });

  it("derives status with revocation taking precedence", () => {
    const base = {
      isPublished: true,
      expiresAt: "2027-12-12T00:00:00.000Z",
      revokedAt: null,
    };
    const now = new Date("2026-12-12T00:00:00.000Z");
    expect(badgeStatus(base, now)).toBe("active");
    expect(badgeStatus({ ...base, isPublished: false }, now)).toBe("unpublished");
    expect(badgeStatus(base, new Date("2028-01-01T00:00:00.000Z"))).toBe("expired");
    expect(badgeStatus({ ...base, revokedAt: "2026-12-13T00:00:00.000Z" }, now)).toBe("revoked");
  });

  it("generates unguessable base64url slugs", () => {
    const slug = generateBadgeSlug((length) => new Uint8Array(length).fill(7));
    expect(slug).toHaveLength(22);
    expect(isBadgeSlug(slug)).toBe(true);
    expect(isBadgeSlug("short")).toBe(false);
    expect(isBadgeSlug("has/slash/in/it/xxxx")).toBe(false);
  });
});

const badge: BadgeRecord = {
  id: "00000000-0000-0000-0000-000000000001",
  slug: "abcdefghijklmnopqrstuv",
  displayName: "Test Holder",
  generalScore: 82,
  industryScores: [{ industry: "Healthcare", score: 90, attempts: 2 }],
  threshold: 70,
  isPublished: true,
  issuedAt: "2026-12-12T00:00:00.000Z",
  expiresAt: "2027-12-12T00:00:00.000Z",
  revokedAt: null,
  statusListIndex: 3,
  vc: null,
  vcJwt: null,
};

describe("LinkedIn flow", () => {
  it("produces exact Licenses & certifications field values", () => {
    const fields = linkedInFields(badge, "https://example.app/verify/abcdefghijklmnopqrstuv");
    expect(fields).toContainEqual({
      label: "Issuing organization",
      value: "Badgester — Workforce Prep",
    });
    expect(fields).toContainEqual({ label: "Issue date", value: "December 2026" });
    expect(fields).toContainEqual({ label: "Expiration date", value: "December 2027" });
    expect(fields).toContainEqual({ label: "Credential ID", value: badge.slug });
  });

  it("builds the corroborated autofill URL pattern", () => {
    const url = new URL(
      linkedInAutofillUrl(badge, "https://example.app/verify/abcdefghijklmnopqrstuv"),
    );
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/profile/add");
    expect(url.searchParams.get("startTask")).toBe("CERTIFICATION_NAME");
    expect(url.searchParams.get("certId")).toBe(badge.slug);
    expect(url.searchParams.get("issueYear")).toBe("2026");
    expect(url.searchParams.get("expirationMonth")).toBe("12");
  });
});
