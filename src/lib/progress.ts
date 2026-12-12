import { useEffect, useState, useCallback } from "react";
import { getStoredSession, getValidSession, loadCloudProgress, saveCloudProgress } from "@/lib/supabase";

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
};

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
  saved: string[];
  applications: Application[];
  tracker: TrackerEntry[];
  plan: Plan;
  freeScoreUsedAt?: string;
};

const KEY = "workforce-prep-v1";
const empty: ProgressState = {
  name: "",
  resume: "",
  contactEmail: "",
  phone: "",
  city: "",
  state: "",
  zipCode: "",
  avatarDataUrl: "",
  saved: [],
  applications: [],
  tracker: [],
  plan: "free",
};

function read(): ProgressState {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...empty, ...JSON.parse(raw) } : empty;
  } catch {
    return empty;
  }
}

export function useProgress() {
  const [state, setState] = useState<ProgressState>(empty);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    const local = read();
    setState(local);
    setReady(true);

    const syncFromCloud = async () => {
      if (!getStoredSession()) return;
      try {
        const localProgress = read();
        const cloud = await loadCloudProgress(localProgress);
        if (!active) return;
        if (cloud) {
          // Cloud reads can finish after a just-submitted application has been
          // written locally but before its cloud save completes. Never replace
          // that newer local application history with a stale cloud snapshot.
          const latestLocal = read();
          const mergedApplications = new Map(
            latestLocal.applications.map((application) => [application.id, application]),
          );
          for (const application of cloud.progress.applications) {
            if (!mergedApplications.has(application.id)) {
              mergedApplications.set(application.id, application);
            }
          }
          const applications = [...mergedApplications.values()].sort(
            (a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt),
          );
          const saved = [...new Set([...cloud.progress.saved, ...latestLocal.saved])];
          const progress = {
            ...cloud.progress,
            saved,
            applications,
            // Plan cache may have been refreshed from server entitlement
            // while the cloud read was in flight; never revert it here.
            plan: latestLocal.plan,
            ...(latestLocal.freeScoreUsedAt
              ? { freeScoreUsedAt: latestLocal.freeScoreUsedAt }
              : {}),
          };
          const hasLocalOnlyData =
            applications.length !== cloud.progress.applications.length ||
            saved.length !== cloud.progress.saved.length;

          localStorage.setItem(KEY, JSON.stringify(progress));
          setState(progress);
          window.dispatchEvent(new Event("wp-progress"));
          if (cloud.needsRepair || hasLocalOnlyData) {
            // Repair missing rows and upload locally saved applications/jobs
            // that were absent from the cloud snapshot.
            await saveCloudProgress(progress);
          }
        } else {
          // First sign-in: migrate this browser's existing practice data once.
          await saveCloudProgress(localProgress);
        }
      } catch (error) {
        if (active) {
          window.dispatchEvent(new CustomEvent("wp-sync-error", {
            detail: error instanceof Error ? error.message : "Cloud sync failed.",
          }));
        }
      }
    };

    // Plan truth lives on the server (Stripe webhook -> subscriptions);
    // localStorage plan/freeScoreUsedAt are only a cache of it. When the
    // entitlement store is readable it overwrites the cache in both
    // directions; when it is not configured yet the cache is left alone
    // for UX, while server endpoints still enforce Pro.
    const syncEntitlement = async () => {
      const session = await getValidSession();
      if (!session) return;
      try {
        const { getMyEntitlement } = await import("@/lib/billing.functions");
        const entitlement = await getMyEntitlement({
          data: { accessToken: session.access_token },
        });
        if (!active || !entitlement.available) return;
        const current = read();
        const next: ProgressState = {
          ...current,
          plan: entitlement.plan,
          ...(entitlement.freeScoreUsedAt
            ? { freeScoreUsedAt: entitlement.freeScoreUsedAt }
            : {}),
        };
        if (!entitlement.freeScoreUsedAt) delete next.freeScoreUsedAt;
        localStorage.setItem(KEY, JSON.stringify(next));
        setState(next);
        window.dispatchEvent(new Event("wp-progress"));
      } catch {
        // Entitlement refresh is best-effort; server checks remain authoritative.
      }
    };

    const onLocalProgress = () => setState(read());
    const onAuthChange = () => { void syncFromCloud(); void syncEntitlement(); };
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
    const next = fn(read());
    localStorage.setItem(KEY, JSON.stringify(next));
    setState(next);
    window.dispatchEvent(new Event("wp-progress"));
    if (getStoredSession()) {
      void saveCloudProgress(next).catch((error: unknown) => {
        window.dispatchEvent(new CustomEvent("wp-sync-error", {
          detail: error instanceof Error ? error.message : "Cloud sync failed.",
        }));
      });
    }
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

/** Free tier gets one resume score; re-scores/voice/tracker are Pro. */
export function canScore(s: ProgressState): boolean {
  return s.plan === "pro" || !s.freeScoreUsedAt;
}

export function scoreHistoryFor(s: ProgressState, jobId: string) {
  return s.applications
    .filter((a) => a.jobId === jobId && a.evaluation)
    .map((a) => ({ submittedAt: a.submittedAt, score: a.evaluation!.score }))
    .sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt));
}
