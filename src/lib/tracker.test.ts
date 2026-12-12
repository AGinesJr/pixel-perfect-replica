import { describe, expect, it } from "vitest";
import {
  addTrackerEntry,
  deleteTrackerEntry,
  editTrackerEntry,
  entryFromDraft,
  mergeTrackerEntries,
  moveTrackerStage,
  normalizeTrackerUrl,
  sanitizeTracker,
  splitTrackerRows,
  staleTrackerEntries,
  trackerRowsToPush,
  validateTrackerDraft,
  type TrackerEntry,
} from "./tracker";
import { reconcileCloudProgress } from "./supabase";
import { emptyProgress } from "./progress";

const entry = (over: Partial<TrackerEntry> = {}): TrackerEntry => ({
  id: "e1",
  title: "Care Coordinator",
  company: "Acme Health",
  stage: "Applied",
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...over,
});

describe("tracker url safety", () => {
  it("keeps http(s) links and drops dangerous schemes", () => {
    expect(normalizeTrackerUrl("https://example.com/jobs/1")).toBe("https://example.com/jobs/1");
    expect(normalizeTrackerUrl("javascript:alert(1)")).toBeUndefined();
    expect(normalizeTrackerUrl("data:text/html,hi")).toBeUndefined();
    expect(normalizeTrackerUrl("//example.com/jobs")).toBeUndefined();
    expect(normalizeTrackerUrl("not a url")).toBeUndefined();
    expect(normalizeTrackerUrl("")).toBeUndefined();
  });

  it("sanitize drops unsafe urls, bad stages, dupes, and title-less rows", () => {
    const cleaned = sanitizeTracker([
      {
        id: "a",
        title: "Nurse",
        company: "Clinic",
        url: "javascript:alert(1)",
        stage: "Bogus",
        notes: "call Sam",
        updatedAt: "2026-12-01T00:00:00Z",
      },
      { id: "a", title: "Dupe", company: "Clinic" },
      { id: "b", title: "", company: "Clinic" },
      "junk",
      null,
    ]);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0]).toMatchObject({ id: "a", stage: "Saved", notes: "call Sam" });
    expect(cleaned[0]?.url).toBeUndefined();
  });
});

describe("tracker mutations", () => {
  it("validates drafts", () => {
    expect(validateTrackerDraft({ title: "", company: "Acme", stage: "Saved" })).toMatch(/title/);
    expect(validateTrackerDraft({ title: "Nurse", company: "", stage: "Saved" })).toMatch(
      /company/,
    );
    expect(
      validateTrackerDraft({
        title: "Nurse",
        company: "Acme",
        url: "javascript:x",
        stage: "Saved",
      }),
    ).toMatch(/link/);
    expect(
      validateTrackerDraft({
        title: "Nurse",
        company: "Acme",
        url: "https://example.com",
        stage: "Saved",
      }),
    ).toBeNull();
  });

  it("edit/move/delete update fields, timestamp, and tombstones", () => {
    const now = new Date("2026-12-12T00:00:00.000Z");
    const edited = editTrackerEntry(
      [entry()],
      "e1",
      {
        title: "Senior Care Coordinator",
        company: "Acme Health",
        url: "https://example.com/jobs/9",
        notes: "Recruiter: Sam",
        stage: "Interview",
      },
      now,
    );
    expect(edited[0]).toMatchObject({
      title: "Senior Care Coordinator",
      stage: "Interview",
      url: "https://example.com/jobs/9",
      notes: "Recruiter: Sam",
      updatedAt: now.toISOString(),
    });

    const moved = moveTrackerStage([entry()], "e1", "Screening", now);
    expect(moved[0]).toMatchObject({ stage: "Screening", updatedAt: now.toISOString() });
    // No-op move keeps the old timestamp (no fake freshness for stale checks).
    expect(moveTrackerStage([entry()], "e1", "Applied", now)[0]?.updatedAt).toBe(entry().updatedAt);

    const deleted = deleteTrackerEntry([entry()], ["old"], "e1");
    expect(deleted.tracker).toEqual([]);
    expect(deleted.deletedTrackerIds).toEqual(["old", "e1"]);

    // Re-adding a tombstoned id clears the tombstone.
    const readded = addTrackerEntry(
      [],
      entryFromDraft("e1", { title: "Nurse", company: "Clinic", stage: "Saved" }, now),
      deleted.deletedTrackerIds,
    );
    expect(readded.deletedTrackerIds).toEqual(["old"]);
    expect(readded.tracker).toHaveLength(1);
  });
});

