/**
 * Free-tier softening (Tier 3, from the Tier 2 flag): the free score is
 * never spent by surprise, and after it is spent the loop does not end
 * at a wall — free users keep practicing with coaching-only feedback
 * (strengths, gaps, next steps; no numeric score). Pro sells depth
 * (numeric re-scoring, voice, prep packages), not access to practice.
 */
import type { ProgressState } from "./progress";

export type ScoreGate =
  /** Paid plan: numeric scoring, no warning needed. */
  | { kind: "pro" }
  /** Free plan, free score unspent: warn before spending it. */
  | { kind: "free-score" }
  /** Free plan, free score spent: coaching-only practice stays open. */
  | { kind: "coaching" };

export function scoreGate(state: Pick<ProgressState, "plan" | "freeScoreUsedAt">): ScoreGate {
  if (state.plan === "pro") return { kind: "pro" };
  if (!state.freeScoreUsedAt) return { kind: "free-score" };
  return { kind: "coaching" };
}

export const FREE_SCORE_WARNING =
  "This uses your one free numeric score. Make it count: check your resume is the version you want judged. " +
  "After it, practice stays free with coaching feedback (strengths and gaps, no number) — Pro unlocks numeric re-scoring.";

export const COACHING_EXPLAINER =
  "Your free numeric score is used, but practice is not over. Coaching feedback is free: " +
  "you get your strengths, your gaps, and a fix-it plan for this role — just no numeric score or decision. " +
  "Pro ($19.99/month) unlocks numeric re-scoring so you can watch the number move.";

/** Coaching result shape: deliberately no numeric fields anywhere. */
export type CoachingFeedback = {
  summary: string;
  strengths: string[];
  gaps: string[];
  actionPlan: { step: string; timeline: string; action: string }[];
};

export function isCoachingFeedback(value: unknown): value is CoachingFeedback {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if ("score" in v || "decision" in v || "overall" in v) return false;
  const strings = (x: unknown) =>
    Array.isArray(x) && x.every((item) => typeof item === "string" && item.trim().length > 0);
  return (
    typeof v["summary"] === "string" &&
    strings(v["strengths"]) &&
    strings(v["gaps"]) &&
    Array.isArray(v["actionPlan"]) &&
    (v["actionPlan"] as unknown[]).every(
      (item) =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as Record<string, unknown>)["step"] === "string" &&
        typeof (item as Record<string, unknown>)["action"] === "string",
    )
  );
}
