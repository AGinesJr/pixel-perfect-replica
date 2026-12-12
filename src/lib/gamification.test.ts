import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  achievementProgress,
  awardXp,
  dayKey,
  decideShortlist,
  deckRemaining,
  emptyEngagement,
  ledgerXp,
  mergeEngagement,
  nextBestAction,
  questForDay,
  sanitizeEngagement,
  scoreDelta,
  streakFor,
  XP_AWARDS,
  type EngagementState,
} from "./gamification";
import { applyAward, emptyProgress, mergeProgress, xpFor } from "./progress";

const at = (iso: string) => new Date(iso);

describe("XP ledger", () => {
  it("awards XP once per dedupe key and records the activity day", () => {
    const first = awardXp(emptyEngagement, "save_job", {
      dedupeKey: "save:job-1",
      now: at("2026-12-12T10:00:00"),
    });
    expect(first.awarded).toBe(true);
    expect(first.xp).toBe(XP_AWARDS.save_job);
    expect(first.engagement.activityDays).toEqual(["2026-12-12"]);

    const again = awardXp(first.engagement, "save_job", {
      dedupeKey: "save:job-1",
      now: at("2026-12-13T10:00:00"),
    });
    expect(again.awarded).toBe(false);
    expect(again.xp).toBe(0);
    expect(ledgerXp(again.engagement)).toBe(XP_AWARDS.save_job);
    // Activity still counts even when XP dedupes.
    expect(again.engagement.activityDays).toEqual(["2026-12-12", "2026-12-13"]);
  });

  it("derived score/interview events never double-count in xpFor", () => {
    const base = {
      ...emptyProgress,
      applications: [
        {
          id: "a1",
          jobId: "j1",
          submittedAt: "2026-12-12T10:00:00.000Z",
          resume: "r",
          coverLetter: "",
          evaluation: {
            decision: "interview" as const,
            score: 80,
            summary: "s",
            strengths: [],
            gaps: [],
            criteria: [],
          },
        },
      ],
    };
    const before = xpFor(base);
    const after = applyAward(base, "score_application", {
      dedupeKey: "score:a1",
      label: "Scored",
      silent: true,
    });
    // Ledger event exists (streak/quest), XP total unchanged unless a
    // daily-quest bonus also fired for that kind today.
    expect(after.engagement?.xpEvents.some((e) => e.kind === "score_application" && e.derived)).toBe(true);
    const questBonus = after.engagement?.xpEvents.some((e) => e.kind === "daily_quest")
      ? XP_AWARDS.daily_quest
      : 0;
    expect(xpFor(after)).toBe(before + questBonus);
  });

  it("bonus kinds add to xpFor on top of derived XP", () => {
    const after = applyAward(emptyProgress, "daily_checkin", {
      dedupeKey: "checkin:test",
      label: "Check-in",
      silent: true,
    });
    expect(xpFor(after)).toBeGreaterThanOrEqual(XP_AWARDS.daily_checkin);
  });
});

describe("daily quest", () => {
  it("is deterministic per day and rotates across the week", () => {
    expect(questForDay("2026-12-12")).toBe(questForDay("2026-12-12"));
    const ids = new Set(
      ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"].map(
        (d) => questForDay(d).id,
      ),
    );
    expect(ids.size).toBeGreaterThan(1);
  });

  it("completes with a bonus exactly once when the matching action lands", () => {
    // Find a date whose quest is save_job, then save on that date.
    let date = "";
    for (let d = 1; d <= 28; d += 1) {
      const key = `2026-12-${String(d).padStart(2, "0")}`;
      if (questForDay(key).kind === "save_job") {
        date = key;
        break;
      }
    }
    expect(date).not.toBe("");
    const result = awardXp(emptyEngagement, "save_job", {
      dedupeKey: "save:quest-job",
      now: at(`${date}T09:00:00`),
    });
    expect(result.questCompleted?.kind).toBe("save_job");
    expect(result.xp).toBe(XP_AWARDS.save_job + XP_AWARDS.daily_quest);
    expect(result.engagement.questCompletions).toEqual([
      { date, questId: questForDay(date).id, at: expect.any(String) },
    ]);

    const second = awardXp(result.engagement, "save_job", {
      dedupeKey: "save:another",
      now: at(`${date}T10:00:00`),
    });
    expect(second.questCompleted).toBeNull();
    expect(second.xp).toBe(XP_AWARDS.save_job);
  });

  it("does not complete for a non-matching action", () => {
    const quest = questForDay("2026-12-12");
    const other = quest.kind === "gap_fixed" ? "save_job" : "gap_fixed";
    const result = awardXp(emptyEngagement, other, {
      dedupeKey: "other:1",
      now: at("2026-12-12T09:00:00"),
    });
    expect(result.questCompleted).toBeNull();
  });
});