describe("tracker merge (local-first, tombstones)", () => {
  it("newer edit wins, tombstones never resurrect", () => {
    const local = [
      entry({ stage: "Interview", updatedAt: "2026-12-10T00:00:00Z" }),
      entry({ id: "gone" }),
    ];
    const cloud = [
      entry({ stage: "Applied", updatedAt: "2026-12-01T00:00:00Z" }),
      entry({ id: "cloud-only", title: "Driver" }),
    ];
    const merged = mergeTrackerEntries(local, cloud, ["gone"]);
    expect(merged.map((t) => t.id).sort()).toEqual(["cloud-only", "e1"]);
    expect(merged.find((t) => t.id === "e1")?.stage).toBe("Interview");
  });

  it("cloud rows split into entries + tombstones", () => {
    const { entries, tombstoneIds } = splitTrackerRows([
      {
        entry_id: "a",
        title: "Nurse",
        company: "Clinic",
        stage: "Applied",
        entry_updated_at: "2026-12-01T00:00:00Z",
        deleted_at: null,
      },
      {
        entry_id: "b",
        title: "",
        company: "",
        stage: "Saved",
        entry_updated_at: "2026-12-02T00:00:00Z",
        deleted_at: "2026-12-02T00:00:00Z",
      },
      {
        entry_id: "c",
        title: "Bad stage",
        company: "X",
        stage: "Nope",
        entry_updated_at: "2026-12-01T00:00:00Z",
        deleted_at: null,
      },
    ]);
    expect(entries.map((t) => t.id)).toEqual(["a", "c"]);
    expect(entries[1]?.stage).toBe("Saved");
    expect(tombstoneIds).toEqual(["b"]);
  });

  it("rowsToPush never overwrites a newer cloud edit or resurrects a newer delete", () => {
    const rows = trackerRowsToPush(
      "user-1",
      [
        entry({ updatedAt: "2026-12-01T00:00:00Z" }),
        entry({ id: "fresh", updatedAt: "2026-12-11T00:00:00Z" }),
      ],
      ["deleted-locally", "edited-elsewhere", "already-gone"],
      [
        {
          entry_id: "e1",
          title: "Care Coordinator",
          company: "Acme",
          stage: "Offer",
          entry_updated_at: "2026-12-10T00:00:00Z",
          deleted_at: null,
        },
        {
          entry_id: "edited-elsewhere",
          title: "Nurse",
          company: "Clinic",
          stage: "Interview",
          entry_updated_at: "2026-12-11T00:00:00Z",
          deleted_at: null,
        },
        {
          entry_id: "already-gone",
          title: "",
          company: "",
          stage: "Saved",
          entry_updated_at: "2026-12-09T00:00:00Z",
          deleted_at: "2026-12-09T00:00:00Z",
        },
      ],
      "2026-12-05T00:00:00Z",
      new Date("2026-12-12T00:00:00Z"),
    );
    const ids = rows.map((r) => r.entry_id).sort();
    expect(ids).toEqual(["deleted-locally", "fresh"]);
    expect(rows.find((r) => r.entry_id === "deleted-locally")?.deleted_at).toBe(
      "2026-12-12T00:00:00.000Z",
    );
    expect(rows.find((r) => r.entry_id === "fresh")?.deleted_at).toBeNull();
  });
});

describe("stale-stage nudge", () => {
  it("flags >7 days in non-terminal stages only, oldest first", () => {
    const now = new Date("2026-12-12T00:00:00Z");
    const stale = staleTrackerEntries(
      [
        entry({ id: "old-applied", updatedAt: "2026-12-01T00:00:00Z" }),
        entry({ id: "exactly-7", updatedAt: "2026-12-05T00:00:00Z" }),
        entry({ id: "fresh", updatedAt: "2026-12-11T00:00:00Z" }),
        entry({ id: "rejected-old", stage: "Rejected", updatedAt: "2026-11-01T00:00:00Z" }),
        entry({ id: "accepted-old", stage: "Accepted", updatedAt: "2026-11-01T00:00:00Z" }),
        entry({ id: "older-saved", stage: "Saved", updatedAt: "2026-11-20T00:00:00Z" }),
      ],
      now,
    );
    expect(stale.map((s) => s.entry.id)).toEqual(["older-saved", "old-applied"]);
    expect(stale[1]?.daysInStage).toBe(11);
    expect(stale[1]?.suggestion).toMatch(/follow-up/);
  });
});

describe("cloud reconcile with tracker table", () => {
  const profile = {
    display_name: "",
    resume_text: "",
    contact_email: "",
    phone: "",
    city: "",
    state: "",
    zip_code: "",
    avatar_data_url: "",
  };
  const practice = {
    saved_jobs: [],
    applications: [],
    tracker: [entry({ id: "jsonb-only" })],
    tombstones: { tracker: ["jsonb-tomb"] },
  };

  it("prefers tracker_entries rows and unions tombstones", () => {
    const result = reconcileCloudProgress(
      { ...emptyProgress },
      [profile],
      [practice],
      [
        {
          entry_id: "row-1",
          title: "Driver",
          company: "Fleet Co",
          stage: "Screening",
          entry_updated_at: "2026-12-10T00:00:00Z",
          deleted_at: null,
        },
        {
          entry_id: "row-gone",
          title: "",
          company: "",
          stage: "Saved",
          entry_updated_at: "2026-12-10T00:00:00Z",
          deleted_at: "2026-12-10T00:00:00Z",
        },
      ],
    );
    expect(result?.progress.tracker.map((t) => t.id)).toEqual(["row-1"]);
    expect(result?.progress.deletedTrackerIds?.sort()).toEqual(["jsonb-tomb", "row-gone"]);
  });

  it("falls back to Tier 1 JSONB when the table is not applied yet", () => {
    const result = reconcileCloudProgress({ ...emptyProgress }, [profile], [practice], null);
    expect(result?.progress.tracker.map((t) => t.id)).toEqual(["jsonb-only"]);
    expect(result?.progress.deletedTrackerIds).toEqual(["jsonb-tomb"]);
  });

  it("flags repair when local entries have not reached the table yet", () => {
    const local = { ...emptyProgress, tracker: [entry({ id: "local-only" })] };
    const result = reconcileCloudProgress(
      local,
      [profile],
      [{ saved_jobs: [], applications: [] }],
      [],
    );
    expect(result?.needsRepair).toBe(true);
  });
});
