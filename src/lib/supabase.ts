import type { ProgressState } from "@/lib/progress";
import { sanitizeEngagement } from "@/lib/gamification";
import {
  splitTrackerRows,
  trackerRowsToPush,
  type TrackerEntryRow,
} from "@/lib/tracker";

const URL = (import.meta.env['VITE_SUPABASE_URL'] as string | undefined)?.replace(/\/$/, "");
const KEY = (import.meta.env['VITE_SUPABASE_PUBLISHABLE_KEY'] ?? import.meta.env['VITE_SUPABASE_ANON_KEY']) as string | undefined;
const SESSION_KEY = "workforce-prep-auth-v1";

export type AuthUser = { id: string; email?: string };
export type AuthSession = {
  access_token: string;
  refresh_token: string;
  expires_at?: number | undefined;
  user: AuthUser;
};

type AuthResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user?: AuthUser;
  message?: string;
  msg?: string;
  error_description?: string;
  error?: string;
};

type CloudProfileRow = {
  display_name: string;
  resume_text: string;
  contact_email: string;
  phone: string;
  city: string;
  state: string;
  zip_code: string;
  avatar_data_url: string;
  // Tier 2 profile links; absent until the Tier 2 migration is applied.
  linkedin_url?: string | null;
  indeed_url?: string | null;
  handshake_url?: string | null;
  portfolio_url?: string | null;
  share_profile_links?: boolean | null;
};
type CloudPracticeRow = {
  saved_jobs: string[];
  applications: ProgressState["applications"];
  tracker?: ProgressState["tracker"] | null;
  tombstones?: { applications?: string[]; tracker?: string[]; saved?: string[] } | null;
  updated_at?: string | null;
  engagement?: unknown;
};

export const isSupabaseConfigured = Boolean(URL && KEY && URL.startsWith("https://"));

/** Publishable-key config for feature modules (badge API). Null when unset. */
export function getSupabaseConfig(): { url: string; key: string } | null {
  return URL && KEY && URL.startsWith("https://") ? { url: URL, key: KEY } : null;
}

function config() {
  if (!URL || !KEY || !URL.startsWith("https://")) {
    throw new Error("Supabase is not configured. Add VITE_SUPABASE_URL and either VITE_SUPABASE_PUBLISHABLE_KEY or VITE_SUPABASE_ANON_KEY to the app's hosting environment, then rebuild it.");
  }
  return { url: URL, key: KEY };
}

function emitAuthChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("wp-auth"));
}

export function getStoredSession(): AuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as AuthSession;
    if (!session.access_token || !session.refresh_token || !session.user?.id) return null;
    return session;
  } catch {
    return null;
  }
}

function storeSession(session: AuthSession | null) {
  if (typeof window === "undefined") return;
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
  emitAuthChange();
}

async function authRequest(path: string, body?: unknown): Promise<AuthResponse> {
  const { url, key } = config();
  const response = await fetch(`${url}/auth/v1/${path}`, {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = (await response.json().catch(() => ({}))) as AuthResponse;
  if (!response.ok) {
    throw new Error(data.message || data.msg || data.error_description || data.error || "Authentication failed. Please try again.");
  }
  return data;
}

function toSession(data: AuthResponse): AuthSession {
  if (!data.access_token || !data.refresh_token || !data.user?.id) {
    throw new Error("Your account was created, but no session was returned. Check your email for a confirmation link, then sign in.");
  }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : undefined,
    user: data.user,
  };
}

export async function signIn(email: string, password: string) {
  const data = await authRequest("token?grant_type=password", { email, password });
  const session = toSession(data);
  storeSession(session);
  return session;
}

export async function signUp(email: string, password: string) {
  const data = await authRequest("signup", { email, password });
  if (data.access_token && data.refresh_token && data.user?.id) {
    const session = toSession(data);
    storeSession(session);
    return { session, confirmationRequired: false };
  }
  return { session: null, confirmationRequired: true };
}


export async function requestPasswordReset(email: string, redirectTo?: string) {
  const target = redirectTo ?? (typeof window !== "undefined" ? `${window.location.origin}/account?mode=reset` : "");
  await authRequest("recover", { email, ...(target ? { redirect_to: target } : {}) });
}

/** Only same-origin relative paths may be used as a post-auth destination. */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value) return "/dashboard";
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded.startsWith("/") || decoded.startsWith("//") || decoded.includes("\\")) return "/dashboard";
    return decoded;
  } catch {
    return "/dashboard";
  }
}

