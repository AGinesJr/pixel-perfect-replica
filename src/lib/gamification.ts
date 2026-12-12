/**
 * Tier 2 addictive layer — pure logic (unit-tested, no React, no storage).
 *
 * XP model: the original derived XP (resume/application/interview, see
 * xpFor in progress.ts) stays the base so existing users keep their level.
 * This module adds a persisted event ledger for everything else (saves,
 * daily check-in, quests, tracker moves...). Events for derived actions
 * (score/interview) are recorded for streak/quest purposes but carry
 * `derived: true` and are excluded from the ledger sum, so nothing is
 * double-counted. Every award is idempotent via a dedupe key: progress
 * never decays and the same action never pays twice.
 */

export type XpKind =
  | "daily_checkin"
  | "save_job"
  | "resume_analyzed"
  | "match_run"
  | "tracker_move"
  | "gap_fixed"
  | "daily_quest"
  | "score_application"
  | "interview_complete"
  | "daily_rep"
  | "prep_package"
  | "coaching_rep";

export const XP_AWARDS: Record<XpKind, number> = {
  daily_checkin: 10,
  save_job: 5,
  resume_analyzed: 20,
  match_run: 10,
  tracker_move: 15,
  gap_fixed: 5,
  daily_quest: 25,
  // Derived in xpFor (50/application, 100+overall/interview); ledger
  // entries for these record the moment, they do not add on top.
  score_application: 50,
  interview_complete: 100,
  // Tier 3: one 60-second rep a day, one prep package per real job,
  // one coaching-only practice a day (dedupe keys enforce the caps).
  daily_rep: 15,
  prep_package: 15,
  coaching_rep: 10,
};

const DERIVED_KINDS: ReadonlySet<XpKind> = new Set(["score_application", "interview_complete"]);

export type XpEvent = {
  id: string;
  kind: XpKind;
  xp: number;
  at: string;
  dedupeKey: string;
  derived?: boolean;
};

export type LiveShortlistJob = {
  id: string;
  title: string;
  company: string;
  url?: string;
  location?: string;
  source?: string;
  savedAt: string;
};

export type DailyRepRecord = {
  /** Local calendar day (YYYY-MM-DD) the rep was completed. */
  date: string;
  questionId: string;
  mode: "text" | "voice";
  /** Candidate's own words (typed, or voice transcript); capped. */
  answer: string;
  at: string;
};

export type EngagementState = {
  xpEvents: XpEvent[];
  /** Local calendar days (YYYY-MM-DD) with any meaningful activity. */
  activityDays: string[];
  questCompletions: { date: string; questId: string; at: string }[];
  /** Checked gap-checklist items, keyed `${applicationId}:${gap}`. */
  gapChecks: string[];
  shortlistSaved: LiveShortlistJob[];
  shortlistSkippedIds: string[];
  seenAchievements: string[];
  celebratedLevel: number;
  /** Tier 3 voice/text daily reps, one per local day. */
  dailyReps: DailyRepRecord[];
};

export const emptyEngagement: EngagementState = {
  xpEvents: [],
  activityDays: [],
  questCompletions: [],
  gapChecks: [],
  shortlistSaved: [],
  shortlistSkippedIds: [],
  seenAchievements: [],
  celebratedLevel: 1,
  dailyReps: [],
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function str(v: unknown, max = 300): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}
function strArr(v: unknown, max = 1000): string[] {
  return Array.isArray(v)
    ? [...new Set(v.filter((x): x is string => typeof x === "string"))].slice(0, max)
    : [];
}

