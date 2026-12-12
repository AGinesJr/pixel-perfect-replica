import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Award, Bookmark, BriefcaseBusiness, Check, FileText, Flame, Lock, MessageSquare, Target } from "lucide-react";
import { jobs } from "@/lib/data";
import { applyAward, canScore, engagementOf, useProgress, xpFor, levelFor, achievements, TRACKER_STAGES, type TrackerStage } from "@/lib/progress";
import { dayKey, nextBestAction, questDoneOn, questForDay, streakFor, XP_AWARDS } from "@/lib/gamification";
import { parsePastedJobUrl } from "@/lib/connectivity";
import { ManageBillingButton, UpgradeCta } from "@/components/UpgradeCta";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getMyEntitlement } from "@/lib/billing.functions";
import { getValidSession } from "@/lib/supabase";
import { JobCard } from "@/components/JobCard";
import { DailyRepCard } from "@/components/DailyRepCard";
import { WeeklyRecapCard } from "@/components/WeeklyRecapCard";

export const Route = createFileRoute("/dashboard")({
  head: () => ({
    meta: [
      { title: "Career dashboard — Badgester" },
      { name: "description", content: "Review your career practice progress, saved roles, application activity, and next steps." },
      { property: "og:title", content: "Career dashboard — Badgester" },
      { property: "og:description", content: "Review your career practice progress, saved roles, application activity, and next steps." },
    ],
  }),
  component: Dashboard,
});

const status = { interview: "Interview", more_info: "More evidence needed", qualified_not_selected: "Qualified, below simulated threshold", reject: "Required qualification gap" } as const;