export type OAuthProvider = "google" | "azure" | "linkedin_oidc";

export function startOAuth(provider: OAuthProvider, redirectTo?: string): void {
  const { url, key } = config();
  const target = redirectTo ?? (typeof window !== "undefined" ? `${window.location.origin}/account` : "");
  const authorize = new globalThis.URL(`${url}/auth/v1/authorize`);
  authorize.searchParams.set("provider", provider);
  // Supabase requires Microsoft/Azure sign-in to request an email claim.
  if (provider === "azure") authorize.searchParams.set("scopes", "email");
  authorize.searchParams.set("redirect_to", target);
  authorize.searchParams.set("apikey", key);
  window.location.assign(authorize.toString());
}

export async function completeOAuthCallback(): Promise<AuthSession | null> {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const oauthError = params.get("error_description") || params.get("error");
  if (oauthError) {
    window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.search}`);
    throw new Error(
      /provider is not enabled|unsupported provider/i.test(oauthError)
        ? "That sign-in option is not enabled yet. Use email, Google, Outlook, or LinkedIn once it is configured."
        : oauthError.replace(/\+/g, " "),
    );
  }
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  if (!accessToken || !refreshToken) return null;

  const { url, key } = config();
  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: key, Authorization: `Bearer ${accessToken}` },
  });
  const user = (await response.json().catch(() => ({}))) as AuthUser & { message?: string };
  if (!response.ok || !user.id) throw new Error(user.message || "Your provider sign-in could not be completed.");
  const expiresIn = Number(params.get("expires_in") ?? 3600);
  const session: AuthSession = {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: Math.floor(Date.now() / 1000) + (Number.isFinite(expiresIn) ? expiresIn : 3600),
    user: { id: user.id, ...(user.email ? { email: user.email } : {}) },
  };
  storeSession(session);
  window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.search}`);
  return session;
}

export async function signOut() {
  const session = getStoredSession();
  try {
    if (session && URL && KEY) {
      await fetch(`${URL}/auth/v1/logout`, {
        method: "POST",
        headers: { apikey: KEY, Authorization: `Bearer ${session.access_token}` },
      });
    }
  } finally {
    storeSession(null);
  }
}

export async function getValidSession(): Promise<AuthSession | null> {
  const session = getStoredSession();
  if (!session) return null;
  if (!session.expires_at || session.expires_at > Math.floor(Date.now() / 1000) + 60) return session;

  try {
    const data = await authRequest("token?grant_type=refresh_token", { refresh_token: session.refresh_token });
    const refreshed = toSession(data);
    storeSession(refreshed);
    return refreshed;
  } catch {
    storeSession(null);
    return null;
  }
}