/** Validate untrusted local/cloud JSON field by field; never trust shape. */
export function sanitizeEngagement(raw: unknown): EngagementState {
  if (!raw || typeof raw !== "object") return structuredClone(emptyEngagement);
  const r = raw as Record<string, unknown>;
  const xpEvents = Array.isArray(r["xpEvents"])
    ? (r["xpEvents"] as unknown[])
        .filter(
          (e): e is XpEvent =>
            Boolean(e) && typeof e === "object" &&
            typeof (e as XpEvent).dedupeKey === "string" &&
            (e as XpEvent).kind in XP_AWARDS &&
            typeof (e as XpEvent).xp === "number" &&
            Number.isFinite((e as XpEvent).xp),
        )
        .map((e) => ({
          id: str(e.id, 80) || e.dedupeKey,
          kind: e.kind,
          xp: Math.max(0, Math.min(1000, Math.round(e.xp))),
          at: str(e.at, 40),
          dedupeKey: str(e.dedupeKey, 300),
          ...(DERIVED_KINDS.has(e.kind) ? { derived: true } : {}),
        }))
        .slice(-1000)
    : [];
  const questCompletions = Array.isArray(r["questCompletions"])
    ? (r["questCompletions"] as unknown[])
        .filter(
          (q): q is EngagementState["questCompletions"][number] =>
            Boolean(q) && typeof q === "object" &&
            typeof (q as { date?: unknown }).date === "string" &&
            DAY_RE.test((q as { date: string }).date) &&
            typeof (q as { questId?: unknown }).questId === "string",
        )
        .map((q) => ({ date: q.date, questId: str(q.questId, 60), at: str(q.at, 40) }))
        .slice(-366)
    : [];
  const shortlistSaved = Array.isArray(r["shortlistSaved"])
    ? (r["shortlistSaved"] as unknown[])
        .filter(
          (j): j is LiveShortlistJob =>
            Boolean(j) && typeof j === "object" &&
            typeof (j as LiveShortlistJob).id === "string" &&
            typeof (j as LiveShortlistJob).title === "string",
        )
        .map((j) => ({
          id: str(j.id, 500),
          title: str(j.title, 200),
          company: str(j.company, 200),
          ...(typeof j.url === "string" && /^https?:\/\//.test(j.url) ? { url: str(j.url, 1000) } : {}),
          ...(typeof j.location === "string" ? { location: str(j.location, 160) } : {}),
          ...(typeof j.source === "string" ? { source: str(j.source, 40) } : {}),
          savedAt: str(j.savedAt, 40),
        }))
        .slice(0, 500)
    : [];
  const dailyReps = Array.isArray(r["dailyReps"])
    ? (r["dailyReps"] as unknown[])
        .filter(
          (d): d is DailyRepRecord =>
            Boolean(d) && typeof d === "object" &&
            typeof (d as DailyRepRecord).date === "string" &&
            DAY_RE.test((d as DailyRepRecord).date) &&
            typeof (d as DailyRepRecord).questionId === "string",
        )
        .map((d) => ({
          date: d.date,
          questionId: str(d.questionId, 60),
          mode: d.mode === "voice" ? ("voice" as const) : ("text" as const),
          answer: str(d.answer, 2000),
          at: str(d.at, 40),
        }))
        .slice(-366)
    : [];
  return {
    xpEvents,
    activityDays: strArr(r["activityDays"], 731).filter((d) => DAY_RE.test(d)).sort(),
    questCompletions,
    gapChecks: strArr(r["gapChecks"], 1000),
    shortlistSaved,
    shortlistSkippedIds: strArr(r["shortlistSkippedIds"], 1000),
    seenAchievements: strArr(r["seenAchievements"], 100),
    celebratedLevel:
      typeof r["celebratedLevel"] === "number" && Number.isFinite(r["celebratedLevel"])
        ? Math.max(1, Math.round(r["celebratedLevel"]))
        : 1,
    dailyReps,
  };
}

/** Local calendar day key — streaks/quests follow the user's day, not UTC. */
export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function shiftDay(key: string, delta: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y!, m! - 1, d! + delta);
  return dayKey(date);
}

export function ledgerXp(eng: EngagementState): number {
  return eng.xpEvents.reduce((sum, e) => sum + (e.derived ? 0 : e.xp), 0);
}

export type DailyQuest = {
  id: string;
  title: string;
  detail: string;
  /** Award kind that completes this quest. */
  kind: XpKind;
  to: "/search-jobs" | "/jobs" | "/profile" | "/job-prep" | "/dashboard";
  action: string;
};

