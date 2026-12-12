import { describe, expect, it, vi } from "vitest";
import {
  findTrackerEntryForJob,
  isValidPrepPackage,
  mergePrepIntoNotes,
  prepDedupeKey,
  prepPackageText,
  type PrepPackage,
} from "./apply-prep";
import {
  buildDailyRepPrompt,
  questionForDay,
  recordDailyRep,
  repAnswerCounts,
  repDoneOn,
} from "./daily-rep";
import { coachingDecision, type EntitlementRow } from "./entitlement";
import { isCoachingFeedback, scoreGate } from "./free-tier";
import {
  awardXp,
  emptyEngagement,
  mergeEngagement,
  sanitizeEngagement,
  XP_AWARDS,
} from "./gamification";
import { requestVoiceToken } from "./live-interview";
import { emptyProgress, type ProgressState } from "./progress";
import { weeklyRecap } from "./weekly-recap";

const pkg: PrepPackage = {
  bullets: [
    "Coordinated care plans for a panel of patients [add panel size if you know it]",
    "Documented visits in the EHR the same day",
    "Trained new hires on intake workflow",
  ],
  coverDraft:
    "Dear Acme Health hiring team,\n\nI am applying for the Care Coordinator role. [One result that matches this role]\n\nSincerely,\n[Your name]",
  questions: [
    "How do you prioritize a full caseload?",
    "Tell me about a difficult patient interaction.",
    "How do you keep documentation accurate under time pressure?",
  ],
};
const job = {
  title: "Care Coordinator",
  company: "Acme Health",
  url: "https://acme.example/jobs/1",
};

