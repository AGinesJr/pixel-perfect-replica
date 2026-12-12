import { useEffect, useMemo, useState } from "react";
import { AlarmClock, CloudOff, Pencil, Trash2, X } from "lucide-react";
import { applyAward, type ProgressState } from "@/lib/progress";
import { parsePastedJobUrl } from "@/lib/connectivity";
import { getStoredSession } from "@/lib/supabase";
import {
  addTrackerEntry,
  deleteTrackerEntry,
  editTrackerEntry,
  entryFromDraft,
  moveTrackerStage,
  normalizeTrackerUrl,
  staleTrackerEntries,
  validateTrackerDraft,
  TRACKER_STAGES,
  type TrackerDraft,
  type TrackerEntry,
  type TrackerStage,
} from "@/lib/tracker";

type Update = (fn: (s: ProgressState) => ProgressState) => void;

const emptyDraft: TrackerDraft = { title: "", company: "", url: "", notes: "", stage: "Saved" };
const inputClass =
  "h-11 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring";

/**
 * Tier 3 application tracker: add (manual or pasted link), edit
 * title/company/url/notes/stage, delete (tombstoned so it syncs), stage
 * moves with XP, and an in-app stale-stage nudge after 7+ quiet days.
 * Local-first via useProgress; cloud sync rides progress sync and its
 * failures surface here (and in the global sync toast).
 */