describe("streaks", () => {
  it("counts consecutive days ending today", () => {
    const info = streakFor(["2026-12-10", "2026-12-11", "2026-12-12"], "2026-12-12");
    expect(info).toMatchObject({ current: 3, best: 3, activeToday: true, atRisk: false });
  });

  it("stays alive (at risk) when today has no activity yet", () => {
    const info = streakFor(["2026-12-10", "2026-12-11"], "2026-12-12");
    expect(info).toMatchObject({ current: 2, activeToday: false, atRisk: true });
  });

  it("forgives one missed day with a freeze, but not two", () => {
    const forgiven = streakFor(["2026-12-09", "2026-12-10", "2026-12-12"], "2026-12-12");
    expect(forgiven.current).toBe(3);
    expect(forgiven.freezeUsed).toBe(true);

    const broken = streakFor(["2026-12-08", "2026-12-09", "2026-12-12"], "2026-12-12");
    expect(broken.current).toBe(1);
    expect(broken.best).toBe(2);
  });

  it("handles empty and future-dated activity", () => {
    expect(streakFor([], "2026-12-12").current).toBe(0);
    expect(streakFor(["2026-12-20"], "2026-12-12").current).toBe(0);
  });

  it("dayKey uses the local calendar day", () => {
    expect(dayKey(new Date(2026, 11, 12, 23, 59))).toBe("2026-12-12");
    expect(dayKey(new Date(2026, 0, 1, 0, 1))).toBe("2026-01-01");
  });
});

describe("achievements, delta, next action", () => {
  it("reports progress counts toward each milestone", () => {
    const rows = achievementProgress({
      resumeReady: true,
      applications: 3,
      interviewInvites: 1,
      interviewsDone: 0,
      bestInterview: 0,
      savedJobs: 2,
      streak: 2,
      questsDone: 1,
    });
    expect(rows.find((r) => r.name === "Persistent")).toMatchObject({ current: 3, target: 5, done: false });
    expect(rows.find((r) => r.name === "Got the call")?.done).toBe(true);
    expect(rows.find((r) => r.name === "On a roll")).toMatchObject({ current: 2, target: 3 });
  });

  it("computes score delta vs the previous attempt", () => {
    expect(scoreDelta([62])).toBeNull();
    expect(scoreDelta([62, 74])).toBe(12);
    expect(scoreDelta([74, 70])).toBe(-4);
    expect(scoreDelta([])).toBeNull();
  });

  it("picks the state-aware next action in priority order", () => {
    const quest = questForDay("2026-12-12");
    const base = {
      hasResume: true,
      freeScoreAvailable: false,
      pendingInterviewId: null,
      applications: 1,
      quest,
      questDone: true,
      trackerCount: 1,
    };
    expect(nextBestAction({ ...base, hasResume: false }).to).toBe("/profile");
    expect(nextBestAction({ ...base, pendingInterviewId: "a9" })).toMatchObject({
      to: "/interview/$id",
      applicationId: "a9",
    });
    expect(nextBestAction({ ...base, freeScoreAvailable: true, applications: 0 }).title).toMatch(/free score/i);
    expect(nextBestAction({ ...base, questDone: false }).title).toMatch(/quest/i);
    expect(nextBestAction({ ...base, trackerCount: 0 }).to).toBe("/search-jobs");
  });
});

