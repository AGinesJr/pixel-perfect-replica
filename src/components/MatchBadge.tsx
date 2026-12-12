import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { useMemo } from "react";
import {
  matchScoreLabel,
  scoreLiveJobMatch,
  type LiveJobMatchInput,
} from "@/lib/resume-job-matching";

/**
 * Tier 3 match % for real job cards. Computed locally from the resume
 * already on this device — no AI call, no cost, nothing uploaded.
 * No resume = honest prompt instead of a fake score.
 */
export function MatchBadge({ resume, job }: { resume: string; job: LiveJobMatchInput }) {
  const match = useMemo(
    () => scoreLiveJobMatch(resume, job),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resume, job.title, job.description, job.excerpt, (job.categories ?? []).join("|")],
  );

  if (match.state === "no-resume") {
    return (
      <p className="mt-3 text-xs leading-5 text-muted-foreground">
        <Link
          to="/profile"
          className="relative z-10 font-semibold text-primary underline underline-offset-2"
        >
          Add your resume
        </Link>{" "}
        to see your match % on every job.
      </p>
    );
  }
  if (match.state === "insufficient-job-text") {
    return (
      <p className="mt-3 text-xs leading-5 text-muted-foreground">
        Not enough detail in this listing to score a match.
      </p>
    );
  }
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2.5 py-1 text-xs font-bold tabular-nums text-success"
          aria-label={`${match.score} percent keyword match with your resume`}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          {match.score}% match
        </span>
        <span className="text-xs text-muted-foreground">{matchScoreLabel(match.score)}</span>
      </div>
      {match.chips.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Why you fit">
          {match.chips.map((chip) => (
            <li
              key={chip}
              className="rounded-full border border-success/30 bg-success/5 px-2 py-0.5 text-xs font-medium text-foreground/85"
            >
              {chip}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
        Keyword overlap with your resume, scored on this device — not a hiring prediction.
      </p>
    </div>
  );
}
