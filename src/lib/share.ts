/**
 * Shareable score/resume snapshot (Tier 2).
 *
 * A share link publishes an immutable snapshot the user explicitly
 * created — never a live window into their account. The token is shown
 * once; only its SHA-256 hash is stored server-side, and the owner can
 * revoke the link at any time. Profile links appear only when the user
 * opted in (`shareProfileLinks`), resume text only when they ticked it
 * for that link. Scores are practice-simulation results and are labelled
 * as such wherever they render.
 */
import { normalizeProfileLink, type ProfileLinkKind } from "./profile-links";
import type { ProgressState } from "./progress";

export type ShareSnapshot = {
  name: string;
  /** City, state — never street address, phone, or email. */
  location: string;
  bestScore: number | null;
  bestScoreRole: string;
  applicationsScored: number;
  strengths: string[];
  /** Present only when the user included their resume for this link. */
  resume: string;
  /** Present only when the user opted in to showing profile links. */
  links: Partial<Record<ProfileLinkKind, string>>;
};

export const SHARE_CAPS = {
  name: 160,
  location: 120,
  role: 200,
  strengths: 6,
  strength: 300,
  resume: 8000,
} as const;

export function buildShareSnapshot(
  state: ProgressState,
  options: { includeResume: boolean },
): ShareSnapshot {
  const scored = state.applications.filter((application) => application.evaluation);
  const best = scored.reduce<(typeof scored)[number] | null>(
    (current, application) =>
      !current || (application.evaluation?.score ?? -1) > (current.evaluation?.score ?? -1)
        ? application
        : current,
    null,
  );
  const links: ShareSnapshot["links"] = {};
  if (state.shareProfileLinks) {
    const candidates: [ProfileLinkKind, string][] = [
      ["linkedin", state.linkedinUrl],
      ["indeed", state.indeedUrl],
      ["handshake", state.handshakeUrl],
      ["portfolio", state.portfolioUrl],
    ];
    for (const [kind, raw] of candidates) {
      const url = normalizeProfileLink(kind, raw);
      if (url) links[kind] = url;
    }
  }
  return {
    name: state.name.trim().slice(0, SHARE_CAPS.name),
    location: [state.city.trim(), state.state.trim()]
      .filter(Boolean)
      .join(", ")
      .slice(0, SHARE_CAPS.location),
    bestScore: best?.evaluation
      ? Math.max(0, Math.min(100, Math.round(best.evaluation.score)))
      : null,
    bestScoreRole: (best?.jobSnapshot?.title ?? "").slice(0, SHARE_CAPS.role),
    applicationsScored: scored.length,
    strengths: (best?.evaluation?.strengths ?? [])
      .filter((strength) => typeof strength === "string" && strength.trim())
      .slice(0, SHARE_CAPS.strengths)
      .map((strength) => strength.trim().slice(0, SHARE_CAPS.strength)),
    resume: options.includeResume ? state.resume.trim().slice(0, SHARE_CAPS.resume) : "",
    links,
  };
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * Re-validate a snapshot arriving at the server (or read back from the
 * database): caps every field, re-checks every link against the https +
 * brand-host rules, and drops anything unexpected. The client is never
 * trusted to have sanitized.
 */
export function sanitizeShareSnapshot(raw: unknown): ShareSnapshot {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawLinks =
    record["links"] && typeof record["links"] === "object"
      ? (record["links"] as Record<string, unknown>)
      : {};
  const links: ShareSnapshot["links"] = {};
  for (const kind of ["linkedin", "indeed", "handshake", "portfolio"] as ProfileLinkKind[]) {
    const url = normalizeProfileLink(
      kind,
      typeof rawLinks[kind] === "string" ? (rawLinks[kind] as string) : "",
    );
    if (url) links[kind] = url;
  }
  const bestScoreRaw = record["bestScore"];
  const applicationsRaw = record["applicationsScored"];
  return {
    name: str(record["name"], SHARE_CAPS.name),
    location: str(record["location"], SHARE_CAPS.location),
    bestScore:
      typeof bestScoreRaw === "number" && Number.isFinite(bestScoreRaw)
        ? Math.max(0, Math.min(100, Math.round(bestScoreRaw)))
        : null,
    bestScoreRole: str(record["bestScoreRole"], SHARE_CAPS.role),
    applicationsScored:
      typeof applicationsRaw === "number" && Number.isFinite(applicationsRaw)
        ? Math.max(0, Math.min(10000, Math.floor(applicationsRaw)))
        : 0,
    strengths: Array.isArray(record["strengths"])
      ? (record["strengths"] as unknown[])
          .filter(
            (strength): strength is string =>
              typeof strength === "string" && Boolean(strength.trim()),
          )
          .slice(0, SHARE_CAPS.strengths)
          .map((strength) => strength.trim().slice(0, SHARE_CAPS.strength))
      : [],
    resume:
      typeof record["resume"] === "string" ? record["resume"].slice(0, SHARE_CAPS.resume) : "",
    links,
  };
}

/** Share tokens are 32 random bytes, base64url — 43 chars, no padding. */
export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isShareToken(value: string | null | undefined): value is string {
  return typeof value === "string" && SHARE_TOKEN_PATTERN.test(value);
}
