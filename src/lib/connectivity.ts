/**
 * Connectivity helpers for Tier 1 items 1.13 (Continue on Indeed deep
 * links, plain text) and 1.15 (paste-a-job-URL tracker).
 *
 * Everything here is a pure string function. In particular
 * {@link parsePastedJobUrl} only parses the pasted string with the URL
 * constructor — it NEVER fetches the URL, follows redirects, or reads the
 * page. Guessed titles/companies come from the URL slug alone and are
 * labelled as guesses so the UI can let the user correct them.
 *
 * Badgester (Workforce Prep) has no Indeed integration, API key, or
 * partnership: these are ordinary outbound links a user could type
 * themselves, rendered as plain text links (no Indeed logo/branding).
 */

/** Plain-text disclaimer to render next to any Indeed deep link. */
export const INDEED_DISCLAIMER =
  "Badgester (Workforce Prep) is not affiliated with or endorsed by Indeed. " +
  "Links open Indeed in a new tab; listings and applications are handled by Indeed.";

/** Indeed's `jt` job-type filter values. */
export type IndeedJobType =
  | "fulltime"
  | "parttime"
  | "contract"
  | "temporary"
  | "internship";

export type IndeedSearchInput = {
  /** Free-text keywords / job title. Empty/whitespace is omitted. */
  query?: string | null | undefined;
  /** City, state, ZIP, or "Remote". Empty/whitespace is omitted. */
  location?: string | null | undefined;
  /** When true, adds Indeed's remote-work filter. */
  remote?: boolean | undefined;
  /**
   * Job-type filter. Accepts the canonical {@link IndeedJobType} values
   * plus common spellings ("full-time", "Full Time", "temp", "intern");
   * anything unrecognised is omitted rather than passed through.
   */
  jobType?: IndeedJobType | string | null | undefined;
  /**
   * "Posted within N days". Indeed only supports 1/3/7/14-day buckets
   * (`fromage`), so the value is snapped up to the next bucket and capped
   * at 14. Non-positive or non-finite values are omitted.
   */
  recencyDays?: number | null | undefined;
};

/**
 * Indeed's remote-work attribute id, as used by its own search UI in the
 * `remotejob` query parameter.
 */
const INDEED_REMOTEJOB_ID = "032b3046-06a3-4876-8dfd-474eb5e7ed11";

const JOB_TYPE_ALIASES: Record<string, IndeedJobType> = {
  fulltime: "fulltime",
  "full-time": "fulltime",
  "full time": "fulltime",
  ft: "fulltime",
  parttime: "parttime",
  "part-time": "parttime",
  "part time": "parttime",
  pt: "parttime",
  contract: "contract",
  contractor: "contract",
  temporary: "temporary",
  temp: "temporary",
  internship: "internship",
  intern: "internship",
};

function normalizeJobType(value: string | null | undefined): IndeedJobType | null {
  if (!value) return null;
  const key = value.trim().toLowerCase().replace(/_/g, "-");
  return JOB_TYPE_ALIASES[key] ?? JOB_TYPE_ALIASES[key.replace(/-/g, " ")] ?? null;
}

function recencyBucket(days: number | null | undefined): number | null {
  if (days == null || !Number.isFinite(days) || days <= 0) return null;
  for (const bucket of [1, 3, 7, 14]) {
    if (days <= bucket) return bucket;
  }
  return 14;
}

/**
 * Build an Indeed job-search deep link:
 * `https://www.indeed.com/jobs?q=<query>&l=<location>` plus optional
 * `jt`, `fromage`, and remote filters. Values are encoded with
 * URLSearchParams, so `&`, `#`, `+`, quotes, etc. in user text cannot
 * break out into extra parameters. Empty fields are omitted entirely.
 */