describe("shortlist deck + merge + sanitize", () => {
  const job = { id: "live-1", title: "Coordinator", company: "Acme", savedAt: "2026-12-12T00:00:00Z" };

  it("save keeps a snapshot, skip hides, deck excludes decided", () => {
    const saved = decideShortlist(emptyEngagement, job, "save");
    expect(saved.shortlistSaved).toEqual([job]);
    expect(deckRemaining([{ id: "live-1" }, { id: "live-2" }], saved)).toEqual([{ id: "live-2" }]);

    const skipped = decideShortlist(emptyEngagement, job, "skip");
    expect(skipped.shortlistSkippedIds).toEqual(["live-1"]);
    expect(deckRemaining([{ id: "live-1" }], skipped)).toEqual([]);
  });

  it("merge unions XP/quests/days and saved wins over skipped", () => {
    const a: EngagementState = {
      ...emptyEngagement,
      activityDays: ["2026-12-11"],
      shortlistSkippedIds: ["live-1"],
    };
    const b: EngagementState = {
      ...emptyEngagement,
      activityDays: ["2026-12-12"],
      shortlistSaved: [job],
      xpEvents: [
        { id: "save:live-1", kind: "save_job", xp: 5, at: "2026-12-12T00:00:00Z", dedupeKey: "save:live-1" },
      ],
    };
    const merged = mergeEngagement(a, b);
    expect(merged.activityDays).toEqual(["2026-12-11", "2026-12-12"]);
    expect(merged.shortlistSaved).toEqual([job]);
    expect(merged.shortlistSkippedIds).toEqual([]);
    expect(ledgerXp(merged)).toBe(5);

    // Same dedupe key on both sides counts once.
    const both = mergeEngagement(b, b);
    expect(both.xpEvents).toHaveLength(1);
  });

  it("mergeProgress carries engagement across local/cloud", () => {
    const local = { ...emptyProgress, engagement: { ...emptyEngagement, activityDays: ["2026-12-12"] } };
    const cloud = { ...emptyProgress, engagement: { ...emptyEngagement, activityDays: ["2026-12-11"] } };
    expect(mergeProgress(local, cloud).engagement?.activityDays).toEqual(["2026-12-11", "2026-12-12"]);
  });

  it("sanitize rejects malformed engagement JSON", () => {
    expect(sanitizeEngagement(null)).toEqual(emptyEngagement);
    const dirty = sanitizeEngagement({
      xpEvents: [
        { kind: "save_job", xp: 99999, dedupeKey: "save:x", at: "t" },
        { kind: "bogus", xp: 5, dedupeKey: "nope" },
        "junk",
      ],
      activityDays: ["2026-12-12", "not-a-day", 42],
      shortlistSaved: [{ id: "1", title: "T", company: "C", url: "javascript:alert(1)" }],
    });
    expect(dirty.xpEvents).toHaveLength(1);
    expect(dirty.xpEvents[0]?.xp).toBeLessThanOrEqual(1000);
    expect(dirty.activityDays).toEqual(["2026-12-12"]);
    expect(dirty.shortlistSaved[0]?.url).toBeUndefined();
  });
});

describe("PWA shell guardrails", () => {
  const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

  it("manifest is Badgester, dark-first, maskable, standalone", () => {
    const manifest = JSON.parse(read("public/manifest.webmanifest")) as {
      name: string;
      short_name: string;
      display: string;
      theme_color: string;
      icons: { purpose: string; sizes: string }[];
    };
    expect(manifest.name).toMatch(/Badgester/);
    expect(manifest.short_name).toBe("Badgester");
    expect(manifest.display).toBe("standalone");
    expect(manifest.theme_color).toBe("#0B1220");
    expect(manifest.icons.some((i) => i.purpose === "maskable" && i.sizes === "512x512")).toBe(true);
  });

  it("service worker never caches authed/API traffic", () => {
    const sw = read("public/sw.js");
    expect(sw).toContain("/offline.html");
    // Cross-origin and non-GET are untouched; only shell assets cached.
    expect(sw).toContain("url.origin !== self.location.origin");
    expect(sw).toContain('request.method !== "GET"');
    expect(sw).toContain("isShellAsset(url)");
    expect(sw).not.toMatch(/supabase|rest\/v1|auth\/v1/);
  });
});
