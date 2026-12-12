import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getPracticeJobById } from "@/lib/practice-jobs";
import { applyAward, useProgress, scoreHistoryFor, type PracticeMode } from "@/lib/progress";
import { UpgradeCta } from "@/components/UpgradeCta";
import { coachingFeedback, evaluateApplication } from "@/lib/ai.functions";
import {
  COACHING_EXPLAINER,
  FREE_SCORE_WARNING,
  isCoachingFeedback,
  scoreGate,
  type CoachingFeedback,
} from "@/lib/free-tier";
import { dayKey } from "@/lib/gamification";
import { jobPayload } from "@/lib/job-payload";
import { getValidSession } from "@/lib/supabase";

export const Route = createFileRoute("/apply/$id")({
  loader: async ({ params }) => {
    // Same source as job detail (DB catalog first, bundled fallback).
    const job = await getPracticeJobById(params.id);
    if (!job) throw notFound();
    return { job };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: loaderData ? `Apply: ${loaderData.job.title} — Badgester` : "Apply — Badgester" },
      { name: "description", content: "Submit a practice application and get screened by an AI recruiter." },
      { property: "og:title", content: "Apply — Badgester" },
      { property: "og:description", content: "Submit a practice application and get screened by an AI recruiter." },
    ],
  }),
  component: Apply,
});

