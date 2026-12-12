import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getPracticeJobById } from "@/lib/practice-jobs";
import { applyAward, useProgress, canScore, scoreHistoryFor, type PracticeMode } from "@/lib/progress";
import { UpgradeCta } from "@/components/UpgradeCta";
import { evaluateApplication } from "@/lib/ai.functions";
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
  const evaluate = useServerFn(evaluateApplication);
  const nav = useNavigate();
  useEffect(() => {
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
      {ready && !canScore(state) ? (
        <div className="mt-6 space-y-4">
          <p className="text-sm leading-6 text-muted-foreground">
            You have used your free resume score. Fix the gaps from your report, then re-score to see the jump.
            {scoreHistoryFor(state, job.id).length > 0 && (
              <> Your scores for this role so far: {scoreHistoryFor(state, job.id).map((h) => h.score).join(" → ")}.</>
            )}
          </p>
          <UpgradeCta feature="Re-scoring" />
        </div>
      ) : (
      <form onSubmit={submit} className="mt-6 space-y-5 rounded-lg border bg-card p-6">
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
        <label className="block">
          <span className="font-semibold">Resume</span>
          <span className="block text-sm text-muted-foreground">Paste your resume text. Include experience, skills, certifications and education.</span>
          <textarea required minLength={20} value={resume} onChange={(e) => setResume(e.target.value)} rows={12} className="mt-2 w-full rounded-md border bg-background p-3 text-sm" />
        </label>
        <label className="block">
          <span className="font-semibold">Cover letter <span className="font-normal text-muted-foreground">(optional)</span></span>
          <textarea value={cover} onChange={(e) => setCover(e.target.value)} rows={6} className="mt-2 w-full rounded-md border bg-background p-3 text-sm" />
        </label>
        {err && <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{err}</p>}
        <button disabled={busy} className="h-11 rounded-md bg-primary px-6 font-semibold text-primary-foreground disabled:opacity-60">
          {busy ? "Recruiter is reviewing…" : "Get my score"}
        </button>
        <p className="text-xs text-muted-foreground">Practice simulation. An AI recruiter scores your application only on job-related evidence. Saved privately in this browser.</p>
      </form>
      )}
    </div>
  );
}
