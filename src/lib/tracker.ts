/**
 * Tier 3 tracker core: pure logic for the application tracker.
 *
 * Local-first: entries live in ProgressState.tracker (localStorage) and
 * sync to public.tracker_entries (migration 20261212030000) when signed
 * in. Deletions are tombstones (deletedTrackerIds locally, deleted_at
 * rows in cloud) so a delete on one device never resurrects from a stale
 * copy on another — same contract as the Tier 1 progress merge.
 */

export const TRACKER_STAGES = [
  "Saved",
  "Applied",
  "Screening",
  "Interview",
  "Offer",
  "Accepted",
  "Rejected",
  "Withdrawn",
] as const;
export type TrackerStage = (typeof TRACKER_STAGES)[number];

export type TrackerEntry = {
  id: string;
  title: string;
  company: string;
  url?: string;
  stage: TrackerStage;
  notes?: string;
  updatedAt: string;
};

/** Stages where waiting is expected to end; never stale-nudged. */
export const TERMINAL_TRACKER_STAGES: readonly TrackerStage[] = [
  "Accepted",
  "Rejected",
  "Withdrawn",
];

export const STALE_STAGE_DAYS = 7;

export const TRACKER_LIMITS = {
  title: 160,
  company: 160,
  url: 1000,
  notes: 2000,
  entries: 1000,
} as const;

/**
 * Only http(s) posting links are kept. Anything else (javascript:, data:,
 * scheme-relative, unparseable) is dropped rather than rendered as a link.
 */
export function normalizeTrackerUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, TRACKER_LIMITS.url);
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Validate one untrusted entry (localStorage JSON or a cloud row). */
export function sanitizeTrackerEntry(raw: unknown): TrackerEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r["id"] === "string" ? r["id"].slice(0, 200) : "";
  const title = cleanText(r["title"], TRACKER_LIMITS.title);
  if (!id || !title) return null;
  const url = normalizeTrackerUrl(r["url"]);
  const notes = cleanText(r["notes"], TRACKER_LIMITS.notes);
  return {
    id,
    title,
    company: cleanText(r["company"], TRACKER_LIMITS.company),
    ...(url ? { url } : {}),
    stage: (TRACKER_STAGES as readonly string[]).includes(r["stage"] as string)
      ? (r["stage"] as TrackerStage)
      : "Saved",
    ...(notes ? { notes } : {}),
    updatedAt: typeof r["updatedAt"] === "string" ? r["updatedAt"] : "",
  };
}

export function sanitizeTracker(raw: unknown): TrackerEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: TrackerEntry[] = [];
  for (const item of raw) {
    const entry = sanitizeTrackerEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    out.push(entry);
    if (out.length >= TRACKER_LIMITS.entries) break;
  }
  return out;
}

export type TrackerDraft = {
  title: string;
  company: string;
  url?: string;
  notes?: string;
  stage: TrackerStage;
};

/** Returns an error message, or null when the draft can be saved. */
export function validateTrackerDraft(draft: TrackerDraft): string | null {
  if (!draft.title.trim()) return "Give the job a title.";
  if (!draft.company.trim()) return "Add the company name.";
  if (draft.url?.trim() && !normalizeTrackerUrl(draft.url)) {
    return "That link doesn't look like a web address. Paste the full https:// posting link, or leave it blank.";
  }
  return null;
}

export function entryFromDraft(id: string, draft: TrackerDraft, now: Date): TrackerEntry {
  const url = normalizeTrackerUrl(draft.url);
  const notes = cleanText(draft.notes, TRACKER_LIMITS.notes);
  return {
    id,
    title: cleanText(draft.title, TRACKER_LIMITS.title),
    company: cleanText(draft.company, TRACKER_LIMITS.company),
    ...(url ? { url } : {}),
    stage: draft.stage,
    ...(notes ? { notes } : {}),
    updatedAt: now.toISOString(),
  };
}

