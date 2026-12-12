/**
 * Pure logic for the Badgester browser extension (Tier 3C).
 *
 * The extension is user-initiated only: the user clicks it on a job page
 * they are already viewing, it reads the visible title/company/location/
 * description/URL from that one tab (activeTab), the user reviews the
 * fields in the popup, and only then is the job POSTed to their own
 * tracker. No scraping, no bulk collection, no auto-apply, and no
 * job-board branding anywhere — it works generically on any job page.
 *
 * Everything here is a pure function shared by the server endpoints and
 * unit tests. The extension's injected extractor (extension/extractor.js)
 * mirrors the caps below because injected code cannot import modules.
 */
import { parsePastedJobUrl } from "./connectivity";

export type ExtractedJob = {
  title: string;
  company: string;
  location: string;
  description: string;
  url: string;
};

export const EXTENSION_CAPS = {
  title: 160,
  company: 160,
  location: 160,
  description: 8000,
  notesDescription: 2000,
  trackerEntries: 1000,
} as const;

/** Pairing codes live 10 minutes and are single-use (enforced server-side). */
export const PAIRING_CODE_TTL_MS = 10 * 60 * 1000;

/** Unambiguous alphabet: no 0/O, 1/I/L, so codes survive being read aloud. */
export const PAIRING_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PAIRING_CODE_LENGTH = 8;

/** Deterministic code from random bytes (caller supplies crypto randomness). */
export function pairingCodeFromBytes(bytes: Uint8Array): string {
  let raw = "";
  for (let i = 0; i < PAIRING_CODE_LENGTH; i++) {
    raw += PAIRING_ALPHABET[(bytes[i] ?? 0) % PAIRING_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** Accept "abcd efgh", "ABCD-EFGH", "abcdefgh" — return canonical or null. */
export function normalizePairingCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (compact.length !== PAIRING_CODE_LENGTH) return null;
  for (const ch of compact) if (!PAIRING_ALPHABET.includes(ch)) return null;
  return `${compact.slice(0, 4)}-${compact.slice(4)}`;
}

export function isPairingCode(raw: unknown): boolean {
  return normalizePairingCode(raw) !== null;
}

/** Extension bearer tokens: `bge_` + 43 base64url chars (32 random bytes). */
export function isExtensionToken(raw: unknown): raw is string {
  return typeof raw === "string" && /^bge_[A-Za-z0-9_-]{43}$/.test(raw);
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return (
    value
      // Strip markup: descriptions from JSON-LD are often HTML.
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      // Control chars (keep \n\t for description paragraphs, normalized below).
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, max)
      .trim()
  );
}

export type SaveJobValidation = { ok: true; job: ExtractedJob } | { ok: false; message: string };

/**
 * Validate an untrusted save-job payload from the extension. The URL must
 * pass the same public-URL rules as paste-a-job-URL (http/https only, no
 * credentials, no localhost/private hosts, length-capped).
 */
export function validateSaveJobPayload(raw: unknown): SaveJobValidation {
  if (!raw || typeof raw !== "object") return { ok: false, message: "Invalid job payload." };
  const r = raw as Record<string, unknown>;
  const title = cleanText(r["title"], EXTENSION_CAPS.title);
  if (!title) return { ok: false, message: "A job title is required." };
  const urlRaw = typeof r["url"] === "string" ? r["url"].trim() : "";
  const parsed = urlRaw ? parsePastedJobUrl(urlRaw) : null;
  if (!parsed) return { ok: false, message: "A valid public job URL is required." };
  return {
    ok: true,
    job: {
      title,
      company: cleanText(r["company"], EXTENSION_CAPS.company),
      location: cleanText(r["location"], EXTENSION_CAPS.location),
      description: cleanText(r["description"], EXTENSION_CAPS.description),
      url: parsed.url,
    },
  };
}

type JsonLdNode = Record<string, unknown>;

function asNodes(value: unknown): JsonLdNode[] {
  if (Array.isArray(value)) return value.flatMap(asNodes);
  if (value && typeof value === "object") {
    const node = value as JsonLdNode;
    const graph = node["@graph"];
    return [node, ...(graph ? asNodes(graph) : [])];
  }
  return [];
}

function locationFromJobPosting(node: JsonLdNode): string {
  const loc = node["jobLocation"];
  const first = Array.isArray(loc) ? loc[0] : loc;
  if (typeof first === "string") return cleanText(first, EXTENSION_CAPS.location);
  if (first && typeof first === "object") {
    const address = (first as JsonLdNode)["address"];
    if (typeof address === "string") return cleanText(address, EXTENSION_CAPS.location);
    if (address && typeof address === "object") {
      const a = address as JsonLdNode;
      const parts = [a["addressLocality"], a["addressRegion"], a["addressCountry"]]
        .map((p) =>
          typeof p === "string"
            ? p
            : p && typeof p === "object" && typeof (p as JsonLdNode)["name"] === "string"
              ? ((p as JsonLdNode)["name"] as string)
              : "",
        )
        .filter(Boolean);
      if (parts.length) return cleanText(parts.join(", "), EXTENSION_CAPS.location);
    }
    const name = (first as JsonLdNode)["name"];
    if (typeof name === "string") return cleanText(name, EXTENSION_CAPS.location);
  }
  if (node["jobLocationType"] === "TELECOMMUTE") return "Remote";
  return "";
}

/**
 * Extract a job from schema.org JobPosting JSON-LD blocks (the standard
 * structured data most job pages embed). Returns partial fields; the
 * extractor falls back to visible DOM text for anything missing.
 */
export function parseJobPostingJsonLd(blocks: string[]): Partial<Omit<ExtractedJob, "url">> {
  for (const block of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(block);
    } catch {
      continue;
    }
    for (const node of asNodes(parsed)) {
      const type = node["@type"];
      const types = Array.isArray(type) ? type : [type];
      if (!types.includes("JobPosting")) continue;
      const org = node["hiringOrganization"];
      const company =
        typeof org === "string"
          ? org
          : org && typeof org === "object" && typeof (org as JsonLdNode)["name"] === "string"
            ? ((org as JsonLdNode)["name"] as string)
            : "";
      const result: Partial<Omit<ExtractedJob, "url">> = {};
      const title = cleanText(node["title"], EXTENSION_CAPS.title);
      const cleanCompany = cleanText(company, EXTENSION_CAPS.company);
      const location = locationFromJobPosting(node);
      const description = cleanText(node["description"], EXTENSION_CAPS.description);
      if (title) result.title = title;
      if (cleanCompany) result.company = cleanCompany;
      if (location) result.location = location;
      if (description) result.description = description;
      if (result.title) return result;
    }
  }
  return {};
}

