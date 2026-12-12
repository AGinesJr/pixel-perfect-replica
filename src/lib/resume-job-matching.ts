import type { Job } from "@/lib/data";

const STOP_WORDS = new Set([
  "and", "the", "for", "with", "from", "that", "this", "your", "you", "our",
  "their", "have", "has", "had", "are", "was", "were", "will", "can", "may",
  "able", "ability", "experience", "years", "year", "plus", "preferred", "required",
  "including", "such", "as", "into", "using", "use", "work", "working", "role",
  "job", "team", "teams", "strong", "excellent", "good", "knowledge", "skills",
  "skill", "support", "provide", "ensure", "maintain", "related", "relevant",
  "degree", "or", "in", "of", "to", "a", "an", "on", "at", "by", "be", "is",
  "it", "if", "not", "per", "all", "other", "within", "across", "daily",
]);

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9+#.\s-]/g, " ").replace(/\s+/g, " ").trim();
}

function termList(value: string): string[] {
  return normalize(value)
    .split(/[\s/-]+/)
    .map((word) => word.replace(/^[.+-]+|[.+-]+$/g, ""))
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));
}

function terms(value: string): Set<string> {
  return new Set(termList(value));
}

type ResumeProfile = { normalized: string; terms: Set<string> };
function profile(resume: string): ResumeProfile {
  return { normalized: normalize(resume), terms: terms(resume) };
}

function hasEvidence(resume: ResumeProfile, requirement: string): boolean {
  const normalizedRequirement = normalize(requirement);
  if (normalizedRequirement.length >= 4 && resume.normalized.includes(normalizedRequirement)) return true;
  const requirementTerms = terms(requirement);
  if (requirementTerms.size === 0) return false;
  const overlap = [...requirementTerms].filter((term) => resume.terms.has(term)).length;
  const minimumOverlap = requirementTerms.size === 1 ? 1 : Math.max(2, Math.ceil(requirementTerms.size * 0.6));
  return overlap >= minimumOverlap;
}

export type RequirementEvidence = { text: string; found: boolean };
export type ResumeJobMatch = {
  job: Job;
  score: number;
  required: RequirementEvidence[];
  preferred: RequirementEvidence[];
  responsibilities: RequirementEvidence[];
  matchedCount: number;
  totalCount: number;
};

function matchWithProfile(resume: ResumeProfile, job: Job): ResumeJobMatch {
  const required = job.required.map((text) => ({ text, found: hasEvidence(resume, text) }));
  const preferred = job.preferred.map((text) => ({ text, found: hasEvidence(resume, text) }));
  const responsibilities = job.responsibilities.map((text) => ({ text, found: hasEvidence(resume, text) }));
  const coverage = (items: RequirementEvidence[]) =>
    items.length ? items.filter((item) => item.found).length / items.length : 0;
  const score = Math.round((coverage(required) * 0.6 + coverage(preferred) * 0.2 + coverage(responsibilities) * 0.2) * 100);
  const all = [...required, ...preferred, ...responsibilities];
  return {
    job, score, required, preferred, responsibilities,
    matchedCount: all.filter((item) => item.found).length,
    totalCount: all.length,
  };
}

export function matchResumeToJob(resume: string, job: Job): ResumeJobMatch {
  return matchWithProfile(profile(resume), job);
}

export function rankJobsForResume(resume: string, jobs: Job[], limit = 10): ResumeJobMatch[] {
  if (!resume.trim()) return [];
  const resumeProfile = profile(resume);
  return jobs
    .map((job) => matchWithProfile(resumeProfile, job))
    .sort((a, b) => b.score - a.score || a.job.title.localeCompare(b.job.title) || a.job.id.localeCompare(b.job.id))
    .slice(0, limit);
}

/* ---- Tier 3: match % on every real (live) job card ----
 * Local keyword scoring only: no AI call, no cost, resume never leaves
 * the device. Honest states: no resume -> no score (never a fake 0% or
 * a made-up number); too little job text -> no score either. */

export type LiveJobMatchInput = {
  title?: string | undefined;
  description?: string | undefined;
  excerpt?: string | undefined;
  categories?: string[] | undefined;
};

export type LiveJobMatch =
  | { state: "no-resume"; score: null; chips: string[] }
  | { state: "insufficient-job-text"; score: null; chips: string[] }
  | { state: "scored"; score: number; chips: string[]; matchedTerms: number; totalTerms: number };

/** Below this the resume is treated as absent (matches the XP/profile bar). */
export const MATCH_MIN_RESUME_CHARS = 200;

const stripHtml = (value: string) => value.replace(/<[^>]*>/g, " ");

/**
 * Salient job terms: title and category terms weigh double, description
 * terms weigh by frequency (capped). Only the top terms count, so a long
 * posting doesn't dilute the score into meaninglessness.
 */
function salientTerms(job: LiveJobMatchInput): Map<string, number> {
  const weights = new Map<string, number>();
  const add = (text: string, weight: number, cap?: number) => {
    const counts = new Map<string, number>();
    for (const term of termList(stripHtml(text))) counts.set(term, (counts.get(term) ?? 0) + 1);
    for (const [term, count] of counts) {
      const addWeight = weight * (cap ? Math.min(count, cap) : 1);
      weights.set(term, (weights.get(term) ?? 0) + addWeight);
    }
  };
  if (job.title) add(job.title, 3);
  for (const category of job.categories ?? []) add(category, 2);
  const body = job.description || job.excerpt || "";
  if (body) add(body.slice(0, 20000), 1, 3);
  return new Map(
    [...weights.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 30),
  );
}

export function scoreLiveJobMatch(resume: string, job: LiveJobMatchInput): LiveJobMatch {
  if (!resume || resume.trim().length < MATCH_MIN_RESUME_CHARS) {
    return { state: "no-resume", score: null, chips: [] };
  }
  const salient = salientTerms(job);
  if (salient.size < 4) return { state: "insufficient-job-text", score: null, chips: [] };

  const resumeProfile = profile(resume);
  let matchedWeight = 0;
  let totalWeight = 0;
  let matchedTerms = 0;
  for (const [term, weight] of salient) {
    totalWeight += weight;
    if (resumeProfile.terms.has(term)) {
      matchedWeight += weight;
      matchedTerms += 1;
    }
  }
  const score = totalWeight ? Math.round((matchedWeight / totalWeight) * 100) : 0;

  // "Why you fit" chips: job categories the resume actually evidences
  // first (readable phrases), then strongest matched title terms.
  const chips: string[] = [];
  for (const category of job.categories ?? []) {
    const label = category.trim();
    if (label && label.length <= 48 && hasEvidence(resumeProfile, label) && !chips.includes(label)) chips.push(label);
    if (chips.length >= 4) break;
  }
  if (chips.length < 4 && job.title) {
    for (const term of terms(job.title)) {
      if (!resumeProfile.terms.has(term)) continue;
      const label = term.charAt(0).toUpperCase() + term.slice(1);
      if (!chips.some((c) => c.toLowerCase() === term)) chips.push(label);
      if (chips.length >= 4) break;
    }
  }
  return { state: "scored", score, chips, matchedTerms, totalTerms: salient.size };
}

/** Short label for a score; deliberately not a hiring-probability claim. */
export function matchScoreLabel(score: number): string {
  if (score >= 60) return "Strong keyword match";
  if (score >= 35) return "Good keyword match";
  if (score >= 15) return "Some keyword overlap";
  return "Low keyword overlap";
}
