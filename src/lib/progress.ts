import { useEffect, useState, useCallback } from "react";
import { getStoredSession, getValidSession, loadCloudProgress, saveCloudProgress } from "@/lib/supabase";
import type { Job } from "@/lib/data";
import { normalizeProfileLink } from "@/lib/profile-links";

export type PracticeMode = "training" | "simulation" | "market-reality";

export type Evaluation = {
  decision: "interview" | "more_info" | "qualified_not_selected" | "reject";
  score: number;
  summary: string;
  strengths: string[];
  gaps: string[];
  criteria: { name: string; score: number; note: string }[];
  actionPlan?: { step: string; timeline: string; action: string }[];
};

export type InterviewResult = {
  overall: number;
  summary: string;
  scores: { name: string; score: number; evidence: string }[];
  improvements: string[];
};

export type Application = {
  id: string;
  jobId: string;
  submittedAt: string;
  mode?: PracticeMode;
  resume: string;
  coverLetter: string;
  evaluation?: Evaluation;
  interview?: InterviewResult;
  /** Snapshot so DB-only catalog jobs still resolve in interview/feedback. */
  jobSnapshot?: Job;
};

export const TRACKER_STAGES = [
  "Saved","Applied","Screening","Interview","Offer","Accepted","Rejected","Withdrawn",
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

export type Plan = "free" | "pro";

export type ProgressState = {
  name: string;
  resume: string;
  contactEmail: string;
  phone: string;
  city: string;
  state: string;
  zipCode: string;
  avatarDataUrl: string;
  /** User-pasted profile URLs (https-only, brand-host checked). */
  linkedinUrl: string;
  indeedUrl: string;
  handshakeUrl: string;
  portfolioUrl: string;
  /** Opt-in: show the profile links above on public share pages. */
  shareProfileLinks: boolean;
  saved: string[];
  applications: Application[];
  tracker: TrackerEntry[];
  plan: Plan;
  freeScoreUsedAt?: string;
  /** Last local mutation; drives cloud-vs-local merge (no unconditional overwrite). */
  updatedAt?: string;
  /** Tombstones so deletions propagate instead of resurrecting on union merge. */
  deletedApplicationIds?: string[];
  deletedTrackerIds?: string[];
  deletedSavedIds?: string[];
};

/**
 * User-scoped storage (Tier 1.2): each signed-in user gets their own key;
 * signed-out work lives under "anon" and is only claimed into an account
 * when it was created in this same browser session (session marker), so a
 * shared browser never hands user A's data to user B.
 */
const LEGACY_KEY = "workforce-prep-v1";
const KEY_PREFIX = "badgester-progress-v1:";
const ANON_CLAIM_MARKER = "badgester-anon-claimable";

export function progressKeyFor(userId: string | null | undefined): string {
  return KEY_PREFIX + (userId ? userId : "anon");
}

export const emptyProgress: ProgressState = {
  name: "", resume: "", contactEmail: "", phone: "", city: "", state: "",
  zipCode: "", avatarDataUrl: "", linkedinUrl: "", indeedUrl: "",
  handshakeUrl: "", portfolioUrl: "", shareProfileLinks: false,
  saved: [], applications: [], tracker: [],
  plan: "free",
};

function str(v: unknown, max = 20000): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}
function strArr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 500) : [];
}

/** Validate untrusted localStorage JSON field by field; never trust shape. */
export function sanitizeProgress(raw: unknown): ProgressState {
  if (!raw || typeof raw !== "object") return { ...emptyProgress };
  const r = raw as Record<string, unknown>;
  const applications = Array.isArray(r["applications"])
    ? (r["applications"] as unknown[]).filter(
        (a): a is Application =>
          Boolean(a) && typeof a === "object" &&
          typeof (a as Application).id === "string" &&
          typeof (a as Application).jobId === "string",
      ).slice(0, 500)
    : [];
  const tracker = Array.isArray(r["tracker"])
    ? (r["tracker"] as unknown[])
        .filter(
          (t): t is TrackerEntry =>
            Boolean(t) && typeof t === "object" &&
            typeof (t as TrackerEntry).id === "string" &&
            typeof (t as TrackerEntry).title === "string",
        )
        .map((t) => ({
          ...t,
          stage: (TRACKER_STAGES as readonly string[]).includes(t.stage) ? t.stage : ("Saved" as TrackerStage),
          company: typeof t.company === "string" ? t.company : "",
          updatedAt: typeof t.updatedAt === "string" ? t.updatedAt : "",
        }))
        .slice(0, 1000)
    : [];
  return {
    name: str(r["name"], 200),
    resume: str(r["resume"], 60000),
    contactEmail: str(r["contactEmail"], 254),
    phone: str(r["phone"], 40),
    city: str(r["city"], 100),
    state: str(r["state"], 50),
    zipCode: str(r["zipCode"], 10),
    avatarDataUrl: str(r["avatarDataUrl"], 600000),
    linkedinUrl: normalizeProfileLink("linkedin", str(r["linkedinUrl"], 500)),
    indeedUrl: normalizeProfileLink("indeed", str(r["indeedUrl"], 500)),
    handshakeUrl: normalizeProfileLink("handshake", str(r["handshakeUrl"], 500)),
    portfolioUrl: normalizeProfileLink("portfolio", str(r["portfolioUrl"], 500)),
    shareProfileLinks: r["shareProfileLinks"] === true,
    saved: strArr(r["saved"]),
    applications,
    tracker,
    plan: r["plan"] === "pro" ? "pro" : "free",
    ...(typeof r["freeScoreUsedAt"] === "string" ? { freeScoreUsedAt: r["freeScoreUsedAt"] } : {}),
    ...(typeof r["updatedAt"] === "string" ? { updatedAt: r["updatedAt"] } : {}),
    deletedApplicationIds: strArr(r["deletedApplicationIds"]),
    deletedTrackerIds: strArr(r["deletedTrackerIds"]),
    deletedSavedIds: strArr(r["deletedSavedIds"]),
  };
}

