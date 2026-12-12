import {
  BADGE_INDUSTRY_THRESHOLD,
  badgeExpiry,
  generateBadgeSlug,
  type BadgeRecord,
  type BadgeScores,
  type IndustryScore,
} from "@/lib/badge";
import { generateRecipientSalt, hashRecipientEmail } from "@/lib/badge-vc";
import { getSupabaseConfig, getValidSession } from "@/lib/supabase";

/**
 * Badge persistence over Supabase REST (same fetch pattern as supabase.ts).
 * Owner rows are RLS-scoped to the signed-in user; the public verification
 * page reads through the get_public_badge RPC, which returns safe columns
 * for a published badge addressed by its unguessable slug only — anon has
 * no table access, so published badges cannot be enumerated.
 * See supabase/migrations/20261212020000_tier2_badge.sql.
 */
type BadgeRow = {
  id: string;
  slug: string;
  display_name: string;
  general_score: number;
  industry_scores: IndustryScore[];
  threshold: number;
  is_published: boolean;
  issued_at: string;
  expires_at: string;
  revoked_at: string | null;
  status_list_index: number | null;
  vc: Record<string, unknown> | null;
  vc_jwt: string | null;
};

const BADGE_COLUMNS =
  "id,slug,display_name,general_score,industry_scores,threshold,is_published," +
  "issued_at,expires_at,revoked_at,status_list_index,vc,vc_jwt";

function toRecord(row: BadgeRow): BadgeRecord {
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.display_name,
    generalScore: row.general_score,
    industryScores: Array.isArray(row.industry_scores) ? row.industry_scores : [],
    threshold: row.threshold,
    isPublished: row.is_published,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    statusListIndex: row.status_list_index,
    vc: row.vc,
    vcJwt: row.vc_jwt,
  };
}

function requireConfig() {
  const config = getSupabaseConfig();
  if (!config) {
    throw new Error(
      "Badges need Supabase configured (VITE_SUPABASE_URL + publishable key) and the Tier 2 badge migration applied.",
    );
  }
  return config;
}

async function badgeRequest<T>(
  path: string,
  init: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const { url, key } = requireConfig();
  const session = init.auth ? await getValidSession() : null;
  if (init.auth && !session) throw new Error("Sign in to manage your badge.");
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method: init.method ?? "GET",
    signal: AbortSignal.timeout(15000),
    headers: {
      apikey: key,
      Authorization: `Bearer ${session?.access_token ?? key}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      message?: string;
      details?: string;
    };
    throw new Error(
      data.message ||
        data.details ||
        "The badge service could not complete that request. Has the Tier 2 badge migration been applied?",
    );
  }
  if (response.status === 204) return [] as T;
  return (await response.json().catch(() => [])) as T;
}

/** The signed-in user's badges, newest first. */
export async function listMyBadges(): Promise<BadgeRecord[]> {
  const session = await getValidSession();
  if (!session) return [];
  const rows = await badgeRequest<BadgeRow[]>(
    `badges?user_id=eq.${encodeURIComponent(session.user.id)}&select=${BADGE_COLUMNS}&order=issued_at.desc`,
    { auth: true },
  );
  return rows.map(toRecord);
}

export async function publishBadge(options: {
  scores: BadgeScores;
  displayName: string;
  email?: string;
}): Promise<BadgeRecord> {
  const session = await getValidSession();
  if (!session) throw new Error("Sign in to publish your badge.");
  if (!options.scores.eligible) {
    throw new Error(
      `No industry score has reached the ${BADGE_INDUSTRY_THRESHOLD}/100 badge threshold yet.`,
    );
  }
  const issuedAt = new Date();
  const salt = generateRecipientSalt();
  const email = options.email ?? session.user.email;
  const recipientEmailHash = email ? await hashRecipientEmail(email, salt) : null;
  const rows = await badgeRequest<BadgeRow[]>(`badges?select=${BADGE_COLUMNS}`, {
    method: "POST",
    auth: true,
    body: {
      user_id: session.user.id,
      slug: generateBadgeSlug(),
      display_name: options.displayName.trim().slice(0, 160),
      general_score: options.scores.generalScore,
      industry_scores: options.scores.industryScores,
      threshold: BADGE_INDUSTRY_THRESHOLD,
      is_published: true,
      issued_at: issuedAt.toISOString(),
      expires_at: badgeExpiry(issuedAt).toISOString(),
      recipient_email_hash: recipientEmailHash,
      recipient_salt: recipientEmailHash ? salt : null,
    },
  });
  const row = rows[0];
  if (!row) throw new Error("Publishing did not return a badge.");
  return toRecord(row);
}

async function patchBadge(id: string, patch: Record<string, unknown>): Promise<BadgeRecord> {
  const rows = await badgeRequest<BadgeRow[]>(
    `badges?id=eq.${encodeURIComponent(id)}&select=${BADGE_COLUMNS}`,
    { method: "PATCH", auth: true, body: patch },
  );
  const row = rows[0];
  if (!row) throw new Error("That badge could not be updated.");
  return toRecord(row);
}

export function setBadgePublished(id: string, isPublished: boolean): Promise<BadgeRecord> {
  return patchBadge(id, { is_published: isPublished });
}

/** Revocation is permanent (enforced again by a DB trigger). */
export function revokeBadge(id: string): Promise<BadgeRecord> {
  return patchBadge(id, { revoked_at: new Date().toISOString() });
}

/**
 * Public verification lookup. No auth: the RPC only answers for a published
 * badge whose exact slug is presented. Returns null when not found,
 * unpublished, or badges are not configured yet.
 */
export async function fetchPublicBadge(slug: string): Promise<BadgeRecord | null> {
  if (!getSupabaseConfig()) return null;
  const rows = await badgeRequest<BadgeRow[]>("rpc/get_public_badge", {
    method: "POST",
    body: { p_slug: slug },
  });
  const row = rows[0];
  return row ? toRecord(row) : null;
}