export const DAILY_QUESTS: DailyQuest[] = [
  { id: "score-one", title: "Score one application", detail: "Apply to one practice role and get your recruiter score.", kind: "score_application", to: "/jobs", action: "Find a practice role" },
  { id: "save-one", title: "Save one real job", detail: "Shortlist one live opening worth pursuing.", kind: "save_job", to: "/search-jobs", action: "Browse live jobs" },
  { id: "analyze-resume", title: "Analyze your resume", detail: "Run the resume checkup and spot one gap to close.", kind: "resume_analyzed", to: "/profile", action: "Open Resume Studio" },
  { id: "interview-rep", title: "Finish one interview rep", detail: "Complete a practice interview and read the feedback.", kind: "interview_complete", to: "/job-prep", action: "Start interview practice" },
  { id: "match-run", title: "Match your resume", detail: "See which practice roles your resume already fits.", kind: "match_run", to: "/profile", action: "Match my resume" },
  { id: "tracker-move", title: "Move one tracker card", detail: "Advance one real application to its next stage.", kind: "tracker_move", to: "/dashboard", action: "Open the tracker" },
];

/** Deterministic per-day quest: everyone gets the same quest on a date. */
export function questForDay(key: string): DailyQuest {
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return DAILY_QUESTS[hash % DAILY_QUESTS.length]!;
}

export function questDoneOn(eng: EngagementState, key: string): boolean {
  return eng.questCompletions.some((q) => q.date === key);
}

export type AwardResult = {
  engagement: EngagementState;
  awarded: boolean;
  /** XP actually added to the ledger (0 for derived kinds / deduped). */
  xp: number;
  questCompleted: DailyQuest | null;
};

/**
 * Record an action: activity day + idempotent XP event + daily-quest
 * completion (with its bonus) when the kind matches today's quest.
 */
export function awardXp(
  eng: EngagementState,
  kind: XpKind,
  opts: { dedupeKey: string; now?: Date },
): AwardResult {
  const now = opts.now ?? new Date();
  const today = dayKey(now);
  const activityDays = eng.activityDays.includes(today)
    ? eng.activityDays
    : [...eng.activityDays, today].sort().slice(-731);

  if (eng.xpEvents.some((e) => e.dedupeKey === opts.dedupeKey)) {
    return {
      engagement: { ...eng, activityDays },
      awarded: false,
      xp: 0,
      questCompleted: null,
    };
  }

  const derived = DERIVED_KINDS.has(kind);
  const event: XpEvent = {
    id: opts.dedupeKey,
    kind,
    xp: XP_AWARDS[kind],
    at: now.toISOString(),
    dedupeKey: opts.dedupeKey,
    ...(derived ? { derived: true } : {}),
  };
  let next: EngagementState = {
    ...eng,
    activityDays,
    xpEvents: [...eng.xpEvents, event].slice(-1000),
  };
  let xp = derived ? 0 : event.xp;

  const quest = questForDay(today);
  let questCompleted: DailyQuest | null = null;
  if (quest.kind === kind && !questDoneOn(next, today)) {
    questCompleted = quest;
    next = {
      ...next,
      questCompletions: [...next.questCompletions, { date: today, questId: quest.id, at: now.toISOString() }],
      xpEvents: [
        ...next.xpEvents,
        {
          id: `quest:${today}`,
          kind: "daily_quest" as const,
          xp: XP_AWARDS.daily_quest,
          at: now.toISOString(),
          dedupeKey: `quest:${today}`,
        },
      ].slice(-1000),
    };
    xp += XP_AWARDS.daily_quest;
  }

  return { engagement: next, awarded: true, xp, questCompleted };
}

export type StreakInfo = {
  /** Consecutive active days ending today (or yesterday, still alive). */
  current: number;
  best: number;
  activeToday: boolean;
  /** Streak is alive but today has no activity yet. */
  atRisk: boolean;
  /** A one-day gap was forgiven inside the current streak (freeze used). */
  freezeUsed: boolean;
};

/**
 * Forgiving streak: one missed day inside a run is covered by a freeze
 * (anti-drain — a single busy day never zeroes progress). A second
 * consecutive miss ends the run.
 */