describe("apply-with-prep package (honesty + tracker save)", () => {
  it("validates shape: 3-5 bullets, cover draft, exactly 3 questions", () => {
    expect(isValidPrepPackage(pkg)).toBe(true);
    expect(isValidPrepPackage({ ...pkg, questions: pkg.questions.slice(0, 2) })).toBe(false);
    expect(isValidPrepPackage({ ...pkg, bullets: pkg.bullets.slice(0, 2) })).toBe(false);
    expect(isValidPrepPackage(null)).toBe(false);
  });

  it("tracker note keeps bracketed unknowns and the review warning", () => {
    const text = prepPackageText(job, pkg);
    expect(text).toContain("[add panel size if you know it]");
    expect(text).toContain("anything in [brackets] is yours to fill in");
    expect(text).toContain("1. How do you prioritize");
  });

  it("merging into notes preserves existing notes and replaces on regenerate", () => {
    const merged = mergePrepIntoNotes("Applied via guided apply.", job, pkg);
    expect(merged).toContain("Applied via guided apply.");
    expect(merged).toContain("Tailored resume bullets:");
    const regenerated = mergePrepIntoNotes(merged, job, {
      ...pkg,
      bullets: ["New bullet one here", "New bullet two here", "New bullet three here"],
    });
    expect(regenerated).toContain("Applied via guided apply.");
    expect(regenerated).toContain("New bullet one here");
    expect(regenerated).not.toContain("Coordinated care plans");
    expect(regenerated.match(/Apply-with-prep package/g)).toHaveLength(1);
  });

  it("finds the tracker entry by URL or title+company; dedupe key is stable", () => {
    const tracker = [
      {
        id: "t1",
        title: "care coordinator",
        company: "ACME HEALTH",
        stage: "Applied" as const,
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ];
    expect(findTrackerEntryForJob(tracker, job)?.id).toBe("t1");
    expect(findTrackerEntryForJob(tracker, { title: "Other", company: "Else" })).toBeUndefined();
    expect(prepDedupeKey(job, job.url)).toBe(prepDedupeKey(job, job.url));
    // Same title/company but a different URL is a different entry to the
    // upsert, so the note lookup must not read from it either.
    const twin = [{ ...tracker[0]!, url: "https://other.example/jobs/9" }];
    expect(findTrackerEntryForJob(twin, job, job.url)).toBeUndefined();
    expect(findTrackerEntryForJob(twin, job, "https://other.example/jobs/9")?.id).toBe("t1");
  });
});

describe("weekly recap (real data only)", () => {
  const now = new Date("2026-12-12T12:00:00");
  const state: ProgressState = {
    ...emptyProgress,
    applications: [
      {
        id: "a2",
        jobId: "j1",
        submittedAt: "2026-12-11T10:00:00",
        resume: "",
        coverLetter: "",
        evaluation: {
          decision: "interview",
          score: 82,
          summary: "",
          strengths: [],
          gaps: [],
          criteria: [],
        },
      },
      {
        id: "a1",
        jobId: "j1",
        submittedAt: "2026-12-01T10:00:00",
        resume: "",
        coverLetter: "",
        evaluation: {
          decision: "more_info",
          score: 64,
          summary: "",
          strengths: [],
          gaps: [],
          criteria: [],
        },
      },
    ],
    tracker: [
      {
        id: "t1",
        title: "Nurse",
        company: "Acme",
        stage: "Interview",
        updatedAt: "2026-12-10T10:00:00",
      },
      {
        id: "t2",
        title: "Tech",
        company: "Beta",
        stage: "Saved",
        updatedAt: "2026-11-01T10:00:00",
      },
    ],
    engagement: {
      ...emptyEngagement,
      activityDays: ["2026-12-10", "2026-12-11", "2026-12-12"],
      xpEvents: [
        {
          id: "e1",
          kind: "daily_rep",
          xp: 15,
          at: "2026-12-11T10:00:00",
          dedupeKey: "daily-rep:2026-12-11",
        },
        { id: "e2", kind: "save_job", xp: 5, at: "2026-11-20T10:00:00", dedupeKey: "save:old" },
      ],
      questCompletions: [{ date: "2026-12-11", questId: "save-one", at: "2026-12-11T10:00:00" }],
      dailyReps: [
        {
          date: "2026-12-11",
          questionId: "tell-me",
          mode: "text",
          answer: "…",
          at: "2026-12-11T10:00:00",
        },
      ],
    },
  };

  it("counts the window, score delta vs previous, streak, XP", () => {
    const recap = weeklyRecap(state, now);
    expect(recap.applicationsPracticed).toBe(1);
    expect(recap.trackerTouched).toBe(1);
    expect(recap.scoreDelta).toBe(18);
    expect(recap.latestScore).toBe(82);
    expect(recap.xpEarned).toBe(15);
    expect(recap.questsDone).toBe(1);
    expect(recap.dailyReps).toBe(1);
    expect(recap.streakCurrent).toBe(3);
    expect(recap.lines.join(" ")).toContain("up 18 points");
    expect(recap.trackerByStage).toContainEqual({ stage: "Interview", count: 1 });
  });

  it("quiet week is honest, no invented delta", () => {
    const recap = weeklyRecap(emptyProgress, now);
    expect(recap.headline).toMatch(/quiet week/i);
    expect(recap.scoreDelta).toBeNull();
    expect(recap.lines).toEqual([]);
  });

  it("single score shows the score, not a fake delta", () => {
    const one: ProgressState = {
      ...emptyProgress,
      applications: [state.applications[0]!],
    };
    const recap = weeklyRecap(one, now);
    expect(recap.latestScore).toBe(82);
    expect(recap.scoreDelta).toBeNull();
  });
});

describe("daily rep", () => {
  it("question is deterministic per day and rotates", () => {
    expect(questionForDay("2026-12-12")).toEqual(questionForDay("2026-12-12"));
    const ids = new Set(
      Array.from(
        { length: 14 },
        (_, i) => questionForDay(`2026-12-${String(i + 1).padStart(2, "0")}`).id,
      ),
    );
    expect(ids.size).toBeGreaterThan(3);
  });

  it("answer needs substance; record is idempotent per day", () => {
    expect(repAnswerCounts("too short")).toBe(false);
    expect(
      repAnswerCounts(
        "I coordinated intake for a busy clinic and cut wait times by reorganizing the morning schedule.",
      ),
    ).toBe(true);
    const record = {
      date: "2026-12-12",
      questionId: "tell-me",
      mode: "text" as const,
      answer: "x".repeat(3000),
      at: "2026-12-12T10:00:00Z",
    };
    const once = recordDailyRep(emptyEngagement, record);
    expect(repDoneOn(once, "2026-12-12")?.answer).toHaveLength(2000);
    expect(recordDailyRep(once, { ...record, mode: "voice" })).toBe(once);
  });

  it("voice prompt is one question, no score, no hiring implication", () => {
    const prompt = buildDailyRepPrompt(questionForDay("2026-12-12"));
    expect(prompt).toContain("60-second daily rep");
    expect(prompt).toContain("Ask no other questions");
    expect(prompt).toContain("Do not give a numeric score");
  });

  it("XP kinds bank once via dedupe keys", () => {
    const first = awardXp(emptyEngagement, "daily_rep", { dedupeKey: "daily-rep:2026-12-12" });
    expect(first.xp).toBe(XP_AWARDS.daily_rep);
    const again = awardXp(first.engagement, "daily_rep", { dedupeKey: "daily-rep:2026-12-12" });
    expect(again.awarded).toBe(false);
    expect(again.xp).toBe(0);
  });

  it("daily reps survive sanitize + merge, malformed rows dropped", () => {
    const clean = sanitizeEngagement({
      dailyReps: [
        { date: "2026-12-12", questionId: "tell-me", mode: "voice", answer: "hi", at: "t" },
        { date: "not-a-date", questionId: "x", mode: "text", answer: "", at: "t" },
        { date: "2026-12-11", questionId: "mistake", mode: "bogus", answer: "yo", at: "t" },
      ],
    });
    expect(clean.dailyReps).toHaveLength(2);
    expect(clean.dailyReps[1]?.mode).toBe("text");
    const merged = mergeEngagement(clean, emptyEngagement);
    expect(merged.dailyReps).toHaveLength(2);
  });

  it("voice token request carries the daily_rep purpose", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ token: "tok" }), { status: 200 }));
    await requestVoiceToken(
      {
        supabaseUrl: "https://project.supabase.co",
        supabaseKey: "public-key",
        getSession: async () =>
          ({ access_token: "a", refresh_token: "r", user: { id: "u1" } }) as never,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
      "daily_rep",
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ body: JSON.stringify({ purpose: "daily_rep" }) }),
    );
  });
});