export function addTrackerEntry(
  tracker: TrackerEntry[],
  entry: TrackerEntry,
  deletedTrackerIds: string[] = [],
): { tracker: TrackerEntry[]; deletedTrackerIds: string[] } {
  return {
    tracker: [entry, ...tracker.filter((t) => t.id !== entry.id)].slice(0, TRACKER_LIMITS.entries),
    // Re-adding an id clears its tombstone so the entry can live again.
    deletedTrackerIds: deletedTrackerIds.filter((id) => id !== entry.id),
  };
}

export function editTrackerEntry(
  tracker: TrackerEntry[],
  id: string,
  draft: TrackerDraft,
  now: Date,
): TrackerEntry[] {
  return tracker.map((t) => (t.id === id ? entryFromDraft(id, draft, now) : t));
}

export function moveTrackerStage(
  tracker: TrackerEntry[],
  id: string,
  stage: TrackerStage,
  now: Date,
): TrackerEntry[] {
  return tracker.map((t) =>
    t.id === id && t.stage !== stage ? { ...t, stage, updatedAt: now.toISOString() } : t,
  );
}

/** Delete = remove locally + tombstone so cloud copies stay deleted. */
export function deleteTrackerEntry(
  tracker: TrackerEntry[],
  deletedTrackerIds: string[] | undefined,
  id: string,
): { tracker: TrackerEntry[]; deletedTrackerIds: string[] } {
  return {
    tracker: tracker.filter((t) => t.id !== id),
    deletedTrackerIds: [...new Set([...(deletedTrackerIds ?? []), id])].slice(-1000),
  };
}

/**
 * Local-first merge: union by id minus tombstones; on conflict the newer
 * updatedAt wins (ties keep local, the device the user is looking at).
 */
