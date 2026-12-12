import { useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bookmark, Building2, ExternalLink, MapPin, RotateCcw, Sparkles, X } from "lucide-react";
import { applyAward, engagementOf, useProgress, type TrackerStage } from "@/lib/progress";
import {
  decideShortlist,
  deckRemaining,
  type LiveShortlistJob,
} from "@/lib/gamification";

export type SwipeJob = {
  guid?: string;
  title?: string;
  companyName?: string;
  excerpt?: string;
  applicationLink?: string;
  location?: string;
  source?: string;
};

export function liveJobId(job: SwipeJob): string {
  return job.guid || job.applicationLink || `${job.companyName ?? ""}:${job.title ?? ""}`;
}

type LastDecision = { job: LiveShortlistJob; decision: "save" | "skip"; trackerId?: string };

/**
 * Swipe/shortlist deck for real jobs: swipe right (or Save) puts the job
 * on the shortlist + tracker, swipe left (or Skip) hides it for good.
 * Decisions persist in engagement state (user-scoped, cloud-synced).
 * Buttons mirror every gesture for keyboard/touch accessibility.
 */
export function SwipeShortlist({ jobs }: { jobs: SwipeJob[] }) {
  const { state, update } = useProgress();
  const eng = engagementOf(state);
  const deck = useMemo(
    () => deckRemaining(jobs.map((job) => ({ ...job, id: liveJobId(job) })), eng),
    // eng identity changes on every progress write; deck derives from it.
    [jobs, eng],
  );
  const [dragX, setDragX] = useState(0);
  const [last, setLast] = useState<LastDecision | null>(null);
  const dragStart = useRef<number | null>(null);

  const current = deck[0];

  function decide(decision: "save" | "skip") {
    if (!current) return;
    const snapshot: LiveShortlistJob = {
      id: current.id,
      title: current.title ?? "Live job",
      company: current.companyName ?? "Company not provided",
      ...(current.applicationLink ? { url: current.applicationLink } : {}),
      ...(current.location ? { location: current.location } : {}),
      ...(current.source ? { source: current.source } : {}),
      savedAt: new Date().toISOString(),
    };
    const trackerId = decision === "save" ? crypto.randomUUID() : undefined;
    update((s) => {
      const nextEng = decideShortlist(engagementOf(s), snapshot, decision);
      const withTracker =
        decision === "save" && trackerId
          ? {
              ...s,
              engagement: nextEng,
              tracker: [
                {
                  id: trackerId,
                  title: snapshot.title,
                  company: snapshot.company,
                  ...(snapshot.url ? { url: snapshot.url } : {}),
                  stage: "Saved" as TrackerStage,
                  notes: "Saved from the Live Jobs shortlist deck.",
                  updatedAt: new Date().toISOString(),
                },
                ...s.tracker,
              ],
            }
          : { ...s, engagement: nextEng };
      return decision === "save"
        ? applyAward(withTracker, "save_job", {
            dedupeKey: `save:live:${snapshot.id}`,
            label: "Saved to your shortlist",
          })
        : withTracker;
    });
    setLast({ job: snapshot, decision, ...(trackerId ? { trackerId } : {}) });
    setDragX(0);
    dragStart.current = null;
  }

  function undo() {
    if (!last) return;
    update((s) => {
      const prevEng = engagementOf(s);
      return {
        ...s,
        engagement: {
          ...prevEng,
          shortlistSaved: prevEng.shortlistSaved.filter((j) => j.id !== last.job.id),
          shortlistSkippedIds: prevEng.shortlistSkippedIds.filter((id) => id !== last.job.id),
        },
        tracker: last.trackerId ? s.tracker.filter((t) => t.id !== last.trackerId) : s.tracker,
        ...(last.trackerId
          ? { deletedTrackerIds: [...new Set([...(s.deletedTrackerIds ?? []), last.trackerId])] }
          : {}),
      };
    });
    setLast(null);
  }

  if (!current) {
    return (
      <section aria-label="Shortlist deck" className="rounded-xl border border-dashed bg-card p-8 text-center">
        <Sparkles className="mx-auto h-8 w-8 text-primary" aria-hidden="true" />
        <h3 className="mt-3 font-semibold">Deck cleared — nice work.</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Every job in this search is saved or skipped. Your shortlist lives on the Dashboard and in your tracker.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-3">
          <Link to="/dashboard" className="inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:brightness-105">
            View shortlist
          </Link>
          {last && (
            <button type="button" onClick={undo} className="inline-flex h-10 items-center gap-2 rounded-md border px-4 text-sm font-semibold hover:bg-muted">
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> Undo last
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Shortlist deck" className="mx-auto max-w-xl">
      <p className="mb-3 text-center text-sm text-muted-foreground" aria-live="polite">
        {deck.length} job{deck.length === 1 ? "" : "s"} left in this deck · swipe or use the buttons
      </p>
      <article
        className="touch-pan-y select-none rounded-2xl border bg-card p-6 shadow-lg shadow-black/10"
        style={{
          transform: `translateX(${dragX}px) rotate(${dragX / 28}deg)`,
          transition: dragStart.current === null ? "transform 180ms ease" : undefined,
        }}
        onPointerDown={(e) => {
          dragStart.current = e.clientX;
          (e.target as Element).setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (dragStart.current !== null) setDragX(e.clientX - dragStart.current);
        }}
        onPointerUp={() => {
          if (dragX > 90) decide("save");
          else if (dragX < -90) decide("skip");
          else {
            setDragX(0);
            dragStart.current = null;
          }
        }}
        onPointerCancel={() => {
          setDragX(0);
          dragStart.current = null;
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
            <Building2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <span
            aria-hidden="true"
            className={`rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide transition-opacity ${
              dragX > 24
                ? "bg-success/15 text-success opacity-100"
                : dragX < -24
                  ? "bg-destructive/10 text-destructive opacity-100"
                  : "opacity-0"
            }`}
          >
            {dragX > 24 ? "Save" : "Skip"}
          </span>
        </div>
        <h3 className="mt-4 break-words text-xl font-bold leading-snug">{current.title}</h3>
        <p className="mt-1 break-words text-sm text-muted-foreground">{current.companyName || "Company not provided"}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {current.location && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-medium">
              <MapPin className="h-3 w-3" aria-hidden="true" />
              {current.location}
            </span>
          )}
          {current.source && <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">{current.source}</span>}
        </div>
        {current.excerpt && (
          <p className="mt-4 line-clamp-5 text-sm leading-6 text-muted-foreground">
            {current.excerpt.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()}
          </p>
        )}
        {current.applicationLink && (
          <a
            href={current.applicationLink}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-primary underline"
            onPointerDown={(e) => e.stopPropagation()}
          >
            View listing <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        )}
      </article>

      <div className="mt-5 flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => decide("skip")}
          aria-label={`Skip ${current.title ?? "this job"}`}
          className="inline-flex min-h-12 items-center gap-2 rounded-full border px-5 font-semibold transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-5 w-5" aria-hidden="true" /> Skip
        </button>
        <Link
          to="/job-prep"
          className="inline-flex min-h-12 items-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-5 font-semibold transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Sparkles className="h-5 w-5" aria-hidden="true" /> Score me
        </Link>
        <button
          type="button"
          onClick={() => decide("save")}
          aria-label={`Save ${current.title ?? "this job"} to shortlist and tracker`}
          className="inline-flex min-h-12 items-center gap-2 rounded-full bg-primary px-5 font-semibold text-primary-foreground transition-colors hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Bookmark className="h-5 w-5" aria-hidden="true" /> Save +5 XP
        </button>
      </div>
      {last && (
        <p className="mt-3 text-center">
          <button type="button" onClick={undo} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Undo {last.decision === "save" ? "save" : "skip"} of {last.job.title}
          </button>
        </p>
      )}
    </section>
  );
}