export function TrackerBoard({ state, update }: { state: ProgressState; update: Update }) {
  const [draft, setDraft] = useState<TrackerDraft>(emptyDraft);
  const [pasteUrl, setPasteUrl] = useState("");
  const [formError, setFormError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [syncError, setSyncError] = useState("");
  const [nudgeDismissed, setNudgeDismissed] = useState(false);
  const signedIn = Boolean(getStoredSession());

  useEffect(() => {
    const onSyncError = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail) setSyncError(detail);
    };
    window.addEventListener("wp-sync-error", onSyncError);
    return () => window.removeEventListener("wp-sync-error", onSyncError);
  }, []);

  const stale = useMemo(() => staleTrackerEntries(state.tracker, new Date()), [state.tracker]);

  function add(e: React.FormEvent) {
    e.preventDefault();
    const error = validateTrackerDraft(draft);
    if (error) {
      setFormError(error);
      return;
    }
    setFormError("");
    const entryId = crypto.randomUUID();
    const entry = entryFromDraft(entryId, draft, new Date());
    update((s) => {
      const next = addTrackerEntry(s.tracker, entry, s.deletedTrackerIds ?? []);
      return applyAward(
        { ...s, tracker: next.tracker, deletedTrackerIds: next.deletedTrackerIds },
        "save_job",
        { dedupeKey: `save:tracker:${entryId}`, label: "Job saved to tracker" },
      );
    });
    setDraft(emptyDraft);
  }

  function addFromUrl(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parsePastedJobUrl(pasteUrl);
    if (!parsed) {
      setFormError(
        "That does not look like a job link. Paste the full URL from Indeed, LinkedIn, Handshake, or a company careers page.",
      );
      return;
    }
    setFormError("");
    const entryId = crypto.randomUUID();
    const entry = entryFromDraft(
      entryId,
      {
        title: parsed.titleGuess || "Saved job",
        company: parsed.companyGuess || parsed.source,
        url: parsed.url,
        notes: `Saved from ${parsed.source} link. Paste the description into Interview Prep to score against it.`,
        stage: "Saved",
      },
      new Date(),
    );
    update((s) => {
      const next = addTrackerEntry(s.tracker, entry, s.deletedTrackerIds ?? []);
      return applyAward(
        { ...s, tracker: next.tracker, deletedTrackerIds: next.deletedTrackerIds },
        "save_job",
        { dedupeKey: `save:tracker:${entryId}`, label: "Job saved to tracker" },
      );
    });
    setPasteUrl("");
  }

  function move(entry: TrackerEntry, stage: TrackerStage) {
    if (stage === entry.stage) return;
    update((s) =>
      applyAward(
        { ...s, tracker: moveTrackerStage(s.tracker, entry.id, stage, new Date()) },
        "tracker_move",
        // Once per stage per entry: toggling back and forth cannot farm XP.
        { dedupeKey: `tracker-move:${entry.id}:${stage}`, label: `Moved to ${stage}` },
      ),
    );
  }

  function remove(entry: TrackerEntry) {
    update((s) => {
      const next = deleteTrackerEntry(s.tracker, s.deletedTrackerIds, entry.id);
      return { ...s, tracker: next.tracker, deletedTrackerIds: next.deletedTrackerIds };
    });
    setConfirmDeleteId(null);
    if (editingId === entry.id) setEditingId(null);
  }

  return (
    <div className="mt-4">
      {!signedIn && (
        <p className="mb-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm leading-6 text-muted-foreground">
          <CloudOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          You're not signed in, so this tracker lives only in this browser. Sign in and it syncs to
          your account across devices.
        </p>
      )}
      {syncError && (
        <div
          role="alert"
          className="mb-3 flex items-start justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm leading-6"
        >
          <p>{syncError}</p>
          <button
            type="button"
            aria-label="Dismiss sync message"
            onClick={() => setSyncError("")}
            className="shrink-0 rounded p-1 hover:bg-muted"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {stale.length > 0 && !nudgeDismissed && (
        <section
          aria-label="Applications waiting on a follow-up"
          className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4"
        >
          <div className="flex items-start justify-between gap-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <AlarmClock className="h-4 w-4" aria-hidden="true" />
              {stale.length === 1
                ? "One application has gone quiet"
                : `${stale.length} applications have gone quiet`}
            </h3>
            <button
              type="button"
              onClick={() => setNudgeDismissed(true)}
              className="text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              Dismiss for now
            </button>
          </div>
          <ul className="mt-2 space-y-2 text-sm leading-6">
            {stale.slice(0, 5).map(({ entry, daysInStage, suggestion }) => (
              <li key={entry.id}>
                <span className="font-semibold">{entry.title}</span>
                {entry.company ? <> at {entry.company}</> : null} — {daysInStage} days in{" "}
                {entry.stage}. <span className="text-muted-foreground">{suggestion}</span>
              </li>
            ))}
          </ul>
          {stale.length > 5 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Plus {stale.length - 5} more below.
            </p>
          )}
        </section>
      )}

      <form onSubmit={add} className="rounded-xl border bg-card p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">
            <span className="mb-1 block">Job title</span>
            <input
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              placeholder="e.g. Care Coordinator"
              maxLength={160}
              className={inputClass}
            />
          </label>
          <label className="text-sm font-medium">
            <span className="mb-1 block">Company</span>
            <input
              value={draft.company}
              onChange={(e) => setDraft({ ...draft, company: e.target.value })}
              placeholder="e.g. Acme Health"
              maxLength={160}
              className={inputClass}
            />
          </label>
          <label className="text-sm font-medium">
            <span className="mb-1 block">Posting link (optional)</span>
            <input
              value={draft.url ?? ""}
              onChange={(e) => setDraft({ ...draft, url: e.target.value })}
              placeholder="https://…"
              inputMode="url"
              maxLength={1000}
              className={inputClass}
            />
          </label>
          <label className="text-sm font-medium">
            <span className="mb-1 block">Stage</span>
            <select
              value={draft.stage}
              onChange={(e) => setDraft({ ...draft, stage: e.target.value as TrackerStage })}
              className={inputClass}
            >
              {TRACKER_STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {stage}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium sm:col-span-2">
            <span className="mb-1 block">Notes (optional)</span>
            <textarea
              value={draft.notes ?? ""}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              placeholder="Recruiter name, deadline, salary range, follow-up date…"
              maxLength={2000}
              rows={2}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </label>
        </div>
        <button
          type="submit"
          className="mt-3 h-11 rounded-md bg-primary px-5 font-semibold text-primary-foreground"
        >
          Add to tracker
        </button>
      </form>

      <form
        onSubmit={addFromUrl}
        className="mt-3 flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row"
      >
        <input
          value={pasteUrl}
          onChange={(e) => setPasteUrl(e.target.value)}
          placeholder="Paste a job link (Indeed, LinkedIn, Handshake…)"
          inputMode="url"
          className={`${inputClass} flex-1`}
          aria-label="Paste a job URL"
        />
        <button type="submit" className="h-11 shrink-0 rounded-md border px-5 font-semibold">
          Save link to tracker
        </button>
      </form>
      {formError && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {formError}
        </p>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        We only read the link itself — we never fetch or scrape the posting page.
      </p>

      {state.tracker.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          Nothing tracked yet. Add the first real job you are going after.
        </p>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {TRACKER_STAGES.map((stage) => {
            const entries = state.tracker.filter((t) => t.stage === stage);
            return (
              <div key={stage} className="rounded-xl border bg-card p-3">
                <h3 className="text-sm font-semibold">
                  {stage} <span className="text-muted-foreground">({entries.length})</span>
                </h3>
                <div className="mt-2 space-y-2">
                  {entries.map((entry) => (
                    <article key={entry.id} className="rounded-lg border bg-background p-3">
                      {editingId === entry.id ? (
                        <TrackerEntryEditor
                          entry={entry}
                          onCancel={() => setEditingId(null)}
                          onSave={(edited) => {
                            update((s) => ({
                              ...s,
                              tracker: editTrackerEntry(s.tracker, entry.id, edited, new Date()),
                            }));
                            setEditingId(null);
                          }}
                        />
                      ) : (
                        <>
                          <p className="text-sm font-semibold">{entry.title}</p>
                          {entry.company && (
                            <p className="text-xs text-muted-foreground">{entry.company}</p>
                          )}
                          {normalizeTrackerUrl(entry.url) && (
                            <a
                              href={normalizeTrackerUrl(entry.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-1 block break-all text-xs font-medium text-primary underline"
                            >
                              Open posting
                            </a>
                          )}
                          {entry.notes && (
                            <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-muted-foreground">
                              {entry.notes}
                            </p>
                          )}
                          <label className="mt-2 block text-xs text-muted-foreground">
                            Move to
                            <select
                              value={entry.stage}
                              onChange={(e) => move(entry, e.target.value as TrackerStage)}
                              className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm text-foreground"
                            >
                              {TRACKER_STAGES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </label>
                          {confirmDeleteId === entry.id ? (
                            <div className="mt-2 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs leading-5">
                              <p>
                                Delete “{entry.title}” from your tracker? This syncs to your other
                                devices.
                              </p>
                              <div className="mt-2 flex gap-2">
                                <button
                                  type="button"
                                  onClick={() => remove(entry)}
                                  className="h-8 rounded-md bg-destructive px-3 font-semibold text-destructive-foreground"
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="h-8 rounded-md border px-3 font-semibold"
                                >
                                  Keep it
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="mt-2 flex gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingId(entry.id)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-semibold hover:bg-muted"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(entry.id)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-semibold text-destructive hover:bg-destructive/5"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function TrackerEntryEditor({
  entry,
  onSave,
  onCancel,
}: {
  entry: TrackerEntry;
  onSave: (draft: TrackerDraft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<TrackerDraft>({
    title: entry.title,
    company: entry.company,
    url: entry.url ?? "",
    notes: entry.notes ?? "",
    stage: entry.stage,
  });
  const [error, setError] = useState("");
  const idPrefix = `tracker-edit-${entry.id}`;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const problem = validateTrackerDraft(draft);
        if (problem) {
          setError(problem);
          return;
        }
        onSave(draft);
      }}
      className="space-y-2"
    >
      <label className="block text-xs font-medium" htmlFor={`${idPrefix}-title`}>
        Job title
      </label>
      <input
        id={`${idPrefix}-title`}
        value={draft.title}
        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        maxLength={160}
        className={inputClass}
      />
      <label className="block text-xs font-medium" htmlFor={`${idPrefix}-company`}>
        Company
      </label>
      <input
        id={`${idPrefix}-company`}
        value={draft.company}
        onChange={(e) => setDraft({ ...draft, company: e.target.value })}
        maxLength={160}
        className={inputClass}
      />
      <label className="block text-xs font-medium" htmlFor={`${idPrefix}-url`}>
        Posting link
      </label>
      <input
        id={`${idPrefix}-url`}
        value={draft.url ?? ""}
        onChange={(e) => setDraft({ ...draft, url: e.target.value })}
        placeholder="https://…"
        inputMode="url"
        maxLength={1000}
        className={inputClass}
      />
      <label className="block text-xs font-medium" htmlFor={`${idPrefix}-stage`}>
        Stage
      </label>
      <select
        id={`${idPrefix}-stage`}
        value={draft.stage}
        onChange={(e) => setDraft({ ...draft, stage: e.target.value as TrackerStage })}
        className={inputClass}
      >
        {TRACKER_STAGES.map((stage) => (
          <option key={stage} value={stage}>
            {stage}
          </option>
        ))}
      </select>
      <label className="block text-xs font-medium" htmlFor={`${idPrefix}-notes`}>
        Notes
      </label>
      <textarea
        id={`${idPrefix}-notes`}
        value={draft.notes ?? ""}
        onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
        maxLength={2000}
        rows={3}
        className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
      />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground"
        >
          Save changes
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="h-9 rounded-md border px-3 text-sm font-semibold"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