export function reconcileCloudProgress(
  local: ProgressState,
  profiles: CloudProfileRow[],
  rows: CloudPracticeRow[],
  // Tier 3 tracker rows; null/undefined = table not applied yet, fall
  // back to the Tier 1 practice_data.tracker JSONB copy.
  trackerRows?: Partial<TrackerEntryRow>[] | null,
): { progress: ProgressState; needsRepair: boolean } | null {
  if (!profiles.length && !rows.length && !trackerRows?.length) return null;

  const profile = profiles[0];
  const practice = rows[0];
  const cloudTracker = trackerRows ? splitTrackerRows(trackerRows) : null;
  const cloudTombstones = new Set([
    ...(practice?.tombstones?.tracker ?? []),
    ...(cloudTracker?.tombstoneIds ?? []),
  ]);
  // Local entries/tombstones the cloud table has not seen yet (first
  // sync after the Tier 3 migration, or offline edits) need a push.
  const trackerNeedsPush = cloudTracker
    ? local.tracker.some((entry) => {
        if (cloudTombstones.has(entry.id)) return false;
        const cloudEntry = cloudTracker.entries.find((t) => t.id === entry.id);
        return !cloudEntry || Date.parse(entry.updatedAt) > Date.parse(cloudEntry.updatedAt);
      }) ||
      (local.deletedTrackerIds ?? []).some((id) => !cloudTracker.tombstoneIds.includes(id))
    : false;
  return {
    progress: {
      name: profile ? profile.display_name : local.name,
      resume: profile ? profile.resume_text : local.resume,
      contactEmail: profile ? profile.contact_email : local.contactEmail,
      phone: profile ? profile.phone : local.phone,
      city: profile ? profile.city : local.city,
      state: profile ? profile.state : local.state,
      zipCode: profile ? profile.zip_code : local.zipCode,
      avatarDataUrl: profile ? profile.avatar_data_url : local.avatarDataUrl,
      // Pre-Tier-2-migration rows have no link columns: keep local values
      // instead of wiping them on sync.
      linkedinUrl: profile?.linkedin_url ?? local.linkedinUrl,
      indeedUrl: profile?.indeed_url ?? local.indeedUrl,
      handshakeUrl: profile?.handshake_url ?? local.handshakeUrl,
      portfolioUrl: profile?.portfolio_url ?? local.portfolioUrl,
      shareProfileLinks: profile?.share_profile_links ?? local.shareProfileLinks,
      saved: practice ? practice.saved_jobs : local.saved,
      applications: practice ? practice.applications : local.applications,
      tracker: cloudTracker ? cloudTracker.entries : (practice?.tracker ?? local.tracker ?? []),
      plan: local.plan ?? "free",
      ...(practice?.updated_at ? { updatedAt: practice.updated_at } : local.updatedAt ? { updatedAt: local.updatedAt } : {}),
      deletedApplicationIds: practice?.tombstones?.applications ?? local.deletedApplicationIds ?? [],
      deletedTrackerIds: cloudTracker ? [...cloudTombstones] : (practice?.tombstones?.tracker ?? local.deletedTrackerIds ?? []),
      deletedSavedIds: practice?.tombstones?.saved ?? local.deletedSavedIds ?? [],
      // Tier 2 engagement (XP/streak/quests/shortlist); absent pre-migration.
      ...(practice?.engagement !== undefined && practice?.engagement !== null
        ? { engagement: sanitizeEngagement(practice.engagement) }
        : local.engagement
          ? { engagement: local.engagement }
          : {}),
      ...(local.freeScoreUsedAt ? { freeScoreUsedAt: local.freeScoreUsedAt } : {}),
    },
    needsRepair: !profile || !practice || trackerNeedsPush,
  };
}