export function mergeTrackerEntries(
  local: TrackerEntry[],
  cloud: TrackerEntry[],
  tombstones: Iterable<string> = [],
): TrackerEntry[] {
  const deleted = new Set(tombstones);
  const byId = new Map<string, TrackerEntry>();
  for (const t of cloud) if (!deleted.has(t.id)) byId.set(t.id, t);
  for (const t of local) {
    if (deleted.has(t.id)) continue;
    const existing = byId.get(t.id);
    if (!existing || Date.parse(t.updatedAt) >= Date.parse(existing.updatedAt)) byId.set(t.id, t);
  }
  return [...byId.values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/* ---- Stale-stage nudge (in-app only; no email/push infra) ---- */

export type StaleTrackerEntry = {
  entry: TrackerEntry;
  daysInStage: number;
  suggestion: string;
};

const STALE_SUGGESTIONS: Partial<Record<TrackerStage, string>> = {
  Saved: "Still interested? Apply, or clear it out so the board stays honest.",
  Applied: "A short, polite follow-up to the recruiter is fair game now.",
  Screening: "Check your inbox (and spam) for a scheduling link, then nudge if it's quiet.",
  Interview: "Send a thank-you note and ask what the next step looks like.",
  Offer: "Offers don't wait forever — reply, even if it's just to ask for a day to decide.",
};

/** Entries sitting in a non-terminal stage longer than `days` (default 7). */
export function staleTrackerEntries(
  tracker: TrackerEntry[],
  now: Date,
  days: number = STALE_STAGE_DAYS,
): StaleTrackerEntry[] {
  const out: StaleTrackerEntry[] = [];
  for (const entry of tracker) {
    if (TERMINAL_TRACKER_STAGES.includes(entry.stage)) continue;
    const since = Date.parse(entry.updatedAt);
    if (!Number.isFinite(since)) continue;
    const daysInStage = Math.floor((now.getTime() - since) / 86_400_000);
    if (daysInStage > days) {
      out.push({
        entry,
        daysInStage,
        suggestion: STALE_SUGGESTIONS[entry.stage] ?? "Time for a gentle follow-up.",
      });
    }
  }
  return out.sort((a, b) => b.daysInStage - a.daysInStage);
}

/* ---- Cloud row mapping (public.tracker_entries) ---- */

export type TrackerEntryRow = {
  user_id: string;
  entry_id: string;
  title: string;
  company: string;
  url: string | null;
  stage: string;
  notes: string | null;
  entry_updated_at: string;
  deleted_at: string | null;
};

export function trackerEntryToRow(userId: string, entry: TrackerEntry): TrackerEntryRow {
  return {
    user_id: userId,
    entry_id: entry.id,
    title: entry.title.slice(0, TRACKER_LIMITS.title),
    company: entry.company.slice(0, TRACKER_LIMITS.company),
    url: normalizeTrackerUrl(entry.url) ?? null,
    stage: entry.stage,
    notes: entry.notes ? entry.notes.slice(0, TRACKER_LIMITS.notes) : null,
    entry_updated_at: entry.updatedAt || new Date(0).toISOString(),
    deleted_at: null,
  };
}

/** Tombstone row: keeps the delete propagating to other devices. */
export function trackerTombstoneToRow(userId: string, entryId: string, now: Date): TrackerEntryRow {
  return {
    user_id: userId,
    entry_id: entryId,
    title: "",
    company: "",
    url: null,
    stage: "Saved",
    notes: null,
    entry_updated_at: now.toISOString(),
    deleted_at: now.toISOString(),
  };
}

export function rowToTrackerEntry(row: Partial<TrackerEntryRow>): TrackerEntry | null {
  if (row.deleted_at) return null;
  return sanitizeTrackerEntry({
    id: row.entry_id,
    title: row.title,
    company: row.company,
    url: row.url ?? undefined,
    stage: row.stage,
    notes: row.notes ?? undefined,
    updatedAt: row.entry_updated_at,
  });
}

/**
 * Split cloud rows into live entries + tombstone ids. A row whose
 * entry_updated_at is older than a tombstone for the same id is already
 * excluded because each (user, entry) has exactly one row.
 */
export function splitTrackerRows(rows: Partial<TrackerEntryRow>[]): {
  entries: TrackerEntry[];
  tombstoneIds: string[];
} {
  const entries: TrackerEntry[] = [];
  const tombstoneIds: string[] = [];
  for (const row of rows) {
    if (typeof row.entry_id !== "string" || !row.entry_id) continue;
    if (row.deleted_at) {
      tombstoneIds.push(row.entry_id);
      continue;
    }
    const entry = rowToTrackerEntry(row);
    if (entry) entries.push(entry);
  }
  return { entries, tombstoneIds };
}

/**
 * Decide which rows to upsert given what the cloud already has, so a
 * stale device never overwrites a newer edit or resurrects a newer
 * delete from another device (last-write-wins by entry_updated_at).
 * `localUpdatedAt` (last local mutation) stands in for delete time,
 * since tombstone ids carry no timestamp of their own.
 */
export function trackerRowsToPush(
  userId: string,
  entries: TrackerEntry[],
  tombstoneIds: string[],
  cloudRows: Partial<TrackerEntryRow>[],
  localUpdatedAt: string | undefined,
  now: Date,
): TrackerEntryRow[] {
  const cloud = new Map<string, Partial<TrackerEntryRow>>();
  for (const row of cloudRows) {
    if (typeof row.entry_id === "string") cloud.set(row.entry_id, row);
  }
  const rows: TrackerEntryRow[] = [];
  for (const entry of entries) {
    const existing = cloud.get(entry.id);
    if (existing) {
      const cloudTime = Date.parse(existing.deleted_at ?? existing.entry_updated_at ?? "");
      const localTime = Date.parse(entry.updatedAt);
      // Cloud copy (edit or delete) is newer: leave it; next load merges it in.
      if (Number.isFinite(cloudTime) && (!Number.isFinite(localTime) || cloudTime > localTime))
        continue;
    }
    rows.push(trackerEntryToRow(userId, entry));
  }
  const localMutation = Date.parse(localUpdatedAt ?? "");
  for (const id of tombstoneIds) {
    const existing = cloud.get(id);
    if (existing && !existing.deleted_at) {
      const cloudTime = Date.parse(existing.entry_updated_at ?? "");
      // A live cloud edit newer than our last local mutation wins over
      // re-sending an old tombstone.
      if (Number.isFinite(cloudTime) && Number.isFinite(localMutation) && cloudTime > localMutation)
        continue;
    }
    if (existing?.deleted_at) continue; // already tombstoned in cloud
    rows.push(trackerTombstoneToRow(userId, id, now));
  }
  return rows;
}