function readKey(key: string): ProgressState | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? sanitizeProgress(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function currentUserId(): string | null {
  return getStoredSession()?.user.id ?? null;
}

export function readProgress(userId: string | null = currentUserId()): ProgressState {
  const scoped = readKey(progressKeyFor(userId));
  if (scoped) return scoped;
  if (!userId) {
    // One-time legacy migration into the anon bucket only.
    const legacy = readKey(LEGACY_KEY);
    if (legacy) {
      try { localStorage.setItem(progressKeyFor(null), JSON.stringify(legacy)); } catch { /* quota */ }
      return legacy;
    }
  }
  return { ...emptyProgress };
}

function writeProgress(state: ProgressState, userId: string | null = currentUserId()): boolean {
  try {
    localStorage.setItem(progressKeyFor(userId), JSON.stringify(state));
    if (!userId) {
      try { sessionStorage.setItem(ANON_CLAIM_MARKER, "1"); } catch { /* ignore */ }
    }
    return true;
  } catch {
    window.dispatchEvent(new CustomEvent("wp-sync-error", {
      detail: "Browser storage is full, so the latest change could not be saved on this device.",
    }));
    return false;
  }
}

/**
 * Merge local + cloud without resurrecting deletions or letting a stale
 * cloud snapshot overwrite newer local work. Profile fields follow the
 * newer updatedAt; collections union by id minus tombstones.
 */
export function mergeProgress(local: ProgressState, cloud: ProgressState): ProgressState {
  const deletedApps = new Set([...(local.deletedApplicationIds ?? []), ...(cloud.deletedApplicationIds ?? [])]);
  const deletedTracker = new Set([...(local.deletedTrackerIds ?? []), ...(cloud.deletedTrackerIds ?? [])]);
  const deletedSaved = new Set([...(local.deletedSavedIds ?? []), ...(cloud.deletedSavedIds ?? [])]);
  const apps = new Map<string, Application>();
  for (const a of cloud.applications) if (!deletedApps.has(a.id)) apps.set(a.id, a);
  for (const a of local.applications) if (!deletedApps.has(a.id)) apps.set(a.id, a);
  const tracker = new Map<string, TrackerEntry>();
  for (const t of cloud.tracker) if (!deletedTracker.has(t.id)) tracker.set(t.id, t);
  for (const t of local.tracker) {
    if (deletedTracker.has(t.id)) continue;
    const existing = tracker.get(t.id);
    if (!existing || Date.parse(t.updatedAt) >= Date.parse(existing.updatedAt)) tracker.set(t.id, t);
  }
  const localNewer = Date.parse(local.updatedAt ?? "") >= Date.parse(cloud.updatedAt ?? "");
  const profileSource = localNewer ? local : cloud;
  return {
    ...profileSource,
    saved: [...new Set([...cloud.saved, ...local.saved])].filter((id) => !deletedSaved.has(id)),
    applications: [...apps.values()].sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt)),
    tracker: [...tracker.values()],
    plan: local.plan,
    ...(local.freeScoreUsedAt ? { freeScoreUsedAt: local.freeScoreUsedAt } : {}),
    ...((localNewer ? local.updatedAt : cloud.updatedAt) ? { updatedAt: (localNewer ? local.updatedAt : cloud.updatedAt) as string } : {}),
    deletedApplicationIds: [...deletedApps],
    deletedTrackerIds: [...deletedTracker],
    deletedSavedIds: [...deletedSaved],
  };
}

/* Sequenced, debounced cloud saves: latest state wins, never out of order. */
let saveChain: Promise<void> = Promise.resolve();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSave: ProgressState | null = null;

export function queueCloudSave(state: ProgressState): void {
  pendingSave = state;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const toSave = pendingSave;
    pendingSave = null;
    if (!toSave) return;
    saveChain = saveChain
      .then(() => saveCloudProgress(toSave))
      .catch((error: unknown) => {
        window.dispatchEvent(new CustomEvent("wp-sync-error", {
          detail: error instanceof Error ? error.message : "Cloud sync failed.",
        }));
      });
  }, 600);
}

