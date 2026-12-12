import { describe, expect, it } from "vitest";
import { matchScoreLabel, rankJobsForResume, scoreLiveJobMatch } from "./resume-job-matching";
import { jobs } from "./data";

describe("resume matching", () => {
  it("returns no matches for an empty resume", () => {
    expect(rankJobsForResume(" ", jobs)).toEqual([]);
  });
  it("limits the number of returned matches", () => {
    expect(rankJobsForResume("Excel customer service", jobs, 2)).toHaveLength(2);
  });
});

describe("live job match % (Tier 3)", () => {
  const resume = [
    "Care coordinator with five years in patient intake, insurance verification,",
    "prior authorization, HIPAA documentation, scheduling, and customer service.",
    "Daily work in Epic EHR, Excel tracking, phone triage, and referral coordination",
    "for a busy multi-site clinic. Known for calm de-escalation and accurate records.",
  ].join(" ");
  const job = {
    title: "Care Coordinator",
    description:
      "Coordinate patient intake and scheduling. Verify insurance, handle prior authorization, " +
      "document in Epic EHR, follow HIPAA rules, and provide customer service by phone.",
    categories: ["Healthcare", "Customer Service", "Scheduling"],
  };

  it("scores keyword overlap locally with why-you-fit chips", () => {
    const match = scoreLiveJobMatch(resume, job);
    expect(match.state).toBe("scored");
    if (match.state !== "scored") throw new Error("expected scored");
    expect(match.score).toBeGreaterThanOrEqual(50);
    expect(match.score).toBeLessThanOrEqual(100);
    expect(match.chips).toContain("Customer Service");
    expect(match.chips.length).toBeLessThanOrEqual(4);
  });

  it("unrelated job scores low, not zero-inflated", () => {
    const match = scoreLiveJobMatch(resume, {
      title: "Kubernetes Platform Engineer",
      description: "Operate Kubernetes clusters, Terraform modules, Go services, Prometheus alerts, and AWS networking for distributed systems.",
      categories: ["DevOps"],
    });
    expect(match.state).toBe("scored");
    if (match.state !== "scored") throw new Error("expected scored");
    expect(match.score).toBeLessThan(20);
  });

  it("no resume means no score (honest state, never a fake number)", () => {
    expect(scoreLiveJobMatch("", job)).toEqual({ state: "no-resume", score: null, chips: [] });
    expect(scoreLiveJobMatch("short resume", job).state).toBe("no-resume");
  });

  it("thin listing text means no score", () => {
    expect(scoreLiveJobMatch(resume, { title: "Helper" }).state).toBe("insufficient-job-text");
    expect(scoreLiveJobMatch(resume, {}).state).toBe("insufficient-job-text");
  });

  it("labels stay keyword-honest", () => {
    expect(matchScoreLabel(80)).toMatch(/keyword/);
    expect(matchScoreLabel(5)).toMatch(/keyword/);
  });
});
