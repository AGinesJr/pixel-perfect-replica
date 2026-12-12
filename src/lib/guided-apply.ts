/**
 * Guided apply (Tier 2): prep here, apply where the job lives.
 *
 * Everything is local string building from the user's own profile/resume
 * and the listing already on screen. We never fetch, scrape, or frame an
 * employer/Indeed page, never auto-apply, and never invent experience:
 * drafts quote the user's resume text and leave [bracketed] placeholders
 * for anything we do not know (work authorization, salary, availability).
 * External names are plain text; no third-party logos.
 */
import { buildIndeedSearchUrl, INDEED_DISCLAIMER } from "./connectivity";
import { isBrandHost, safeHttpsUrl } from "./profile-links";
import type { ProgressState, TrackerEntry, TrackerStage } from "./progress";

export { INDEED_DISCLAIMER };

export const EMPLOYER_DISCLAIMER =
  "Badgester (Workforce Prep) is not affiliated with or endorsed by this employer or job site. " +
  "The link opens in a new tab; the application is handled there, by you.";

export type GuidedJob = {
  title: string;
  company: string;
  location?: string | undefined;
  /** Employer/listing URL from the feed or the user, if any. */
  url?: string | undefined;
  description?: string | undefined;
  required?: string[] | undefined;
  /** Practice listings have a fictional employer; handoff is a search. */
  practice?: boolean | undefined;
};

export type ApplyTarget = {
  kind: "employer" | "indeed";
  url: string;
  /** Plain-text label; never a logo or partner branding. */
  label: string;
  disclaimer: string;
};

/**
 * Where "continue" goes: the employer's own listing when we hold a safe
 * https URL for it, otherwise a prefilled Indeed search (title + company
 * as keywords, location prefilled — the documented q/l pattern). An
 * Indeed URL from a feed is labelled as Indeed, never as the employer.
 */
export function applyTarget(job: GuidedJob): ApplyTarget {
  const safe = job.practice ? null : safeHttpsUrl(job.url, 2048);
  if (safe) {
    const host = new URL(safe).hostname;
    if (isBrandHost(host, "indeed")) {
      return {
        kind: "indeed",
        url: safe,
        label: "Continue on Indeed",
        disclaimer: INDEED_DISCLAIMER,
      };
    }
    return {
      kind: "employer",
      url: safe,
      label: job.company ? `Continue at ${job.company}` : "Continue at the employer site",
      disclaimer: EMPLOYER_DISCLAIMER,
    };
  }
  const query = [job.title, job.company]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");
  return {
    kind: "indeed",
    url: buildIndeedSearchUrl({ query, location: job.location }),
    label: "Continue on Indeed",
    disclaimer: INDEED_DISCLAIMER,
  };
}

function resumeLines(resume: string): string[] {
  return resume
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-•*]\s*/, "").trim())
    .filter((line) => line.length >= 12);
}

