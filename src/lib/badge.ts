import { BRAND_FULL, BRAND_NAME } from "@/lib/brand";
import type { Application } from "@/lib/progress";

/**
 * Badgester badge v1 (Tier 2).
 *
 * One badge per publication: a general score on top plus EVERY industry
 * score at or above the threshold underneath — never just the best industry,
 * so a recruiter sees the industry score relevant to their role.
 *
 * Score derivation (documented, deterministic):
 * - Each scored practice application contributes one blended score: the mean
 *   of its application evaluation score and interview overall score when both
 *   exist, otherwise whichever exists. Scores are clamped to 0–100.
 * - An industry score is the mean of blended scores for applications in that
 *   industry, rounded to a whole number.
 * - The general score is the mean of all blended scores, rounded.
 * - Industries scoring >= BADGE_INDUSTRY_THRESHOLD (70) are listed on the
 *   badge. A badge is publishable only when at least one industry clears the
 *   threshold; the general score is always shown as-is, even below 70.
 * - Badges expire 12 calendar months after issue and can be revoked by the
 *   owner at any time. Expiry/revocation are shown on the public page.
 */
export const BADGE_INDUSTRY_THRESHOLD = 70;
export const BADGE_VALIDITY_MONTHS = 12;
export const BADGE_NAME = `${BRAND_NAME} Workforce Readiness Badge`;
export const BADGE_ISSUER_NAME = BRAND_FULL;
export const BADGE_DISCLAIMER =
  "This badge reflects scores from Badgester practice applications and mock interviews. " +
  "It is not a license, certification, or accredited credential, and it is not affiliated " +
  "with LinkedIn, any employer, school, or government agency.";

export type IndustryScore = {
  industry: string;
  score: number;
  /** Scored applications that fed this industry score. */
  attempts: number;
};

export type BadgeScores = {
  generalScore: number;
  /** Every industry at/above threshold, best first. */
  industryScores: IndustryScore[];
  /** All industries with any scored attempt, best first (owner preview). */
  allIndustryScores: IndustryScore[];
  scoredAttempts: number;
  eligible: boolean;
};

export type BadgeStatus = "active" | "expired" | "revoked" | "unpublished";

export type BadgeRecord = {
  id: string;
  slug: string;
  displayName: string;
  generalScore: number;
  industryScores: IndustryScore[];
  threshold: number;
  isPublished: boolean;
  issuedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  statusListIndex: number | null;
  /** Signed Open Badges VC (JSON) once the badge-sign function has run. */
  vc: Record<string, unknown> | null;
  /** Compact JWS (EdDSA) wrapping the VC, once signed. */
  vcJwt: string | null;
};

function clampScore(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, value));
}

export function blendedApplicationScore(application: Application): number | null {
  const parts: number[] = [];
  const evaluation = application.evaluation ? clampScore(application.evaluation.score) : null;
  if (evaluation !== null) parts.push(evaluation);
  const interview = application.interview ? clampScore(application.interview.overall) : null;
  if (interview !== null) parts.push(interview);
  if (!parts.length) return null;
  return parts.reduce((sum, part) => sum + part, 0) / parts.length;
}

/**
 * Compute badge scores from practice applications. `industryFor` resolves an
 * application's industry (job snapshot first, then the practice catalog);
 * applications whose industry cannot be resolved still count toward the
 * general score but toward no industry.
 */