export class SupabaseRestError extends Error {
  code?: string;
  status: number;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

/** Table/column not in the schema cache yet: migration not applied. */
export function isMissingSchemaError(error: unknown): boolean {
  if (!(error instanceof SupabaseRestError)) return false;
  return (
    error.status === 404 ||
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "PGRST204" ||
    /could not find the (table|column)|does not exist/i.test(error.message)
  );
}

async function restRequest<T>(
  table: "profiles" | "practice_data" | "tracker_entries",
  session: AuthSession,
  method: "GET" | "POST",
  body?: Record<string, unknown> | Record<string, unknown>[],
  opts?: { conflict?: string },
): Promise<T> {
  const { url, key } = config();
  const query = method === "GET"
    ? `?user_id=eq.${encodeURIComponent(session.user.id)}&select=*`
    : `?on_conflict=${opts?.conflict ?? "user_id"}`;
  const response = await fetch(`${url}/rest/v1/${table}${query}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
      Prefer: method === "POST" ? "resolution=merge-duplicates,return=minimal" : "return=representation",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { message?: string; details?: string; code?: string };
    throw new SupabaseRestError(
      data.message || data.details || `Supabase could not access ${table}.`,
      response.status,
      data.code,
    );
  }
  if (response.status === 204) return [] as T;
  return (await response.json().catch(() => [])) as T;
}

function surfaceSyncError(message: string) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("wp-sync-error", { detail: message }));
  }
}

/**
 * Tier 3 tracker rows, or null when the migration has not been applied
 * yet (sync then rides the Tier 1 practice_data JSONB copy, silently).
 * Real failures surface as a sync error and also fall back, so a tracker
 * outage never blocks the rest of cloud progress from loading.
 */
async function loadTrackerRows(session: AuthSession): Promise<Partial<TrackerEntryRow>[] | null> {
  try {
    return await restRequest<Partial<TrackerEntryRow>[]>("tracker_entries", session, "GET");
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      surfaceSyncError("Tracker cloud sync hit a problem loading. Showing the tracker saved on this device.");
    }
    return null;
  }
}

async function saveTrackerRows(session: AuthSession, progress: ProgressState): Promise<void> {
  let cloudRows: Partial<TrackerEntryRow>[];
  try {
    cloudRows = await restRequest<Partial<TrackerEntryRow>[]>("tracker_entries", session, "GET");
  } catch (error) {
    if (isMissingSchemaError(error)) return; // pre-migration: JSONB copy carries it
    throw new Error("Tracker cloud sync failed. Your tracker is saved on this device and will retry on the next change.");
  }
  const rows = trackerRowsToPush(
    session.user.id,
    progress.tracker,
    progress.deletedTrackerIds ?? [],
    cloudRows,
    progress.updatedAt,
    new Date(),
  );
  for (let i = 0; i < rows.length; i += 200) {
    try {
      await restRequest("tracker_entries", session, "POST", rows.slice(i, i + 200) as unknown as Record<string, unknown>[], {
        conflict: "user_id,entry_id",
      });
    } catch (error) {
      if (isMissingSchemaError(error)) return;
      throw new Error("Tracker cloud sync failed. Your tracker is saved on this device and will retry on the next change.");
    }
  }
}

export async function loadCloudProgress(
  localFallback: ProgressState,
): Promise<{ progress: ProgressState; needsRepair: boolean } | null> {
  const session = await getValidSession();
  if (!session) return null;
  const [profiles, rows, trackerRows] = await Promise.all([
    restRequest<CloudProfileRow[]>("profiles", session, "GET"),
    restRequest<CloudPracticeRow[]>("practice_data", session, "GET"),
    loadTrackerRows(session),
  ]);
  return reconcileCloudProgress(localFallback, profiles, rows, trackerRows);
}

export async function saveCloudProgress(progress: ProgressState): Promise<void> {
  const session = await getValidSession();
  if (!session) return;
  // Never truncate silently: warn so the user knows cloud copy is capped.
  const truncated: string[] = [];
  if (progress.resume.length > 15000) truncated.push("resume (15,000 characters in cloud copy)");
  if (progress.avatarDataUrl.length > 400000) truncated.push("profile photo");
  if (truncated.length && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("wp-sync-error", {
      detail: `Cloud copy capped: ${truncated.join(", ")}. The full version stays in this browser.`,
    }));
  }
  await Promise.all([
    saveTrackerRows(session, progress),
    (async () => {
      const base = {
        user_id: session.user.id,
        display_name: progress.name.slice(0, 160),
        resume_text: progress.resume.slice(0, 15000),
        contact_email: progress.contactEmail.slice(0, 254),
        phone: progress.phone.slice(0, 40),
        city: progress.city.slice(0, 100),
        state: progress.state.slice(0, 50),
        zip_code: progress.zipCode.slice(0, 10),
        avatar_data_url: progress.avatarDataUrl.slice(0, 400000),
      };
      try {
        await restRequest("profiles", session, "POST", {
          ...base,
          linkedin_url: progress.linkedinUrl.slice(0, 500),
          indeed_url: progress.indeedUrl.slice(0, 500),
          handshake_url: progress.handshakeUrl.slice(0, 500),
          portfolio_url: progress.portfolioUrl.slice(0, 500),
          share_profile_links: progress.shareProfileLinks,
        });
      } catch {
        // Tier 2 migration not applied yet: save the legacy shape rather
        // than failing the whole sync (links stay in this browser).
        await restRequest("profiles", session, "POST", base);
      }
    })(),
    (async () => {
      const base = {
        user_id: session.user.id,
        saved_jobs: progress.saved,
        applications: progress.applications,
      };
      const tier1 = {
        ...base,
        tracker: progress.tracker,
        tombstones: {
          applications: progress.deletedApplicationIds ?? [],
          tracker: progress.deletedTrackerIds ?? [],
          saved: progress.deletedSavedIds ?? [],
        },
        updated_at: progress.updatedAt ?? new Date().toISOString(),
      };
      try {
        await restRequest("practice_data", session, "POST", {
          ...tier1,
          engagement: progress.engagement ?? {},
        });
      } catch {
        try {
          // Tier 2 migration not applied yet: keep Tier 1 sync working.
          await restRequest("practice_data", session, "POST", tier1);
        } catch {
          // Tier 1 migration not applied yet either: legacy shape rather
          // than failing the whole sync.
          await restRequest("practice_data", session, "POST", base);
        }
      }
    })(),
  ]);
}
