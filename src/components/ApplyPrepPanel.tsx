import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { PackageCheck, Sparkles } from "lucide-react";
import { applyPrepPackage } from "@/lib/ai.functions";
import {
  findTrackerEntryForJob,
  isValidPrepPackage,
  mergePrepIntoNotes,
  prepDedupeKey,
  type PrepPackage,
} from "@/lib/apply-prep";
import { applyTarget, upsertTrackerEntry, type GuidedJob } from "@/lib/guided-apply";
import { applyAward, type ProgressState } from "@/lib/progress";
import { getValidSession } from "@/lib/supabase";
import { CopyBlock } from "@/components/CopyBlock";
import { UpgradeCta } from "@/components/UpgradeCta";

type Props = {
  job: GuidedJob;
  state: ProgressState;
  update: (fn: (s: ProgressState) => ProgressState) => void;
};

/**
 * Apply-with-prep (Tier 3): one tap turns a real job + your resume into
 * tailored bullets, a cover draft, and 3 likely interview questions,
 * saved into the tracker entry for this job. The AI package is a paid
 * depth feature (server-gated, rate-limited); the free path stays the
 * local guided-apply drafts above — no AI, no cost, still useful.
 */
export function ApplyPrepPanel({ job, state, update }: Props) {
  const generate = useServerFn(applyPrepPackage);
  const [pkg, setPkg] = useState<PrepPackage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const hasResume = state.resume.trim().length >= 20;

  async function run() {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const result = await generate({
        data: {
          job: {
            title: job.title,
            company: job.company,
            ...(job.location ? { location: job.location } : {}),
            ...(job.description
              ? {
                  description: job.description
                    .replace(/<[^>]*>/g, " ")
                    .replace(/\s+/g, " ")
                    .trim()
                    .slice(0, 12000),
                }
              : {}),
            ...(job.required?.length ? { required: job.required.slice(0, 30) } : {}),
          },
          resume: state.resume.slice(0, 15000),
          ...(state.name.trim() ? { name: state.name.trim() } : {}),
          accessToken: (await getValidSession())?.access_token,
        },
      });
      if (!isValidPrepPackage(result)) {
        throw new Error("The prep package came back incomplete. Please try again.");
      }
      setPkg(result);
      // Save into the tracker entry for this job (existing store API),
      // preserving its stage and any notes already there.
      const target = applyTarget(job);
      const url = target.kind === "employer" ? target.url : undefined;
      update((s) => {
        const existing = findTrackerEntryForJob(s.tracker, job, url);
        const upserted = upsertTrackerEntry(s.tracker, {
          title: job.title,
          company: job.company,
          url,
          stage: existing?.stage ?? "Saved",
          notes: mergePrepIntoNotes(existing?.notes, job, result),
        });
        return applyAward({ ...s, tracker: upserted.tracker }, "prep_package", {
          dedupeKey: prepDedupeKey(job, url),
          label: "Prep package saved to tracker",
        });
      });
      setSaved(true);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not build the prep package. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label={`Apply-with-prep package for ${job.title}`}
      className="mt-5 rounded-xl border border-primary/30 bg-primary/5 p-5"
    >
      <h4 className="flex items-center gap-2 font-bold">
        <Sparkles className="h-5 w-5 text-primary" aria-hidden="true" />
        Apply-with-prep package
      </h4>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        One tap: tailored resume bullets, a cover draft, and the 3 interview questions this role is
        most likely to ask — built only from your resume (unknowns stay [bracketed], never invented)
        and saved to your tracker.
      </p>

      {state.plan !== "pro" ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm leading-6 text-muted-foreground">
            The free path stays open: the guided-apply drafts and checklist above are built locally
            from your resume at no cost. The AI prep package is the paid shortcut.
          </p>
          <UpgradeCta feature="Apply-with-prep packages" />
        </div>
      ) : !hasResume ? (
        <p className="mt-4 text-sm leading-6 text-muted-foreground">
          Add your resume first so the package is built from your real experience.{" "}
          <Link to="/profile" className="font-semibold text-primary underline">
            Open Resume Studio
          </Link>
        </p>
      ) : (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => void run()}
            disabled={busy}
            className="inline-flex h-11 items-center gap-2 rounded-md bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            <PackageCheck className="h-4 w-4" aria-hidden="true" />
            {busy ? "Building your package…" : pkg ? "Regenerate package" : "Build my prep package"}
          </button>
          {saved && (
            <p role="status" className="mt-2 text-sm text-muted-foreground">
              Saved to your tracker.{" "}
              <Link to="/dashboard" className="font-semibold text-primary underline">
                View tracker
              </Link>
            </p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {pkg && (
        <div className="mt-5 space-y-4">
          <CopyBlock
            title="Tailored resume bullets"
            text={pkg.bullets.map((bullet) => `• ${bullet}`).join("\n")}
          />
          <CopyBlock title="Cover draft" text={pkg.coverDraft} />
          <div className="rounded-lg border bg-background p-4">
            <h4 className="text-sm font-semibold">3 likely interview questions</h4>
            <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-6">
              {pkg.questions.map((question) => (
                <li key={question}>{question}</li>
              ))}
            </ol>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">
              Rehearse one a day with the daily rep on your dashboard, or run a full mock in
              Interview Prep.
            </p>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            Review before you send: anything in [brackets] is yours to fill in — it was not invented
            for you. Nothing is submitted for you; you apply on the employer's site.
          </p>
        </div>
      )}
    </section>
  );
}