export function useProgress() {
  const [state, setState] = useState<ProgressState>(emptyProgress);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    setState(readProgress());
    setReady(true);

    const syncFromCloud = async () => {
      const session = getStoredSession();
      if (!session) { setState(readProgress(null)); return; }
      const userId = session.user.id;
      try {
        let local = readProgress(userId);
        // Claim same-session anon work into the account exactly once.
        let claimable = false;
        try { claimable = sessionStorage.getItem(ANON_CLAIM_MARKER) === "1"; } catch { /* ignore */ }
        const anon = readKey(progressKeyFor(null));
        if (claimable && anon && (anon.applications.length || anon.resume || anon.saved.length)) {
          local = mergeProgress(anon, local);
          writeProgress(local, userId);
          try {
            localStorage.removeItem(progressKeyFor(null));
            sessionStorage.removeItem(ANON_CLAIM_MARKER);
          } catch { /* ignore */ }
        }
        const cloud = await loadCloudProgress(local);
        if (!active) return;
        if (cloud) {
          const merged = mergeProgress(readProgress(userId), cloud.progress);
          writeProgress(merged, userId);
          setState(merged);
          window.dispatchEvent(new Event("wp-progress"));
          if (cloud.needsRepair) queueCloudSave(merged);
        } else {
          queueCloudSave(local);
        }
      } catch (error) {
        if (active) {
          window.dispatchEvent(new CustomEvent("wp-sync-error", {
            detail: error instanceof Error ? error.message : "Cloud sync failed.",
          }));
        }
      }
    };

    const syncEntitlement = async () => {
      const session = await getValidSession();
      if (!session) return;
      try {
        const { getMyEntitlement } = await import("@/lib/billing.functions");
        const entitlement = await getMyEntitlement({ data: { accessToken: session.access_token } });
        if (!active || !entitlement.available) return;
        const current = readProgress(session.user.id);
        const next: ProgressState = { ...current, plan: entitlement.plan };
        if (entitlement.freeScoreUsedAt) next.freeScoreUsedAt = entitlement.freeScoreUsedAt;
        else delete next.freeScoreUsedAt;
        writeProgress(next, session.user.id);
        setState(next);
        window.dispatchEvent(new Event("wp-progress"));
      } catch { /* best-effort; server checks authoritative */ }
    };

    const onLocalProgress = () => setState(readProgress());
    const onAuthChange = () => { setState(readProgress()); void syncFromCloud(); void syncEntitlement(); };
    window.addEventListener("wp-progress", onLocalProgress);
    window.addEventListener("wp-auth", onAuthChange);
    void syncFromCloud();
    void syncEntitlement();
    return () => {
      active = false;
      window.removeEventListener("wp-progress", onLocalProgress);
      window.removeEventListener("wp-auth", onAuthChange);
    };
  }, []);
  const update = useCallback((fn: (s: ProgressState) => ProgressState) => {
    const userId = currentUserId();
    const next = { ...fn(readProgress(userId)), updatedAt: new Date().toISOString() };
    writeProgress(next, userId);
    setState(next);
    window.dispatchEvent(new Event("wp-progress"));
    if (userId) queueCloudSave(next);
  }, []);
  return { state, update, ready };
}

export function xpFor(s: ProgressState) {
  let xp = 0;
  for (const a of s.applications) {
    xp += 50;
    if (a.evaluation?.decision === "interview") xp += 75;
    if (a.interview) xp += 100 + a.interview.overall;
  }
  if (s.resume.length > 200) xp += 50;
  return xp;
}

export function levelFor(xp: number) {
  const level = Math.floor(xp / 250) + 1;
  return { level, into: xp % 250, next: 250 };
}

export function achievements(s: ProgressState) {
  const apps = s.applications;
  return [
    { name: "Resume ready", desc: "Add a resume of 200+ characters", done: s.resume.length > 200 },
    { name: "First application", desc: "Submit your first application", done: apps.length >= 1 },
    { name: "Got the call", desc: "Earn an interview invitation", done: apps.some((a) => a.evaluation?.decision === "interview") },
    { name: "Interview complete", desc: "Finish an AI interview", done: apps.some((a) => a.interview) },
    { name: "Strong performer", desc: "Score 80+ in an interview", done: apps.some((a) => (a.interview?.overall ?? 0) >= 80) },
    { name: "Persistent", desc: "Submit 5 applications", done: apps.length >= 5 },
  ];
}

export function canScore(s: ProgressState): boolean {
  return s.plan === "pro" || !s.freeScoreUsedAt;
}

export function scoreHistoryFor(s: ProgressState, jobId: string) {
  return s.applications
    .filter((a) => a.jobId === jobId && a.evaluation)
    .map((a) => ({ submittedAt: a.submittedAt, score: a.evaluation!.score }))
    .sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt));
}
