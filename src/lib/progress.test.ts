import { describe, expect, it } from "vitest";
import { achievements, emptyProgress, levelFor, mergeProgress, sanitizeProgress, xpFor, type ProgressState } from "./progress";
import { reconcileCloudProgress } from "./supabase";

const emptyState: ProgressState = {
  name: "",
  resume: "",
  contactEmail: "",
  phone: "",
  city: "",
  state: "",
  zipCode: "",
  avatarDataUrl: "",
  linkedinUrl: "",
  indeedUrl: "",
  handshakeUrl: "",
  portfolioUrl: "",
  shareProfileLinks: false,
  saved: [],
  applications: [],
  tracker: [],
  plan: "free",
};

const cloudProfile = (display_name: string, resume_text: string) => ({
  display_name,
  resume_text,
  contact_email: "candidate@example.com",
  phone: "555-0100",
  city: "Sanford",
  state: "FL",
  zip_code: "32771",
  avatar_data_url: "",
});

describe("career progress helpers", () => {
  it("starts at level one with no progress", () => {
    expect(xpFor(emptyState)).toBe(0);
    expect(levelFor(0)).toEqual({ level: 1, into: 0, next: 250 });
  });

  it("awards progress for a resume, application, interview invitation, and completed interview", () => {
    const state: ProgressState = {
      ...emptyState,
      resume: "x".repeat(201),
      applications: [
        {
          id: "app-1",
          jobId: "data-analyst",
          submittedAt: "2026-01-01T00:00:00.000Z",
          resume: "resume",
          coverLetter: "",
          evaluation: {
            decision: "interview",
            score: 80,
            summary: "Evidence-based practice feedback.",
            strengths: ["Relevant skills"],
            gaps: ["More detail"],
            criteria: [],
          },
          interview: {
            overall: 85,
            summary: "Good practice interview.",
            scores: [],
            improvements: ["Use a specific example"],
          },
        },
      ],
    };
    expect(xpFor(state)).toBe(360);
    expect(levelFor(360)).toEqual({ level: 2, into: 110, next: 250 });
  });

  it("marks achievements only when their conditions are met", () => {
    const initial = achievements(emptyState);
    expect(initial.every((achievement) => !achievement.done)).toBe(true);

    const state: ProgressState = {
      ...emptyState,
      resume: "x".repeat(201),
      applications: [
        {
          id: "app-1",
          jobId: "data-analyst",
          submittedAt: "2026-01-01T00:00:00.000Z",
          resume: "resume",
          coverLetter: "",
          evaluation: {
            decision: "interview",
            score: 70,
            summary: "Practice evaluation.",
            strengths: [],
            gaps: [],
            criteria: [],
          },
          interview: {
            overall: 80,
            summary: "Practice feedback.",
            scores: [],
            improvements: [],
          },
        },
      ],
    };
    const completed = achievements(state);
    expect(completed.find((achievement) => achievement.name === "Resume ready")?.done).toBe(true);
    expect(completed.find((achievement) => achievement.name === "Got the call")?.done).toBe(true);
    expect(completed.find((achievement) => achievement.name === "Interview complete")?.done).toBe(true);
    expect(completed.find((achievement) => achievement.name === "Strong performer")?.done).toBe(true);
  });
});

describe("cloud progress reconciliation", () => {
  const local: ProgressState = {
    ...emptyState,
    name: "Local name",
    resume: "Local resume",
    contactEmail: "local@example.com",
    phone: "555-0199",
    city: "Orlando",
    state: "FL",
    zipCode: "32801",
    avatarDataUrl: "local-photo",
    saved: ["local-job"],
    deletedApplicationIds: [],
    deletedTrackerIds: [],
    deletedSavedIds: [],
  };

  it("preserves local practice data when only the cloud profile exists", () => {
    const result = reconcileCloudProgress(local, [cloudProfile("Cloud name", "Cloud resume")], []);
    expect(result).toEqual({
      progress: {
        ...local,
        name: "Cloud name",
        resume: "Cloud resume",
        contactEmail: "candidate@example.com",
        phone: "555-0100",
        city: "Sanford",
        state: "FL",
        zipCode: "32771",
        avatarDataUrl: "",
      },
      needsRepair: true,
    });
  });

  it("preserves local profile data when only cloud practice data exists", () => {
    const result = reconcileCloudProgress(local, [], [{ saved_jobs: ["cloud-job"], applications: [] }]);
    expect(result).toEqual({
      progress: { ...local, saved: ["cloud-job"], applications: [] },
      needsRepair: true,
    });
  });

  it("returns null when neither cloud record exists so first sign-in can migrate local data", () => {
    expect(reconcileCloudProgress(local, [], [])).toBeNull();
  });

  it("does not request repair when both cloud records exist", () => {
    const result = reconcileCloudProgress(
      local,
      [cloudProfile("Cloud name", "Cloud resume")],
      [{ saved_jobs: ["cloud-job"], applications: [] }],
    );
    expect(result?.needsRepair).toBe(false);
    expect(result?.progress).toEqual({
      ...local,
      name: "Cloud name",
      resume: "Cloud resume",
      contactEmail: "candidate@example.com",
      phone: "555-0100",
      city: "Sanford",
      state: "FL",
      zipCode: "32771",
      avatarDataUrl: "",
      saved: ["cloud-job"],
      applications: [],
    });
  });
});

describe("sanitizeProgress", () => {
  it("rejects non-objects and validates fields", () => {
    expect(sanitizeProgress(null).applications).toEqual([]);
    expect(sanitizeProgress("x").plan).toBe("free");
    const s = sanitizeProgress({ plan: "pro", resume: 42 });
    expect(s.plan).toBe("pro");
    expect(s.resume).toBe("");
  });
  it("drops malformed applications/tracker rows", () => {
    const s = sanitizeProgress({
      applications: [{ id: "a", jobId: "j" }, { id: 1 }, null],
      tracker: [{ id: "t", title: "X", stage: "Bogus" }],
    });
    expect(s.applications).toHaveLength(1);
    expect(s.tracker[0]?.stage).toBe("Saved");
  });
});

describe("mergeProgress", () => {
  it("unions rows and honors tombstones", () => {
    const local = { ...emptyProgress, tracker: [{ id: "t1", title: "A", company: "", stage: "Saved" as const, updatedAt: "2026-01-01" }], deletedTrackerIds: ["t2"] };
    const cloud = { ...emptyProgress, tracker: [
      { id: "t2", title: "B", company: "", stage: "Saved" as const, updatedAt: "2026-01-02" },
      { id: "t3", title: "C", company: "", stage: "Applied" as const, updatedAt: "2026-01-03" },
    ] };
    const merged = mergeProgress(local, cloud);
    expect(merged.tracker.map((t) => t.id).sort()).toEqual(["t1", "t3"]);
  });
  it("newer updatedAt wins profile fields", () => {
    const local = { ...emptyProgress, resume: "new", updatedAt: "2026-02-01T00:00:00Z" };
    const cloud = { ...emptyProgress, resume: "old", updatedAt: "2026-01-01T00:00:00Z" };
    expect(mergeProgress(local, cloud).resume).toBe("new");
    expect(mergeProgress(cloud, local).resume).toBe("new");
  });
});