export function streakFor(activityDays: string[], today: string): StreakInfo {
  const days = new Set(activityDays.filter((d) => DAY_RE.test(d) && d <= today));
  const activeToday = days.has(today);

  // Best run anywhere in history, same one-gap forgiveness per run.
  let best = 0;
  for (const day of [...days].sort()) {
    let run = 0;
    let freeze = false;
    let cursor = day;
    while (days.has(cursor)) {
      run += 1;
      const prev = shiftDay(cursor, -1);
      if (!days.has(prev) && !freeze && days.has(shiftDay(cursor, -2))) {
        freeze = true;
        cursor = shiftDay(cursor, -2);
      } else {
        cursor = prev;
      }
    }
    best = Math.max(best, run);
  }

  let current = 0;
  let freezeUsed = false;
  let cursor = activeToday ? today : shiftDay(today, -1);
  while (days.has(cursor)) {
    current += 1;
    const prev = shiftDay(cursor, -1);
    if (!days.has(prev) && !freezeUsed && days.has(shiftDay(cursor, -2))) {
      freezeUsed = true;
      cursor = shiftDay(cursor, -2);
    } else {
      cursor = prev;
    }
  }

  return {
    current,
    best: Math.max(best, current),
    activeToday,
    atRisk: current > 0 && !activeToday,
    freezeUsed,
  };
}

export type AchievementProgress = {
  name: string;
  desc: string;
  done: boolean;
  current: number;
  target: number;
};

export type AchievementCounts = {
  resumeReady: boolean;
  applications: number;
  interviewInvites: number;
  interviewsDone: number;
  bestInterview: number;
  savedJobs: number;
  streak: number;
  questsDone: number;
};

export function achievementProgress(c: AchievementCounts): AchievementProgress[] {
  const rows: AchievementProgress[] = [
    { name: "Resume ready", desc: "Add a resume of 200+ characters", current: c.resumeReady ? 1 : 0, target: 1, done: c.resumeReady },
    { name: "First application", desc: "Submit your first application", current: Math.min(c.applications, 1), target: 1, done: c.applications >= 1 },
    { name: "Got the call", desc: "Earn an interview invitation", current: Math.min(c.interviewInvites, 1), target: 1, done: c.interviewInvites >= 1 },
    { name: "Interview complete", desc: "Finish an AI interview", current: Math.min(c.interviewsDone, 1), target: 1, done: c.interviewsDone >= 1 },
    { name: "Strong performer", desc: "Score 80+ in an interview", current: Math.min(c.bestInterview, 80), target: 80, done: c.bestInterview >= 80 },
    { name: "Persistent", desc: "Submit 5 applications", current: Math.min(c.applications, 5), target: 5, done: c.applications >= 5 },
    { name: "Shortlist builder", desc: "Save 5 jobs worth pursuing", current: Math.min(c.savedJobs, 5), target: 5, done: c.savedJobs >= 5 },
    { name: "On a roll", desc: "Reach a 3-day streak", current: Math.min(c.streak, 3), target: 3, done: c.streak >= 3 },
    { name: "Quest regular", desc: "Complete 5 daily quests", current: Math.min(c.questsDone, 5), target: 5, done: c.questsDone >= 5 },
  ];
  return rows;
}

/** Score change vs the previous attempt at the same role (null = first). */
export function scoreDelta(scoresOldestFirst: number[]): number | null {
  if (scoresOldestFirst.length < 2) return null;
  return scoresOldestFirst[scoresOldestFirst.length - 1]! - scoresOldestFirst[scoresOldestFirst.length - 2]!;
}

export type NextAction = {
  title: string;
  detail: string;
  to: "/profile" | "/jobs" | "/search-jobs" | "/job-prep" | "/dashboard" | "/interview/$id";
  action: string;
  applicationId?: string;
};

export type NextActionInput = {
  hasResume: boolean;
  freeScoreAvailable: boolean;
  /** Application id with an interview invitation but no completed interview. */
  pendingInterviewId: string | null;
  applications: number;
  quest: DailyQuest;
  questDone: boolean;
  trackerCount: number;
};