describe("free-tier softening", () => {
  it("gate: pro scores, free unspent warns, free spent coaches", () => {
    expect(scoreGate({ plan: "pro", freeScoreUsedAt: "2026-01-01" })).toEqual({ kind: "pro" });
    expect(scoreGate({ plan: "free" })).toEqual({ kind: "free-score" });
    expect(scoreGate({ plan: "free", freeScoreUsedAt: "2026-01-01" })).toEqual({
      kind: "coaching",
    });
  });

  it("coaching feedback shape rejects numeric fields", () => {
    const good = {
      summary: "Solid evidence overall.",
      strengths: ["Clear care-coordination examples"],
      gaps: ["No metrics yet"],
      actionPlan: [{ step: "Add numbers", timeline: "today", action: "Quantify panel size" }],
    };
    expect(isCoachingFeedback(good)).toBe(true);
    expect(isCoachingFeedback({ ...good, score: 72 })).toBe(false);
    expect(isCoachingFeedback({ ...good, decision: "interview" })).toBe(false);
  });

  const row = (status: string): EntitlementRow => ({
    user_id: "u1",
    stripe_customer_id: null,
    stripe_subscription_id: null,
    status,
    price_id: null,
    current_period_end: null,
    cancel_at_period_end: false,
    free_score_used_at: "2026-01-01T00:00:00Z",
  });

  it("coaching budgets by tier; unavailable store never becomes Pro", () => {
    expect(coachingDecision({ userId: null, row: null, entitlementAvailable: true }).budget).toBe(
      "anonymous",
    );
    expect(
      coachingDecision({ userId: "u1", row: row("active"), entitlementAvailable: true }).budget,
    ).toBe("pro");
    expect(
      coachingDecision({ userId: "u1", row: row("canceled"), entitlementAvailable: true }).budget,
    ).toBe("free");
    expect(
      coachingDecision({ userId: "u1", row: row("active"), entitlementAvailable: false }).budget,
    ).toBe("entitlement-unavailable");
  });
});
