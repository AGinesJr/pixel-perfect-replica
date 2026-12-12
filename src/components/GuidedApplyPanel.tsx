import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Copy, ExternalLink } from "lucide-react";
import {
  answerChecklist,
  applyTarget,
  coverLetterDraft,
  tailoredResumeSummary,
  upsertTrackerEntry,
  type GuidedJob,
} from "@/lib/guided-apply";
import type { ProgressState, TrackerStage } from "@/lib/progress";

type Props = {
  job: GuidedJob;
  state: ProgressState;
  update: (fn: (s: ProgressState) => ProgressState) => void;
};

function CopyBlock({ title, text }: { title: string; text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }
  return (
    <div className="rounded-lg border bg-background p-4">
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold">{title}</h4>
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold hover:bg-muted"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap text-sm leading-6 text-foreground/85">
        {text}
      </pre>
    </div>
  );
}

/**
 * Guided apply: prep here, apply where the job lives. Plain-text
 * external handoff in a new tab (no logos, no framing, no scraping),
 * copy-paste drafts built from the user's own resume, an answers
 * checklist, and one-tap tracker logging.
 */
export function GuidedApplyPanel({ job, state, update }: Props) {
  const target = useMemo(() => applyTarget(job), [job]);
  const summary = useMemo(() => tailoredResumeSummary(state, job), [state, job]);
  const cover = useMemo(() => coverLetterDraft(state, job), [state, job]);
  const checklist = useMemo(() => answerChecklist(state, job), [state, job]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [logged, setLogged] = useState<string>("");

  function logToTracker(stage: TrackerStage) {
    let created = false;
    update((s) => {
      const result = upsertTrackerEntry(s.tracker, {
        title: job.title,
        company: job.company,
        url: target.kind === "employer" ? target.url : undefined,
        stage,
        notes:
          stage === "Applied"
            ? `Applied via guided apply (${target.kind === "indeed" ? "Indeed" : "employer site"}).`
            : "Saved via guided apply.",
      });
      created = result.created;
      return { ...s, tracker: result.tracker };
    });
    setLogged(
      stage === "Applied"
        ? created
          ? "Logged as Applied in your tracker."
          : "Tracker entry updated to Applied."
        : created
          ? "Saved to your tracker."
          : "Tracker entry updated.",
    );
  }

  return (
    <section
      aria-label={`Guided apply for ${job.title}`}
      className="rounded-xl border bg-card p-5 md:p-6"
    >
      <h3 className="text-lg font-bold">Guided apply</h3>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        We prep you here; you apply where the job lives. Open the listing in a new tab, paste from
        the drafts below, work the checklist, then log it — nothing is submitted for you.
      </p>
      <div className="mt-4">
        <a
          href={target.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-11 items-center gap-2 rounded-md bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90"
        >
          {target.label} <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">{target.disclaimer}</p>
        {job.practice && (
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            This is a simulated practice listing, so the link searches for similar real roles
            instead.
          </p>
        )}
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          <CopyBlock title="Tailored resume summary" text={summary} />
          <CopyBlock title="Cover letter draft" text={cover} />
          <p className="text-xs leading-5 text-muted-foreground">
            Drafts are built only from your saved resume and profile. Anything in [brackets] is
            yours to fill in — we never invent experience, authorization, or salary answers.
          </p>
        </div>
        <aside className="space-y-4">
          <div className="rounded-lg border bg-background p-4">
            <h4 className="text-sm font-semibold">Answers checklist</h4>
            <ul className="mt-3 space-y-2.5">
              {checklist.map((item) => (
                <li key={item.id} className="flex items-start gap-2 text-sm">
                  <input
                    id={`guided-${item.id}`}
                    type="checkbox"
                    checked={Boolean(checked[item.id])}
                    onChange={(event) =>
                      setChecked((current) => ({ ...current, [item.id]: event.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <label htmlFor={`guided-${item.id}`} className="min-w-0 flex-1 leading-5">
                    {item.label}
                  </label>
                  {item.copyText && (
                    <CopyButton text={item.copyText} label={`Copy answer: ${item.label}`} />
                  )}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border bg-background p-4">
            <h4 className="text-sm font-semibold">Tracker</h4>
            <div className="mt-3 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => logToTracker("Applied")}
                className="h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
              >
                I applied — log it
              </button>
              <button
                type="button"
                onClick={() => logToTracker("Saved")}
                className="h-10 rounded-md border px-4 text-sm font-semibold hover:bg-muted"
              >
                Save for later
              </button>
            </div>
            {logged && (
              <p role="status" className="mt-2 text-xs leading-5 text-muted-foreground">
                {logged}{" "}
                <Link to="/dashboard" className="font-semibold text-primary underline">
                  View tracker
                </Link>
              </p>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(text).catch(() => undefined);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      }}
      className="shrink-0 rounded-md border px-2 py-1 text-xs font-semibold hover:bg-muted"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