function keywordsFor(job: GuidedJob): string[] {
  const words = new Set<string>();
  for (const phrase of [...(job.required ?? []), job.title]) {
    for (const word of phrase.toLowerCase().split(/[^a-z0-9+#]+/)) {
      if (word.length >= 4) words.add(word);
    }
  }
  return [...words];
}

/** Resume lines that mention this job's requirements, best matches first. */
export function matchingResumeLines(resume: string, job: GuidedJob, max = 4): string[] {
  const keywords = keywordsFor(job);
  return resumeLines(resume)
    .map((line) => {
      const lower = line.toLowerCase();
      return { line, hits: keywords.filter((word) => lower.includes(word)).length };
    })
    .filter((entry) => entry.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, max)
    .map((entry) => entry.line);
}

/**
 * Copy-paste resume summary tailored to this job. Built only from the
 * user's own resume lines; when nothing matches, it says so with a
 * placeholder instead of fabricating experience.
 */
export function tailoredResumeSummary(state: ProgressState, job: GuidedJob): string {
  const matches = matchingResumeLines(state.resume, job);
  const headline = `${job.title}${job.company ? ` — ${job.company}` : ""}`;
  if (matches.length === 0) {
    return [
      headline,
      "",
      "[Add 2–3 lines from your resume that match this role's requirements. Nothing in your saved resume matched yet — paste your resume on the Resume page and this summary will pull the closest lines.]",
    ].join("\n");
  }
  return [headline, "", ...matches.map((line) => `• ${line}`)].join("\n");
}

/** Copy-paste cover-letter draft; unknown facts stay [bracketed]. */
export function coverLetterDraft(state: ProgressState, job: GuidedJob): string {
  const matches = matchingResumeLines(state.resume, job, 3);
  const evidence =
    matches.length > 0
      ? matches.map((line) => `- ${line}`).join("\n")
      : "- [One result or responsibility from your experience that matches this role]\n- [A second matching result, with a number if you have one]";
  const contact = [state.contactEmail, state.phone].filter(Boolean).join(" · ");
  return [
    `Dear ${job.company ? `${job.company} hiring team` : "hiring team"},`,
    "",
    `I am applying for the ${job.title} role${job.location ? ` in ${job.location}` : ""}. My background lines up with what you are asking for:`,
    "",
    evidence,
    "",
    "I would welcome the chance to talk through how this experience fits your team. Thank you for your time and consideration.",
    "",
    "Sincerely,",
    state.name.trim() || "[Your name]",
    ...(contact ? [contact] : []),
  ].join("\n");
}

export type ChecklistItem = {
  id: string;
  label: string;
  /** Ready-to-paste answer, when we actually know it. */
  copyText?: string | undefined;
};

/**
 * Common application-form answers as a checklist. Facts we know (name,
 * contact, location) are prefilled for copy-paste; facts only the user
 * knows (work authorization, salary, start date) are prompts, never
 * pre-answered.
 */
export function answerChecklist(state: ProgressState, job: GuidedJob): ChecklistItem[] {
  const location = [state.city, state.state].filter(Boolean).join(", ");
  const contact = [state.name, state.contactEmail, state.phone, location]
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n");
  return [
    {
      id: "contact",
      label: "Name / email / phone / location",
      ...(contact ? { copyText: contact } : {}),
    },
    {
      id: "summary",
      label: "Tailored resume summary pasted",
      copyText: tailoredResumeSummary(state, job),
    },
    {
      id: "cover",
      label: "Cover letter pasted (if the form asks)",
      copyText: coverLetterDraft(state, job),
    },
    {
      id: "why",
      label: "“Why this role?” answered in your own words",
      copyText: `I am applying for the ${job.title} role${job.company ? ` at ${job.company}` : ""} because [the part of the work that genuinely fits your experience and goals].`,
    },
    { id: "auth", label: "Work-authorization questions answered truthfully" },
    { id: "salary", label: "Salary expectation ready (only if asked)" },
    { id: "availability", label: "Earliest start date / availability ready" },
    { id: "references", label: "References ready (only if asked)" },
    { id: "review", label: "Reviewed everything before submitting on their site" },
  ];
}

/**
 * One-tap tracker log with de-duplication: the same job (same URL, or
 * same title + company) updates its existing entry's stage instead of
 * piling up duplicates.
 */
export function upsertTrackerEntry(
  tracker: TrackerEntry[],
  input: {
    title: string;
    company: string;
    url?: string | undefined;
    stage: TrackerStage;
    notes?: string | undefined;
  },
  now: string = new Date().toISOString(),
  makeId: () => string = () => crypto.randomUUID(),
): { tracker: TrackerEntry[]; entry: TrackerEntry; created: boolean } {
  const url = safeHttpsUrl(input.url, 2048) ?? undefined;
  const key = (title: string, company: string) =>
    `${title.trim().toLowerCase()}|${company.trim().toLowerCase()}`;
  const existing = tracker.find(
    (entry) =>
      (url && entry.url === url) ||
      (!url && !entry.url && key(entry.title, entry.company) === key(input.title, input.company)) ||
      (url && !entry.url && key(entry.title, entry.company) === key(input.title, input.company)),
  );
  if (existing) {
    const entry: TrackerEntry = {
      ...existing,
      stage: input.stage,
      ...(url ? { url } : {}),
      ...(input.notes ? { notes: input.notes } : {}),
      updatedAt: now,
    };
    return {
      tracker: tracker.map((candidate) => (candidate.id === existing.id ? entry : candidate)),
      entry,
      created: false,
    };
  }
  const entry: TrackerEntry = {
    id: makeId(),
    title: input.title.trim() || "Saved job",
    company: input.company.trim(),
    ...(url ? { url } : {}),
    stage: input.stage,
    ...(input.notes ? { notes: input.notes } : {}),
    updatedAt: now,
  };
  return { tracker: [entry, ...tracker], entry, created: true };
}