function Apply() {
  const { job } = Route.useLoaderData();
  const { state, update, ready } = useProgress();
  const [mode, setMode] = useState<PracticeMode>("training");
  const [resume, setResume] = useState("");
  const [cover, setCover] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [coaching, setCoaching] = useState<CoachingFeedback | null>(null);
  const evaluate = useServerFn(evaluateApplication);
  const coach = useServerFn(coachingFeedback);
  const gate = scoreGate(state);
  const nav = useNavigate();
  useEffect(() => {
    setAcknowledged(false);
    setCoaching(null);
    if (!ready) return;
    // Reapplications are new records, prefilled from the latest attempt for this job.
    const previous = state.applications.find((application) => application.jobId === job.id);
    if (previous) {
      setResume(previous.resume || state.resume);
      setCover(previous.coverLetter || "");
      setMode(previous.mode || "training");
    } else if (!resume) {
      setResume(state.resume);
    }
  }, [ready, job.id]); // eslint-disable-line

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      if (gate.kind === "coaching") {
        // Free practice after the free score: coaching only, no numeric
        // score, no application record (so score history/XP stay honest).
        const result = await coach({ data: { job: jobPayload(job), resume, coverLetter: cover, accessToken: (await getValidSession())?.access_token } });
        if (!isCoachingFeedback(result)) throw new Error("Coaching feedback came back incomplete. Please try again.");
        setCoaching(result);
        update((s) => applyAward(s, "coaching_rep", {
          dedupeKey: `coaching:${dayKey(new Date())}`,
          label: "Coaching practice complete",
        }));
        return;
      }
      const evaluation = await evaluate({ data: { job: jobPayload(job), resume, coverLetter: cover, mode, accessToken: (await getValidSession())?.access_token } });
      const id = crypto.randomUUID();
      update((s) => applyAward({
        ...s,
        resume: s.resume || resume,
        ...(s.plan !== "pro" && !s.freeScoreUsedAt ? { freeScoreUsedAt: new Date().toISOString() } : {}),
        // Always append a distinct application ID. Earlier attempts and their scores remain untouched.
        applications: [
          { id, jobId: job.id, jobSnapshot: job, submittedAt: new Date().toISOString(), mode, resume, coverLetter: cover, evaluation },
          ...s.applications,
        ],
      }, "score_application", { dedupeKey: `score:${id}`, label: `Scored ${evaluation.score}/100` }));
      nav({ to: "/applications/$id", params: { id } });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    } finally { setBusy(false); }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <Link to="/jobs/$id" params={{ id: job.id }} className="text-sm text-muted-foreground">← Back to job</Link>
      <h1 className="mt-3 text-3xl font-bold">Apply to {job.title}</h1>
      <p className="text-muted-foreground">{job.employer} · {job.location}</p>
      {ready && gate.kind === "coaching" && (
        <div className="mt-6 space-y-4">
          <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
            <p className="font-semibold">Coaching practice stays free</p>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {COACHING_EXPLAINER}
              {scoreHistoryFor(state, job.id).length > 0 && (
                <> Your scores for this role so far: {scoreHistoryFor(state, job.id).map((h) => h.score).join(" → ")}.</>
              )}
            </p>
          </div>
          <UpgradeCta feature="Numeric re-scoring" />
        </div>
      )}
      {ready && gate.kind === "free-score" && (
        <div role="note" className="mt-6 rounded-lg border border-warning/40 bg-warning/10 p-4">
          <p className="font-semibold">Before you spend your free score</p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{FREE_SCORE_WARNING}</p>
        </div>
      )}
      <form onSubmit={submit} className="mt-6 space-y-5 rounded-lg border bg-card p-6">
        {gate.kind !== "coaching" && (
        <fieldset className="space-y-3">
          <legend className="font-semibold">Choose your practice mode</legend>
          <p className="text-sm text-muted-foreground">Training is the default. Your feedback stays private to your account.</p>
          <label className="flex cursor-pointer gap-3 rounded-md border p-3">
            <input type="radio" name="practice-mode" value="training" checked={mode === "training"} onChange={() => setMode("training")} className="mt-1" />
            <span><span className="block font-semibold">Training mode · Recommended</span><span className="block text-sm text-muted-foreground">Supportive screening, specific coaching, and a clear plan to improve and try again.</span></span>
          </label>
          <label className="flex cursor-pointer gap-3 rounded-md border p-3">
            <input type="radio" name="practice-mode" value="simulation" checked={mode === "simulation"} onChange={() => setMode("simulation")} className="mt-1" />
            <span><span className="block font-semibold">Career simulation</span><span className="block text-sm text-muted-foreground">A balanced, realistic hiring simulation with evidence-based feedback.</span></span>
          </label>
          <label className="flex cursor-pointer gap-3 rounded-md border p-3">
            <input type="radio" name="practice-mode" value="market-reality" checked={mode === "market-reality"} onChange={() => setMode("market-reality")} className="mt-1" />
            <span><span className="block font-semibold">Market Reality · Advanced</span><span className="block text-sm text-muted-foreground">A stricter simulated threshold. This does not represent real competition, live vacancies, or other users.</span></span>
          </label>
        </fieldset>
        )}
        <label className="block">
          <span className="font-semibold">Resume</span>
          <span className="block text-sm text-muted-foreground">Paste your resume text. Include experience, skills, certifications and education.</span>
          <textarea required minLength={20} value={resume} onChange={(e) => setResume(e.target.value)} rows={12} className="mt-2 w-full rounded-md border bg-background p-3 text-sm" />
        </label>
        <label className="block">
          <span className="font-semibold">Cover letter <span className="font-normal text-muted-foreground">(optional)</span></span>
          <textarea value={cover} onChange={(e) => setCover(e.target.value)} rows={6} className="mt-2 w-full rounded-md border bg-background p-3 text-sm" />
        </label>
        {gate.kind === "free-score" && (
          <label className="flex cursor-pointer items-start gap-3 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm leading-6">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              className="mt-1"
            />
            <span>
              I understand this uses my one free numeric score. Coaching practice stays free
              afterwards; numeric re-scoring is Pro.
            </span>
          </label>
        )}
        {err && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{err}</p>}
        <button
          disabled={busy || (gate.kind === "free-score" && !acknowledged)}
          className="h-11 rounded-md bg-primary px-6 font-semibold text-primary-foreground disabled:opacity-60"
        >
          {busy
            ? gate.kind === "coaching"
              ? "Coach is reviewing…"
              : "Recruiter is reviewing…"
            : gate.kind === "coaching"
              ? "Get free coaching feedback"
              : gate.kind === "free-score"
                ? "Use my free score"
                : "Get my score"}
        </button>
        <p className="text-xs text-muted-foreground">
          {gate.kind === "coaching"
            ? "Coaching feedback covers strengths, gaps, and next steps — no numeric score or hiring decision. Saved privately in this browser."
            : "Practice simulation. An AI recruiter scores your application only on job-related evidence. Saved privately in this browser."}
        </p>
      </form>

      {coaching && (
        <section aria-live="polite" className="mt-6 space-y-4 rounded-lg border bg-card p-6">
          <div>
            <h2 className="text-xl font-bold">Your coaching feedback</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              No numeric score here by design — this is the free practice path. Fix a gap, then
              practice again.
            </p>
          </div>
          <p className="text-sm leading-6">{coaching.summary}</p>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border bg-background p-4">
              <h3 className="font-semibold">Strengths to lean on</h3>
              <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-6">
                {coaching.strengths.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
            <div className="rounded-lg border bg-background p-4">
              <h3 className="font-semibold">Gaps to close</h3>
              <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-6">
                {coaching.gaps.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          </div>
          <div className="rounded-lg border bg-background p-4">
            <h3 className="font-semibold">Your fix-it plan</h3>
            <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-6">
              {coaching.actionPlan.map((item) => (
                <li key={item.step}>
                  <span className="font-medium">{item.step}</span> ({item.timeline}) — {item.action}
                </li>
              ))}
            </ol>
          </div>
          <Link to="/profile" className="inline-flex h-10 items-center rounded-md border px-4 text-sm font-semibold hover:bg-muted">
            Strengthen your resume
          </Link>
        </section>
      )}
    </div>
  );
}
