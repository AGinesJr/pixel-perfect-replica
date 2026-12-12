/**
 * Apply-with-prep package (Tier 3): pure helpers shared by the AI server
 * function, the panel UI, and tests.
 *
 * Honesty rules (same as guided-apply): drafts may only use evidence from
 * the candidate's own resume. Anything unknown — a metric, a date, work
 * authorization, salary, availability — stays a [bracketed placeholder]
 * for the candidate to fill in. Nothing here invents experience.
 */
import type { GuidedJob } from "./guided-apply";
import type { TrackerEntry } from "./progress";

export type PrepPackage = {
  /** 3–5 tailored resume bullets, evidence-only. */
  bullets: string[];
  /** Cover-letter draft; unknowns bracketed. */
  coverDraft: string;
  /** Exactly 3 likely interview questions for this job. */
  questions: string[];
};

export const PREP_NOTE_START = "— Apply-with-prep package —";
export const PREP_NOTE_END = "— End of prep package —";
/** Tracker notes ride in local/cloud JSON; keep the package bounded. */
export const PREP_NOTE_MAX = 6000;

/** Plain-text rendering saved into the tracker entry's notes. */
export function prepPackageText(job: GuidedJob, pkg: PrepPackage): string {
  const lines = [
    PREP_NOTE_START,
    `${job.title}${job.company ? ` at ${job.company}` : ""}`,
    "",
    "Tailored resume bullets:",
    ...pkg.bullets.map((bullet) => `• ${bullet}`),
    "",
    "Cover draft:",
    pkg.coverDraft,
    "",
    "Likely interview questions:",
    ...pkg.questions.map((question, index) => `${index + 1}. ${question}`),
    "",
    "Review before you send: anything in [brackets] is yours to fill in — it was not invented for you.",
    PREP_NOTE_END,
  ];
  return lines.join("\n").slice(0, PREP_NOTE_MAX);
}

/**
 * Merge a prep package into existing tracker notes without destroying
 * what the user (or guided apply) already wrote. Regenerating replaces
 * the previous package section instead of stacking copies.
 */
export function mergePrepIntoNotes(
  existingNotes: string | undefined,
  job: GuidedJob,
  pkg: PrepPackage,
): string {
  const block = prepPackageText(job, pkg);
  const existing = (existingNotes ?? "").trim();
  if (!existing) return block;
  const start = existing.indexOf(PREP_NOTE_START);
  const end = existing.indexOf(PREP_NOTE_END);
  if (start >= 0 && end > start) {
    const before = existing.slice(0, start).trim();
    const after = existing.slice(end + PREP_NOTE_END.length).trim();
    return [before, block, after]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, PREP_NOTE_MAX + 2000);
  }
  return `${existing}\n\n${block}`.slice(0, PREP_NOTE_MAX + 2000);
}

/**
 * Find the tracker entry a prep package belongs to, using the same
 * identity rules as upsertTrackerEntry (URL first, else title+company),
 * so existing notes can be preserved when the package is saved.
 */
export function findTrackerEntryForJob(
  tracker: TrackerEntry[],
  job: GuidedJob,
  url?: string | undefined,
): TrackerEntry | undefined {
  const key = (title: string, company: string) =>
    `${title.trim().toLowerCase()}|${company.trim().toLowerCase()}`;
  // Mirror upsertTrackerEntry's identity rules exactly, so the entry we
  // read notes from is the entry the upsert will update — never a twin.
  return tracker.find(
    (entry) =>
      (url && entry.url === url) ||
      (!url && !entry.url && key(entry.title, entry.company) === key(job.title, job.company)) ||
      (url && !entry.url && key(entry.title, entry.company) === key(job.title, job.company)),
  );
}

/** Stable XP dedupe key: one prep-package award per real job, ever. */
export function prepDedupeKey(job: GuidedJob, url?: string | undefined): string {
  const identity = (url || `${job.title}|${job.company}`).trim().toLowerCase();
  return `prep:${identity}`.slice(0, 300);
}

/**
 * Client-side sanity check on an AI package before it is shown or saved.
 * The server validates shape with zod; this guards the honesty contract
 * (exactly 3 questions, bounded bullets) if a payload is ever malformed.
 */
export function isValidPrepPackage(value: unknown): value is PrepPackage {
  if (!value || typeof value !== "object") return false;
  const pkg = value as Record<string, unknown>;
  const strings = (v: unknown, min: number, max: number) =>
    Array.isArray(v) &&
    v.length >= min &&
    v.length <= max &&
    v.every((item) => typeof item === "string" && item.trim().length > 0);
  return (
    strings(pkg["bullets"], 3, 5) &&
    typeof pkg["coverDraft"] === "string" &&
    (pkg["coverDraft"] as string).trim().length >= 40 &&
    strings(pkg["questions"], 3, 3)
  );
}