export type ExtensionTrackerEntry = {
  id: string;
  title: string;
  company: string;
  url: string;
  stage: "Saved";
  notes: string;
  updatedAt: string;
};

/** Build a tracker entry in the existing TrackerEntry shape. */
export function buildTrackerEntry(
  job: ExtractedJob,
  id: string,
  nowIso: string,
): ExtensionTrackerEntry {
  const noteParts = ["Saved with the Badgester browser extension."];
  if (job.location) noteParts.push(`Location: ${job.location}`);
  if (job.description) {
    noteParts.push(job.description.slice(0, EXTENSION_CAPS.notesDescription));
  }
  return {
    id,
    title: job.title,
    company: job.company || "Unknown company",
    url: job.url,
    stage: "Saved",
    notes: noteParts.join("\n\n"),
    updatedAt: nowIso,
  };
}

function normalizeUrlForDedupe(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    return u.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

/**
 * Prepend an entry to the tracker JSONB array, deduping by URL so saving
 * the same posting twice does not create two rows. Existing entries are
 * preserved untouched (shape validated loosely: objects with string id).
 */
export function mergeTrackerEntry(
  existing: unknown,
  entry: ExtensionTrackerEntry,
): { tracker: unknown[]; duplicate: boolean } {
  const rows = Array.isArray(existing)
    ? existing.filter(
        (t): t is Record<string, unknown> =>
          Boolean(t) && typeof t === "object" && typeof (t as { id?: unknown }).id === "string",
      )
    : [];
  const target = normalizeUrlForDedupe(entry.url);
  const duplicate = rows.some(
    (t) => typeof t["url"] === "string" && normalizeUrlForDedupe(t["url"]) === target,
  );
  if (duplicate) return { tracker: rows, duplicate: true };
  return {
    tracker: [entry, ...rows].slice(0, EXTENSION_CAPS.trackerEntries),
    duplicate: false,
  };
}