export function buildIndeedSearchUrl(input: IndeedSearchInput = {}): string {
  const params = new URLSearchParams();
  const query = input.query?.trim();
  if (query) params.set("q", query);
  const location = input.location?.trim();
  if (location) params.set("l", location);
  const jobType = normalizeJobType(input.jobType);
  if (jobType) params.set("jt", jobType);
  const fromage = recencyBucket(input.recencyDays);
  if (fromage) params.set("fromage", String(fromage));
  if (input.remote) params.set("remotejob", INDEED_REMOTEJOB_ID);
  const qs = params.toString();
  return qs ? `https://www.indeed.com/jobs?${qs}` : "https://www.indeed.com/jobs";
}

/**
 * Slugify a company name the way Indeed company pages do
 * ("The Home Depot" -> "The-Home-Depot"). Case is preserved, accents are
 * folded, punctuation is dropped, and runs of separators collapse to one
 * hyphen.
 */
export function indeedCompanySlug(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // strip combining diacritics
    .replace(/['’]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

/**
 * Build an Indeed company-page deep link: `https://www.indeed.com/cmp/<slug>`.
 * A name with no slug-able characters returns the company index URL
 * (`https://www.indeed.com/cmp`) rather than a malformed link.
 */
export function buildIndeedCompanyUrl(name: string): string {
  const slug = indeedCompanySlug(name ?? "");
  return slug ? `https://www.indeed.com/cmp/${slug}` : "https://www.indeed.com/cmp";
}

/* ------------------------------------------------------------------ */
/* Paste-a-job-URL parsing (parse-only, never fetches)                 */
/* ------------------------------------------------------------------ */

export type PastedJobSource = "indeed" | "linkedin" | "handshake" | "other";

export type PastedJobUrl = {
  /** Cleaned URL: tracking params and fragment stripped, credentials rejected. */
  url: string;
  source: PastedJobSource;
  /** Best-effort title from the URL slug, or null when the URL carries none. */
  titleGuess: string | null;
  /** Best-effort company from the URL slug/host, or null. */
  companyGuess: string | null;
  /** Indeed job key (`jk`/`vjk` param) when present, else null. */
  indeedJobKey: string | null;
};

const MAX_PASTED_LENGTH = 4096;

/** Tracking params stripped from every pasted URL. */
const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "igshid",
  "mc_cid",
  "mc_eid",
  "_hsenc",
  "_hsmi",
]);

/** Extra per-source tracking params (the job-identifying params are kept). */
const SOURCE_TRACKING_PARAMS: Record<PastedJobSource, Set<string>> = {
  indeed: new Set([
    "from",
    "tk",
    "advn",
    "sjdu",
    "xkcb",
    "vjfrom",
    "mvj",
    "jobsearchtk",
    "spon",
    "adid",
    "pub",
    "alid",
    "indeedapply",
    "apply",
    "vjs",
    "dup",
  ]),
  linkedin: new Set(["trk", "refid", "trackingid", "position", "pagenum", "originalsubdomain", "lipi", "midtoken", "midsig", "eid"]),
  handshake: new Set(["ref", "source"]),
  other: new Set(),
};

/**
 * True when `hostname` is `<brand>.<tld>` or `<brand>.<co|com|org|net|ac>.<cc>`
 * with at most one subdomain label in front — so `ca.indeed.com` and
 * `indeed.co.uk` match, but `evilindeed.com` and `indeed.com.evil.com`
 * do not.
 */
function isBrandHost(hostname: string, brand: string): boolean {
  const labels = hostname.split(".");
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

function detectSource(hostname: string): PastedJobSource {
  if (isBrandHost(hostname, "indeed")) return "indeed";
  if (isBrandHost(hostname, "linkedin")) return "linkedin";
  if (isBrandHost(hostname, "joinhandshake")) return "handshake";
  return "other";
}

function isIpLiteral(hostname: string): boolean {
  if (hostname.startsWith("[") || hostname.includes(":")) return true; // IPv6
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

const ACRONYMS = new Set([
  "ai", "api", "aws", "ceo", "cna", "cfo", "coo", "cto", "hr", "it", "lpn",
  "ml", "qa", "rn", "sql", "ui", "ux", "vp",
]);

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** "senior-rn-analyst" -> "Senior RN Analyst". */
function slugToTitle(slug: string): string | null {
  const words = safeDecode(slug)
    .replace(/[_+]+/g, "-")
    .split("-")
    .map((w) => w.trim())
    .filter(Boolean);
  if (words.length === 0) return null;
  const titled = words.map((word) => {
    const lower = word.toLowerCase();
    if (ACRONYMS.has(lower)) return lower.toUpperCase();
    if (/^\d+$/.test(word)) return word;
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
  const title = titled.join(" ").trim();
  return title || null;
}

/** Drop trailing id-like tokens ("-1234567", "-a1b2c3d4e5") from a slug. */
function stripTrailingIdTokens(slug: string): string {
  const tokens = slug.split("-").filter(Boolean);
  while (tokens.length > 1) {
    const last = tokens[tokens.length - 1] ?? "";
    const isNumericId = /^\d{3,}$/.test(last);
    const isHexId = /^[0-9a-f]{6,}$/i.test(last) && /\d/.test(last) && /[a-f]/i.test(last);
    if (!isNumericId && !isHexId) break;
    tokens.pop();
  }
  return tokens.join("-");
}

function isSlugLike(segment: string | undefined): segment is string {
  if (!segment) return false;
  if (/^\d+$/.test(segment)) return false; // bare numeric id
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) {
    return false; // UUID
  }
  return /[a-z]/i.test(segment);
}

const GENERIC_SEGMENTS = new Set([
  "www", "en", "en-us", "en-gb", "us", "jobs", "job", "careers", "career",
  "positions", "position", "openings", "posting", "postings", "apply",
  "search", "results", "view", "detail", "details", "opportunities",
  "vacancies", "listing", "listings", "board", "boards", "embed",
]);

const TITLE_MARKERS = new Set([
  "jobs", "job", "careers", "career", "positions", "position", "openings",
  "posting", "postings", "vacancies", "opportunities",
]);

type Guesses = { titleGuess: string | null; companyGuess: string | null };

function indeedGuesses(segments: string[]): Guesses {
  // /cmp/<Company-Slug>/jobs/<Title-Slug>-<hash>
  if ((segments[0] ?? "").toLowerCase() === "cmp" && segments[1]) {
    const companyGuess = slugToTitle(segments[1]);
    let titleGuess: string | null = null;
    const jobsIdx = segments.findIndex((s) => s.toLowerCase() === "jobs");
    const titleSlug = jobsIdx >= 0 ? segments[jobsIdx + 1] : undefined;
    if (isSlugLike(titleSlug)) titleGuess = slugToTitle(stripTrailingIdTokens(titleSlug));
    return { titleGuess, companyGuess };
  }
  // /viewjob?jk=… and /rc/clk?jk=… carry no title/company in the URL.
  return { titleGuess: null, companyGuess: null };
}

function linkedinGuesses(segments: string[]): Guesses {
  const lower = segments.map((s) => s.toLowerCase());
  // /company/<company-slug>/…
  if (lower[0] === "company" && isSlugLike(segments[1])) {
    return { titleGuess: null, companyGuess: slugToTitle(stripTrailingIdTokens(segments[1])) };
  }
  // /jobs/view/<title-slug>-at-<company-slug>-<numeric-id>
  const viewIdx = lower.findIndex((s, i) => s === "view" && lower[i - 1] === "jobs");
  const slug = viewIdx >= 0 ? segments[viewIdx + 1] : undefined;
  if (!isSlugLike(slug)) return { titleGuess: null, companyGuess: null };
  const cleaned = stripTrailingIdTokens(slug);
  const atIdx = cleaned.toLowerCase().lastIndexOf("-at-");
  if (atIdx > 0) {
    return {
      titleGuess: slugToTitle(cleaned.slice(0, atIdx)),
      companyGuess: slugToTitle(cleaned.slice(atIdx + 4)),
    };
  }
  return { titleGuess: slugToTitle(cleaned), companyGuess: null };
}

function genericGuesses(hostname: string, segments: string[]): Guesses {
  const lower = segments.map((s) => s.toLowerCase());
  const hostLabels = hostname.split(".");

  // Known ATS shapes first — the company is a path segment or subdomain,
  // and the job segment is usually an opaque id (no title to guess).
  const atsCompanySegmentHosts = ["greenhouse.io", "lever.co", "ashbyhq.com", "workable.com"];
  if (atsCompanySegmentHosts.some((h) => hostname === h || hostname.endsWith(`.${h}`))) {
    const first = segments[0];
    const companyGuess =
      isSlugLike(first) && !GENERIC_SEGMENTS.has(lower[0] ?? "")
        ? slugToTitle(first)
        : null;
    // Greenhouse/Lever sometimes use /<company>/jobs/<id> or /<company>/<uuid>;
    // only guess a title if a real slug follows a title marker.
    const markerIdx = lower.findIndex((s) => TITLE_MARKERS.has(s));
    const titleSlug = markerIdx >= 0 ? segments[markerIdx + 1] : undefined;
    const titleGuess = isSlugLike(titleSlug)
      ? slugToTitle(stripTrailingIdTokens(titleSlug))
      : null;
    return { titleGuess, companyGuess };
  }
  if (hostname.endsWith("smartrecruiters.com")) {
    // /<Company>/<numeric-id>-<title-slug>
    const companyGuess = isSlugLike(segments[0]) ? slugToTitle(segments[0]) : null;
    let titleGuess: string | null = null;
    if (isSlugLike(segments[1])) {
      const withoutId = (segments[1] ?? "").replace(/^\d+-/, "");
      titleGuess = slugToTitle(stripTrailingIdTokens(withoutId));
    }
    return { titleGuess, companyGuess };
  }
  if (hostname.endsWith("myworkdayjobs.com")) {
    // <company>.wdN.myworkdayjobs.com/<locale>/<site>/job/<location>/<Title>_R123
    const companyGuess = hostLabels[0] ? slugToTitle(hostLabels[0]) : null;
    const last = segments[segments.length - 1];
    let titleGuess: string | null = null;
    if (isSlugLike(last) && lower.includes("job")) {
      titleGuess = slugToTitle(stripTrailingIdTokens((last ?? "").split("_")[0] ?? ""));
    }
    return { titleGuess, companyGuess };
  }
  if (hostname.endsWith("icims.com")) {
    // <company>.icims.com/jobs/<id>/<title-slug>/job
    const companyGuess = hostLabels[0] ? slugToTitle(hostLabels[0]) : null;
    const jobsIdx = lower.indexOf("jobs");
    const titleSlug = jobsIdx >= 0 ? segments[jobsIdx + 2] : undefined;
    const titleGuess = isSlugLike(titleSlug)
      ? slugToTitle(stripTrailingIdTokens(titleSlug))
      : null;
    return { titleGuess, companyGuess };
  }

  // Generic board: /<company>/jobs/<title-slug>, /careers/<title-slug>, …
  let titleGuess: string | null = null;
  let companyGuess: string | null = null;
  const markerIdx = lower.findIndex((s) => TITLE_MARKERS.has(s));
  if (markerIdx >= 0) {
    const titleSlug = segments[markerIdx + 1];
    if (isSlugLike(titleSlug) && !GENERIC_SEGMENTS.has((titleSlug ?? "").toLowerCase())) {
      titleGuess = slugToTitle(stripTrailingIdTokens(titleSlug));
    }
    const before = segments[markerIdx - 1];
    if (markerIdx > 0 && isSlugLike(before) && !GENERIC_SEGMENTS.has(lower[markerIdx - 1] ?? "")) {
      companyGuess = slugToTitle(before);
    }
  } else {
    const last = segments[segments.length - 1];
    if (isSlugLike(last) && last.includes("-") && !GENERIC_SEGMENTS.has(lower[lower.length - 1] ?? "")) {
      titleGuess = slugToTitle(stripTrailingIdTokens(last));
    }
  }
  // careers.<company>.com / jobs.<company>.io style hosts.
  if (!companyGuess && hostLabels.length >= 3) {
    const [sub, registrable] = hostLabels;
    if (
      sub &&
      registrable &&
      ["careers", "jobs", "apply", "work", "hiring"].includes(sub) &&
      !GENERIC_SEGMENTS.has(registrable)
    ) {
      companyGuess = slugToTitle(registrable);
    }
  }
  return { titleGuess, companyGuess };
}

function extractCandidate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/\s/.test(trimmed)) return trimmed;
  // Pasted with surrounding text ("check this out https://…"): take the
  // first http(s) token and trim sentence punctuation stuck to its end.
  const match = trimmed.match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  let candidate = match[0].replace(/[.,;:!?]+$/, "");
  for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]] as const) {
    while (candidate.endsWith(close) && !candidate.includes(open)) {
      candidate = candidate.slice(0, -1);
    }
  }
  return candidate || null;
}

