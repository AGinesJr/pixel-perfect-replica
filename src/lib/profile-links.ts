/**
 * Profile link fields (Tier 2): user-pasted LinkedIn / Indeed / Handshake /
 * portfolio URLs. Connectivity by reference only — we never fetch these
 * URLs, scrape them, or imply affiliation with the named services.
 *
 * Scheme allowlist is https-only. Named services must also sit on that
 * service's own host, so a lookalike or unrelated URL cannot be displayed
 * on a public share page as if it were the user's LinkedIn/Indeed/
 * Handshake profile. Portfolio links may be any public https host.
 */

export type ProfileLinkKind = "linkedin" | "indeed" | "handshake" | "portfolio";

export const PROFILE_LINK_LABELS: Record<ProfileLinkKind, string> = {
  linkedin: "LinkedIn",
  indeed: "Indeed",
  handshake: "Handshake",
  portfolio: "Portfolio",
};

const MAX_LINK_LENGTH = 500;

function isIpLiteral(hostname: string): boolean {
  if (hostname.startsWith("[") || hostname.includes(":")) return true;
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

/**
 * True when `hostname` is `<brand>.<tld>` or `<brand>.<co|com|org|net|ac>.<cc>`
 * with at most one subdomain label in front — `www.linkedin.com` and
 * `ca.indeed.com` match; `evillinkedin.com` and `linkedin.com.evil.example`
 * do not.
 */
export function isBrandHost(hostname: string, brand: string): boolean {
  const labels = hostname.toLowerCase().split(".");
  const idx = labels.indexOf(brand);
  if (idx === -1 || idx > 1) return false;
  const suffix = labels.slice(idx + 1);
  if (suffix.length === 1) return /^[a-z]{2,}$/.test(suffix[0] ?? "");
  if (suffix.length === 2) {
    return (
      ["co", "com", "org", "net", "ac"].includes(suffix[0] ?? "") &&
      /^[a-z]{2}$/.test(suffix[1] ?? "")
    );
  }
  return false;
}

function hostMatchesKind(kind: ProfileLinkKind, hostname: string): boolean {
  switch (kind) {
    case "linkedin":
      return isBrandHost(hostname, "linkedin");
    case "indeed":
      return isBrandHost(hostname, "indeed");
    case "handshake":
      return isBrandHost(hostname, "joinhandshake") || isBrandHost(hostname, "handshake");
    case "portfolio":
      return true;
  }
}

/**
 * Parse `raw` as a safe public https URL, or return null. Rejects other
 * schemes (`javascript:`, `data:`, `http:`, …), embedded credentials,
 * localhost / `.local` / IP-literal hosts, and over-long input. Fragments
 * and `utm_*` tracking params are stripped.
 */
export function safeHttpsUrl(
  raw: string | null | undefined,
  maxLength: number = MAX_LINK_LENGTH,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const hostname = url.hostname.toLowerCase();
  if (!hostname || !hostname.includes(".")) return null;
  if (hostname === "localhost" || hostname.endsWith(".local")) return null;
  if (isIpLiteral(hostname)) return null;
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith("utm_")) url.searchParams.delete(key);
  }
  return url.toString();
}

export type ProfileLinkResult = { ok: true; url: string } | { ok: false; error: string };

/**
 * Validate one profile link field. Empty input is valid and normalizes to
 * "" (field cleared). Non-empty input must be https and, for the named
 * services, on that service's host.
 */
export function validateProfileLink(
  kind: ProfileLinkKind,
  raw: string | null | undefined,
): ProfileLinkResult {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return { ok: true, url: "" };
  const url = safeHttpsUrl(trimmed);
  if (!url) {
    return {
      ok: false,
      error: `${PROFILE_LINK_LABELS[kind]} link must be a full https:// URL.`,
    };
  }
  if (!hostMatchesKind(kind, new URL(url).hostname)) {
    return {
      ok: false,
      error: `${PROFILE_LINK_LABELS[kind]} link must be on ${PROFILE_LINK_LABELS[kind]}'s own site.`,
    };
  }
  return { ok: true, url };
}

/** Normalized URL for storage/display, or "" when empty/invalid. */
export function normalizeProfileLink(
  kind: ProfileLinkKind,
  raw: string | null | undefined,
): string {
  const result = validateProfileLink(kind, raw);
  return result.ok ? result.url : "";
}