/** State-aware dashboard: the actual next step, not a static menu. */
export function nextBestAction(input: NextActionInput): NextAction {
  if (!input.hasResume) {
    return {
      title: "Add your resume",
      detail: "Everything else — scoring, matching, interviews — starts from your resume. Two minutes, once.",
      to: "/profile",
      action: "Open Resume Studio",
    };
  }
  if (input.pendingInterviewId) {
    return {
      title: "Your interview is ready",
      detail: "You earned the invitation. Run the practice interview while the role is fresh.",
      to: "/interview/$id",
      action: "Start interview",
      applicationId: input.pendingInterviewId,
    };
  }
  if (input.freeScoreAvailable && input.applications === 0) {
    return {
      title: "Use your free score",
      detail: "Pick a practice role and see exactly how a recruiter would screen you — gaps included.",
      to: "/jobs",
      action: "Find a practice role",
    };
  }
  if (!input.questDone) {
    return {
      title: `Today's quest: ${input.quest.title}`,
      detail: `${input.quest.detail} Worth +${XP_AWARDS.daily_quest} bonus XP.`,
      to: input.quest.to,
      action: input.quest.action,
    };
  }
  if (input.trackerCount === 0) {
    return {
      title: "Shortlist a real job",
      detail: "Swipe through live openings and save the ones worth pursuing to your tracker.",
      to: "/search-jobs",
      action: "Browse live jobs",
    };
  }
  return {
    title: "Keep the streak alive",
    detail: "One more rep today: another role, another score, another step toward the offer.",
    to: "/jobs",
    action: "Find a practice role",
  };
}

/** Swipe-deck decision: save keeps a snapshot, skip hides it for good. */
export function decideShortlist(
  eng: EngagementState,
  job: LiveShortlistJob,
  decision: "save" | "skip",
): EngagementState {
  if (decision === "save") {
    return {
      ...eng,
      shortlistSaved: [job, ...eng.shortlistSaved.filter((j) => j.id !== job.id)].slice(0, 500),
      shortlistSkippedIds: eng.shortlistSkippedIds.filter((id) => id !== job.id),
    };
  }
  return {
    ...eng,
    shortlistSaved: eng.shortlistSaved.filter((j) => j.id !== job.id),
    shortlistSkippedIds: [...new Set([...eng.shortlistSkippedIds, job.id])].slice(-1000),
  };
}

export function deckRemaining<T extends { id: string }>(jobs: T[], eng: EngagementState): T[] {
  const decided = new Set([...eng.shortlistSaved.map((j) => j.id), ...eng.shortlistSkippedIds]);
  return jobs.filter((j) => !decided.has(j.id));
}

/** Union merge for local/cloud: XP events dedupe by key, nothing is lost. */
export function mergeEngagement(a: EngagementState, b: EngagementState): EngagementState {
  const events = new Map<string, XpEvent>();
  for (const e of [...a.xpEvents, ...b.xpEvents]) if (!events.has(e.dedupeKey)) events.set(e.dedupeKey, e);
  const quests = new Map<string, EngagementState["questCompletions"][number]>();
  for (const q of [...a.questCompletions, ...b.questCompletions]) {
    if (!quests.has(q.date)) quests.set(q.date, q);
  }
  const saved = new Map<string, LiveShortlistJob>();
  for (const j of [...b.shortlistSaved, ...a.shortlistSaved]) {
    const existing = saved.get(j.id);
    if (!existing || Date.parse(j.savedAt) >= Date.parse(existing.savedAt)) saved.set(j.id, j);
  }
  const reps = new Map<string, DailyRepRecord>();
  for (const d of [...b.dailyReps, ...a.dailyReps]) {
    const existing = reps.get(d.date);
    if (!existing || Date.parse(d.at) >= Date.parse(existing.at)) reps.set(d.date, d);
  }
  const skipped = new Set([...a.shortlistSkippedIds, ...b.shortlistSkippedIds]);
  for (const id of saved.keys()) skipped.delete(id);
  return {
    xpEvents: [...events.values()].sort((x, y) => Date.parse(x.at) - Date.parse(y.at)).slice(-1000),
    activityDays: [...new Set([...a.activityDays, ...b.activityDays])].sort().slice(-731),
    questCompletions: [...quests.values()].sort((x, y) => x.date.localeCompare(y.date)).slice(-366),
    gapChecks: [...new Set([...a.gapChecks, ...b.gapChecks])].slice(-1000),
    shortlistSaved: [...saved.values()].slice(0, 500),
    shortlistSkippedIds: [...skipped].slice(-1000),
    seenAchievements: [...new Set([...a.seenAchievements, ...b.seenAchievements])],
    celebratedLevel: Math.max(a.celebratedLevel, b.celebratedLevel),
    dailyReps: [...reps.values()].sort((x, y) => x.date.localeCompare(y.date)).slice(-366),
  };
}