/**
 * Parse a pasted job-posting URL into a tracker-ready record.
 *
 * Parse-only: this never fetches the URL. Returns null for anything that
 * is not a plausible public http(s) job link — empty/garbage text,
 * non-http(s) schemes (`javascript:`, `data:`, `file:`, …), URLs with
 * embedded credentials (`https://user:pass@host/…`), localhost / `.local`
 * hosts, and IP-literal hosts.
 */
export function parsePastedJobUrl(raw: string): PastedJobUrl | null {
  if (typeof raw !== "string" || raw.length > MAX_PASTED_LENGTH) return null;
  const trimmedLower = raw.trim().toLowerCase();
  if (/^(javascript|data|vbscript|file|blob):/.test(trimmedLower)) return null;

  const candidate = extractCandidate(raw);
  if (!candidate) return null;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const hostname = url.hostname.toLowerCase();
  if (!hostname || !hostname.includes(".")) return null;
  if (hostname === "localhost" || hostname.endsWith(".local")) return null;
  if (isIpLiteral(hostname)) return null;

  const source = detectSource(hostname);
  const segments = url.pathname.split("/").filter(Boolean).map(safeDecode);

  const indeedJobKey =
    source === "indeed"
      ? url.searchParams.get("jk") ?? url.searchParams.get("vjk")
      : null;

  // Clean the URL: drop fragment + tracking params, keep identifying ones.
  url.hash = "";
  const strip = SOURCE_TRACKING_PARAMS[source];
  for (const key of [...url.searchParams.keys()]) {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith("utm_") || TRACKING_PARAMS.has(lowerKey) || strip.has(lowerKey)) {
      url.searchParams.delete(key);
    }
  }
  // Canonicalise Indeed job links to /viewjob?jk=… (drops the long
  // tracking tail Indeed appends to /rc/clk and /pagead/clk links).
  if (source === "indeed" && indeedJobKey && url.searchParams.has("jk")) {
    const path = url.pathname.toLowerCase();
    if (path.includes("clk") || path === "/viewjob" || path === "/viewjob/") {
      url.pathname = "/viewjob";
      url.search = "";
      url.searchParams.set("jk", indeedJobKey);
    }
  }

  const guesses =
    source === "indeed"
      ? indeedGuesses(segments)
      : source === "linkedin"
        ? linkedinGuesses(segments)
        : source === "handshake"
          ? // Handshake posting URLs are numeric ids (/jobs/123, /stu/jobs/123);
            // the subdomain is the school, not the employer — guess nothing.
            { titleGuess: null, companyGuess: null }
          : genericGuesses(hostname, segments);

  return {
    url: url.toString(),
    source,
    titleGuess: guesses.titleGuess,
    companyGuess: guesses.companyGuess,
    indeedJobKey: indeedJobKey || null,
  };
}