function Dashboard() {
  const { state, update } = useProgress();
  const xp = xpFor(state);
  const lv = levelFor(xp);
  const ach = achievements(state);
  const scores = state.applications.filter((a) => a.interview).map((a) => a.interview!.overall).reverse();
  const saved = jobs.filter((j) => state.saved.includes(j.id));
  const completedInterviews = state.applications.filter((a) => a.interview).length;
  const progressPercent = Math.max(0, Math.min(100, Math.round((lv.into / Math.max(1, lv.next)) * 100)));
  const eng = engagementOf(state);
  const today = dayKey(new Date());
  const streak = streakFor(eng.activityDays, today);
  const quest = questForDay(today);
  const questDone = questDoneOn(eng, today);
  const pendingInterview = state.applications.find(
    (a) => a.evaluation?.decision === "interview" && !a.interview,
  );
  const nextAction = nextBestAction({
    hasResume: state.resume.length > 200,
    freeScoreAvailable: canScore(state),
    pendingInterviewId: pendingInterview?.id ?? null,
    applications: state.applications.length,
    quest,
    questDone,
    trackerCount: state.tracker.length,
  });
  const fetchEntitlement = useServerFn(getMyEntitlement);
  const [upgradeNotice, setUpgradeNotice] = useState<"" | "confirming" | "active" | "pending">("");
  const upgradeChecked = useRef(false);

  // Stripe success redirect: /dashboard?upgraded=1. The webhook may land a
  // few seconds after the redirect, so poll server entitlement briefly and
  // refresh the cached plan from server truth.
  useEffect(() => {
    if (upgradeChecked.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("upgraded") !== "1") return;
    upgradeChecked.current = true;
    window.history.replaceState({}, document.title, window.location.pathname);
    setUpgradeNotice("confirming");
    let cancelled = false;
    void (async () => {
      for (let attempt = 0; attempt < 6 && !cancelled; attempt += 1) {
        try {
          const session = await getValidSession();
          if (!session) break;
          const entitlement = await fetchEntitlement({
            data: { accessToken: session.access_token },
          });
          if (entitlement.available && entitlement.plan === "pro") {
            update((current) => ({
              ...current,
              plan: entitlement.plan,
              ...(entitlement.freeScoreUsedAt
                ? { freeScoreUsedAt: entitlement.freeScoreUsedAt }
                : {}),
            }));
            if (!cancelled) setUpgradeNotice("active");
            return;
          }
        } catch {
          // Keep polling; the banner explains the pending state.
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      if (!cancelled) setUpgradeNotice("pending");
    })();
    return () => { cancelled = true; };
  }, [fetchEntitlement, update]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:py-10">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-semibold text-primary">Your career command center</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Your next move starts here.</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Review what you’ve practiced, pick a useful next step, and keep building toward your own career goals.</p>
        </div>
        <Link to="/jobs" className="inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-lg bg-primary px-5 font-semibold text-primary-foreground transition-colors hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:self-auto">
          Find a practice role <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </header>

      {upgradeNotice && (
        <section aria-live="polite" className="mt-6 rounded-2xl border border-success/40 bg-success/10 p-5">
          <h2 className="font-semibold">
            {upgradeNotice === "active"
              ? "Welcome to Pro — you're all set."
              : upgradeNotice === "confirming"
                ? "Payment received — confirming your Pro access…"
                : "Payment received — Pro is still confirming."}
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {upgradeNotice === "active"
              ? "Re-scoring, voice mock interviews, and the application tracker are unlocked."
              : "This usually takes a few seconds. If Pro features are still locked in a minute, refresh this page or check Account settings."}
          </p>
          {upgradeNotice === "active" && <div className="mt-3"><ManageBillingButton /></div>}
        </section>
      )}

      <section aria-label="Career practice overview" className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <article className="rounded-2xl border border-border bg-hero p-5 text-foreground dark:text-ink-foreground sm:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm text-foreground/75 dark:text-ink-foreground/75">Practice level</p>
              <p className="metric-value mt-1 font-display text-4xl font-bold sm:text-5xl">Level {lv.level}</p>
            </div>
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-success/15 text-success"><Award className="h-5 w-5" aria-hidden="true" /></span>
          </div>
          <div className="mt-5 h-2.5 overflow-hidden rounded-full bg-foreground/15 dark:bg-ink-foreground/15" role="progressbar" aria-label="Progress to next practice level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPercent}>
            <div className="h-full rounded-full bg-success transition-[width] duration-200" style={{ width: `${progressPercent}%` }} />
          </div>
          <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-foreground/75 dark:text-ink-foreground/75">
            <span>{xp.toLocaleString()} practice XP</span><span>{Math.max(0, lv.next - lv.into).toLocaleString()} XP to next level</span>
          </div>
          <p className="mt-3 text-xs text-foreground/70 dark:text-ink-foreground/70">Practice level reflects platform activity, not job readiness or hiring likelihood.</p>
        </article>
        <Stat label="Applications practiced" value={state.applications.length} detail="Simulated applications" />
        <Stat label="Interview sessions" value={completedInterviews} detail="Completed practice sessions" />
      </section>


      <section aria-label="Today" className="mt-6 grid gap-4 md:grid-cols-3">
        <article className="rounded-2xl border border-border bg-card p-5">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Flame className={`h-5 w-5 ${streak.current > 0 ? "text-warning" : "text-muted-foreground"}`} aria-hidden="true" />
            {streak.current}-day streak
          </p>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {streak.activeToday
              ? `Active today — best streak ${streak.best} day${streak.best === 1 ? "" : "s"}. Progress never resets.`
              : streak.atRisk
                ? "One small action today keeps it alive. A single missed day is forgiven — no guilt trips."
                : "Do one meaningful thing today to start a streak. Five minutes counts."}
          </p>
        </article>
        <article className={`rounded-2xl border p-5 ${questDone ? "border-success/40 bg-success/5" : "border-border bg-card"}`}>
          <p className="flex items-center gap-2 text-sm font-semibold">
            {questDone ? <Check className="h-5 w-5 text-success" aria-hidden="true" /> : <Target className="h-5 w-5 text-primary" aria-hidden="true" />}
            Daily quest{questDone ? " complete" : ""}
          </p>
          <p className="mt-2 text-sm font-medium">{quest.title}</p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {questDone ? `+${XP_AWARDS.daily_quest} XP banked. A fresh quest lands tomorrow.` : `${quest.detail} Worth +${XP_AWARDS.daily_quest} bonus XP.`}
          </p>
          {!questDone && (
            <Link to={quest.to} className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline">
              {quest.action} <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          )}
        </article>
        <article className="rounded-2xl border border-primary/40 bg-primary/5 p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Your next move</p>
          <p className="mt-2 text-base font-bold">{nextAction.title}</p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{nextAction.detail}</p>
          {nextAction.to === "/interview/$id" && nextAction.applicationId ? (
            <Link to="/interview/$id" params={{ id: nextAction.applicationId }} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:brightness-105">
              {nextAction.action} <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : (
            <Link to={nextAction.to as "/profile" | "/jobs" | "/search-jobs" | "/job-prep" | "/dashboard"} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:brightness-105">
              {nextAction.action} <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          )}
        </article>
      </section>

      <section aria-label="Daily rep and weekly recap" className="mt-6 grid gap-4 lg:grid-cols-2">
        <DailyRepCard state={state} update={update} />
        <WeeklyRecapCard state={state} />
      </section>

      <section className="mt-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-primary">Keep moving forward</p><h2 className="mt-1 text-2xl font-bold">Your next three actions</h2></div>
          <p className="text-sm text-muted-foreground">Choose what helps you most today.</p>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <NextAction icon={<BriefcaseBusiness className="h-5 w-5" aria-hidden="true" />} number="01" title="Explore a role" detail="Compare practice requirements with your experience before you apply." to="/jobs" action="Find practice jobs" />
          <NextAction icon={<FileText className="h-5 w-5" aria-hidden="true" />} number="02" title="Strengthen your resume" detail="Review your resume score, identify gaps, and apply the next recommended fix." to="/profile" action="Open Resume Studio" />
          <NextAction icon={<MessageSquare className="h-5 w-5" aria-hidden="true" />} number="03" title="Practice an answer" detail="Rehearse a role-specific question and use the feedback to try again." to="/job-prep" action="Start interview practice" />
        </div>
      </section>


      <section className="mt-10" aria-labelledby="tracker-heading">
        <h2 id="tracker-heading" className="text-2xl font-bold">Application tracker</h2>
        <p className="mt-1 text-sm text-muted-foreground">Track real applications from saved to offer — no spreadsheet.</p>
        {state.plan !== "pro" ? (
          <div className="mt-4"><UpgradeCta feature="The application tracker" /></div>
        ) : (
          <TrackerBoard state={state} update={update} />
        )}
      </section>

      <div className="mt-9 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section>
          <h2 className="text-xl font-semibold">Application practice history</h2>
          {state.applications.length === 0 ? (
            <div className="mt-3 rounded-xl border border-dashed border-border bg-card p-8 text-center">
              <p className="font-semibold text-foreground">Your practice history starts with one role.</p>
              <p className="mt-1 text-sm text-muted-foreground">Try a sample application to see the simulated screening process and build your own history.</p>
              <Link to="/jobs" className="mt-4 inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:brightness-105">Explore practice jobs <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
            </div>
          ) : (
            <div className="mt-3 overflow-hidden rounded-xl border border-border bg-card">
              {state.applications.map((a) => {
                const j = a.jobSnapshot ?? jobs.find((x) => x.id === a.jobId);
                return (
                  <Link key={a.id} to="/applications/$id" params={{ id: a.id }} className="flex flex-col justify-between gap-3 border-b border-border/70 p-4 transition-colors last:border-b-0 hover:bg-muted/50 sm:flex-row sm:items-center">
                    <div className="min-w-0"><p className="font-semibold">{j?.title ?? "Practice role"}</p><p className="mt-1 text-sm text-muted-foreground">{j?.employer ?? "Workforce Prep practice"} · {new Date(a.submittedAt).toLocaleDateString()}</p></div>
                    <div className="text-left text-sm sm:text-right"><p className="font-medium">{a.interview ? "Interview practiced" : a.evaluation ? status[a.evaluation.decision] : "Submitted"}</p><p className="mt-1 tabular-nums text-muted-foreground">Screen {a.evaluation?.score ?? "—"}{a.interview ? ` · Interview ${a.interview.overall}` : ""}</p></div>
                  </Link>
                );
              })}
            </div>
          )}
          {scores.length > 0 && (
            <div className="mt-6 rounded-xl border border-border bg-card p-5">
              <h3 className="font-semibold">Interview score trend</h3>
              <p className="mt-1 text-sm text-muted-foreground">Scores from your recorded practice sessions. This trend describes practice performance, not hiring probability.</p>
              <div className="mt-4 flex h-32 items-end gap-2" role="img" aria-label={`Interview practice scores: ${scores.join(", ")} out of 100`}>
                {scores.map((score, index) => <div key={index} className="relative flex-1 rounded-t-md bg-primary/80 transition-[height] duration-200" style={{ height: `${score}%` }} title={`Practice score: ${score}/100`}><span className="sr-only">{score} out of 100</span></div>)}
              </div>
              <div className="mt-2 flex justify-between text-xs text-muted-foreground"><span>Earlier sessions</span><span>Recent sessions</span></div>
            </div>
          )}
          {saved.length > 0 && (<><div className="mt-8 flex items-center justify-between gap-3"><h2 className="text-xl font-semibold">Saved practice roles</h2><Link to="/jobs" className="text-sm font-semibold text-primary hover:underline">View all</Link></div><div className="mt-3 grid gap-4 md:grid-cols-2">{saved.map((job) => <JobCard key={job.id} job={job} />)}</div></>)}
          {eng.shortlistSaved.length > 0 && (
            <>
              <div className="mt-8 flex items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-xl font-semibold"><Bookmark className="h-5 w-5 text-primary" aria-hidden="true" /> Your live-job shortlist</h2>
                <Link to="/search-jobs" className="text-sm font-semibold text-primary hover:underline">Swipe more</Link>
              </div>
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                {eng.shortlistSaved.map((job) => (
                  <article key={job.id} className="rounded-xl border border-border bg-card p-4">
                    <p className="font-semibold">{job.title}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{job.company}{job.location ? ` · ${job.location}` : ""}</p>
                    {job.url && <a href={job.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm font-semibold text-primary underline">Open posting</a>}
                  </article>
                ))}
              </div>
            </>
          )}
        </section>

        <aside aria-labelledby="achievements-heading">
          <h2 id="achievements-heading" className="text-xl font-semibold">Milestones</h2>
          <p className="mt-1 text-sm text-muted-foreground">Recognizing meaningful practice, not time spent online.</p>
          <Link to="/badge" className="mt-3 flex items-start gap-3 rounded-xl border border-primary/40 bg-primary/5 p-3.5 transition-colors hover:bg-primary/10">
            <Award className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <div><p className="text-sm font-semibold">My Badge</p><p className="mt-1 text-xs leading-5 text-muted-foreground">General score plus every industry at 70+, with a verification page for LinkedIn and recruiters.</p></div>
          </Link>
          <div className="mt-3 space-y-2">
            {ach.map((item) => (
              <article key={item.name} className={`flex items-start gap-3 rounded-xl border border-border bg-card p-3.5 ${item.done ? "border-success/35 bg-success/5" : "opacity-80"}`}>
                {item.done ? <Award className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" /> : <Lock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline justify-between gap-2 text-sm font-semibold">
                    {item.name}
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{item.current}/{item.target}</span>
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.desc}</p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${item.name} progress`} aria-valuemin={0} aria-valuemax={item.target} aria-valuenow={item.current}>
                    <div className={`h-full rounded-full ${item.done ? "bg-success" : "bg-primary"}`} style={{ width: `${Math.min(100, Math.round((item.current / Math.max(1, item.target)) * 100))}%` }} />
                  </div>
                  {item.done && <p className="mt-1 text-xs font-semibold text-success">Completed</p>}
                </div>
              </article>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}

function Stat({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <article className="rounded-2xl border border-border bg-card p-5"><p className="text-sm text-muted-foreground">{label}</p><p className="metric-value mt-2 font-display text-4xl font-bold">{value.toLocaleString()}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></article>;
}

function NextAction({ icon, number, title, detail, to, action }: { icon: React.ReactNode; number: string; title: string; detail: string; to: "/jobs" | "/profile" | "/job-prep"; action: string }) {
  return <article className="group rounded-xl border border-border bg-card p-5 transition-[border-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-lg hover:shadow-black/10"><div className="flex items-center justify-between gap-3"><span className="grid h-10 w-10 place-items-center rounded-lg bg-primary/10 text-primary">{icon}</span><span className="font-display text-sm font-semibold tabular-nums text-muted-foreground">{number}</span></div><h3 className="mt-4 text-lg font-semibold">{title}</h3><p className="mt-2 min-h-12 text-sm leading-6 text-muted-foreground">{detail}</p><Link to={to} className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline">{action}<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link></article>;
}

function TrackerBoard({ state, update }: { state: ReturnType<typeof useProgress>["state"]; update: ReturnType<typeof useProgress>["update"] }) {
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [pasteUrl, setPasteUrl] = useState("");
  const [pasteError, setPasteError] = useState("");
  function addFromUrl(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parsePastedJobUrl(pasteUrl);
    if (!parsed) { setPasteError("That does not look like a job link. Paste the full URL from Indeed, LinkedIn, Handshake, or a company careers page."); return; }
    setPasteError("");
    const entryId = crypto.randomUUID();
    update((s) =>
      applyAward(
        {
          ...s,
          tracker: [
            { id: entryId, title: parsed.titleGuess || "Saved job", company: parsed.companyGuess || parsed.source, url: parsed.url, stage: "Saved" as TrackerStage, notes: `Saved from ${parsed.source} link. Paste the description into Interview Prep to score against it.`, updatedAt: new Date().toISOString() },
            ...s.tracker,
          ],
        },
        "save_job",
        { dedupeKey: `save:tracker:${entryId}`, label: "Job saved to tracker" },
      ),
    );
    setPasteUrl("");
  }
  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !company.trim()) return;
    const entryId = crypto.randomUUID();
    update((s) =>
      applyAward(
        {
          ...s,
          tracker: [
            { id: entryId, title: title.trim(), company: company.trim(), stage: "Saved" as TrackerStage, updatedAt: new Date().toISOString() },
            ...s.tracker,
          ],
        },
        "save_job",
        { dedupeKey: `save:tracker:${entryId}`, label: "Job saved to tracker" },
      ),
    );
    setTitle(""); setCompany("");
  }
  return (
    <div className="mt-4">
      <form onSubmit={add} className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Job title" maxLength={160} className="h-11 flex-1 rounded-md border bg-background px-3 text-sm" />
        <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company" maxLength={160} className="h-11 flex-1 rounded-md border bg-background px-3 text-sm" />
        <button type="submit" className="h-11 rounded-md bg-primary px-5 font-semibold text-primary-foreground">Add to tracker</button>
      </form>
      <form onSubmit={addFromUrl} className="mt-3 flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row">
        <input value={pasteUrl} onChange={(e) => setPasteUrl(e.target.value)} placeholder="Paste a job link (Indeed, LinkedIn, Handshake…)" inputMode="url" className="h-11 flex-1 rounded-md border bg-background px-3 text-sm" aria-label="Paste a job URL" />
        <button type="submit" className="h-11 rounded-md border px-5 font-semibold">Save link to tracker</button>
      </form>
      {pasteError && <p role="alert" className="mt-2 text-sm text-destructive">{pasteError}</p>}
      <p className="mt-2 text-xs text-muted-foreground">We only read the link itself — we never fetch or scrape the posting page.</p>
      {state.tracker.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Nothing tracked yet. Add the first real job you are going after.</p>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {TRACKER_STAGES.map((stage) => (
            <div key={stage} className="rounded-xl border bg-card p-3">
              <h3 className="text-sm font-semibold">{stage} <span className="text-muted-foreground">({state.tracker.filter((t) => t.stage === stage).length})</span></h3>
              <div className="mt-2 space-y-2">
                {state.tracker.filter((t) => t.stage === stage).map((entry) => (
                  <article key={entry.id} className="rounded-lg border bg-background p-3">
                    <p className="text-sm font-semibold">{entry.title}</p>
                    <p className="text-xs text-muted-foreground">{entry.company}</p>
                    {entry.url && <a href={entry.url} target="_blank" rel="noopener noreferrer" className="mt-1 block break-all text-xs font-medium text-primary underline">Open posting</a>}
                    {entry.notes && <p className="mt-1 text-xs text-muted-foreground">{entry.notes}</p>}
                    <label className="mt-2 block text-xs text-muted-foreground">
                      Move to
                      <select
                        value={entry.stage}
                        onChange={(e) => {
                          const stage = e.target.value as TrackerStage;
                          update((s) =>
                            applyAward(
                              { ...s, tracker: s.tracker.map((t) => t.id === entry.id ? { ...t, stage, updatedAt: new Date().toISOString() } : t) },
                              "tracker_move",
                              // Once per stage per entry: toggling back and forth cannot farm XP.
                              { dedupeKey: `tracker-move:${entry.id}:${stage}`, label: `Moved to ${stage}` },
                            ),
                          );
                        }}
                        className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm text-foreground"
                      >
                        {TRACKER_STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
                      </select>
                    </label>
                  </article>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