export function computeBadgeScores(
  applications: Application[],
  industryFor: (application: Application) => string | null | undefined,
  threshold: number = BADGE_INDUSTRY_THRESHOLD,
): BadgeScores {
  const byIndustry = new Map<string, number[]>();
  const all: number[] = [];
  for (const application of applications) {
    const blended = blendedApplicationScore(application);
    if (blended === null) continue;
    all.push(blended);
    const industry = industryFor(application)?.trim();
    if (industry) {
      const list = byIndustry.get(industry) ?? [];
      list.push(blended);
      byIndustry.set(industry, list);
    }
  }
  const allIndustryScores: IndustryScore[] = [...byIndustry.entries()]
    .map(([industry, scores]) => ({
      industry,
      score: Math.round(scores.reduce((sum, s) => sum + s, 0) / scores.length),
      attempts: scores.length,
    }))
    .sort((a, b) => b.score - a.score || a.industry.localeCompare(b.industry));
  const industryScores = allIndustryScores.filter((entry) => entry.score >= threshold);
  return {
    generalScore: all.length ? Math.round(all.reduce((sum, s) => sum + s, 0) / all.length) : 0,
    industryScores,
    allIndustryScores,
    scoredAttempts: all.length,
    eligible: industryScores.length > 0,
  };
}

/** Issue + 12 calendar months (same day-of-month, clamped by Date semantics). */
export function badgeExpiry(issuedAt: Date): Date {
  const expiry = new Date(issuedAt);
  expiry.setMonth(expiry.getMonth() + BADGE_VALIDITY_MONTHS);
  return expiry;
}

export function badgeStatus(
  badge: Pick<BadgeRecord, "isPublished" | "expiresAt" | "revokedAt">,
  now: Date = new Date(),
): BadgeStatus {
  if (badge.revokedAt) return "revoked";
  if (!badge.isPublished) return "unpublished";
  if (Date.parse(badge.expiresAt) <= now.getTime()) return "expired";
  return "active";
}

/** Unguessable verification slug: 128 bits, base64url (22 chars). */
export function generateBadgeSlug(randomBytes?: (length: number) => Uint8Array): string {
  const bytes = randomBytes ? randomBytes(16) : crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function isBadgeSlug(value: string): boolean {
  return /^[A-Za-z0-9_-]{16,64}$/.test(value);
}

export function badgeVerifyUrl(slug: string, origin: string): string {
  return `${origin.replace(/\/$/, "")}/verify/${slug}`;
}

export type LinkedInField = { label: string; value: string };

function monthYear(iso: string): { month: number; year: number; label: string } {
  const date = new Date(iso);
  return {
    month: date.getUTCMonth() + 1,
    year: date.getUTCFullYear(),
    label: date.toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
  };
}

/**
 * Exact field values for LinkedIn's "Licenses & certifications" form
 * (Profile → Add profile section → Licenses & certifications).
 */
export function linkedInFields(badge: BadgeRecord, verifyUrl: string): LinkedInField[] {
  return [
    { label: "Name", value: BADGE_NAME },
    { label: "Issuing organization", value: BADGE_ISSUER_NAME },
    { label: "Issue date", value: monthYear(badge.issuedAt).label },
    { label: "Expiration date", value: monthYear(badge.expiresAt).label },
    { label: "Credential ID", value: badge.slug },
    { label: "Credential URL", value: verifyUrl },
  ];
}

/**
 * LinkedIn "Add to Profile" autofill URL. The parameter pattern
 * (linkedin.com/profile/add?startTask=CERTIFICATION_NAME&name=…&
 * organizationName=…&issueYear/issueMonth&expirationYear/expirationMonth&
 * certId&certUrl) is corroborated by multiple issuer integrations, but
 * LinkedIn does not guarantee autofill for every account — the copy-paste
 * fields above remain the reliable path and the UI says so.
 */
export function linkedInAutofillUrl(badge: BadgeRecord, verifyUrl: string): string {
  const issued = monthYear(badge.issuedAt);
  const expires = monthYear(badge.expiresAt);
  const params = new URLSearchParams({
    startTask: "CERTIFICATION_NAME",
    name: BADGE_NAME,
    organizationName: BADGE_ISSUER_NAME,
    issueYear: String(issued.year),
    issueMonth: String(issued.month),
    expirationYear: String(expires.year),
    expirationMonth: String(expires.month),
    certId: badge.slug,
    certUrl: verifyUrl,
  });
  return `https://www.linkedin.com/profile/add?${params.toString()}`;
}

export function formatBadgeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
