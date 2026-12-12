import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { checkRateLimit, rateLimitError } from "./rate-limit";
import { serviceRest, verifiedUser } from "./entitlement.server";
import { isShareToken, sanitizeShareSnapshot, type ShareSnapshot } from "./share";

/**
 * Share-link server functions (Tier 2). Creation/revoke require a
 * verified Supabase session; the public read requires only the token.
 * Only the token's SHA-256 hash is stored, so a database leak does not
 * hand out working links. Snapshots are re-sanitized server-side.
 * Until the Tier 2 migration is applied these return an honest
 * "not available yet" instead of failing obscurely.
 */

const NOT_READY =
  "Share links are not available yet. They turn on once the Tier 2 database update is applied.";

const accessTokenInput = z.string().max(4096).optional();

type ShareRow = {
  id: string;
  label: string;
  snapshot: unknown;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
};

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export const createShareLink = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        accessToken: accessTokenInput,
        label: z.string().max(80).optional(),
        expiresInDays: z.union([z.literal(30), z.literal(90), z.null()]).optional(),
        snapshot: z.unknown(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = await verifiedUser(data.accessToken);
    if (!user) return { ok: false as const, message: "Sign in first to create a share link." };
    const limit = checkRateLimit(`share-create:${user.id}`, 10, 60 * 60 * 1000);
    if (!limit.allowed) throw rateLimitError(limit.retryAfterSeconds);

    const snapshot = sanitizeShareSnapshot(data.snapshot);
    if (!snapshot.name && snapshot.bestScore == null && !snapshot.resume) {
      return {
        ok: false as const,
        message: "Add your name, a scored application, or a resume before sharing.",
      };
    }
    const token = newToken();
    const expiresAt =
      data.expiresInDays == null
        ? null
        : new Date(Date.now() + data.expiresInDays * 24 * 60 * 60 * 1000).toISOString();
    const res = await serviceRest("share_links", {
      method: "POST",
      prefer: "return=representation",
      body: {
        user_id: user.id,
        token_hash: await hashToken(token),
        label: (data.label ?? "").trim().slice(0, 80),
        snapshot,
        expires_at: expiresAt,
      },
    });
    if (!res || !res.ok) return { ok: false as const, message: NOT_READY };
    const rows = (await res.json().catch(() => [])) as ShareRow[];
    const row = rows[0];
    if (!row) return { ok: false as const, message: NOT_READY };
    // The raw token is returned exactly once, here; it is never stored.
    return {
      ok: true as const,
      id: row.id,
      token,
      path: `/share/${token}`,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    };
  });

export const listShareLinks = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ accessToken: accessTokenInput }).parse(d))
  .handler(async ({ data }) => {
    const user = await verifiedUser(data.accessToken);
    if (!user)
      return { ok: false as const, links: [], message: "Sign in to see your share links." };
    const res = await serviceRest(
      `share_links?user_id=eq.${encodeURIComponent(user.id)}&select=id,label,created_at,expires_at,revoked_at&order=created_at.desc&limit=50`,
      { method: "GET" },
    );
    if (!res || !res.ok) return { ok: false as const, links: [], message: NOT_READY };
    const rows = (await res.json().catch(() => [])) as ShareRow[];
    return {
      ok: true as const,
      message: "",
      links: (Array.isArray(rows) ? rows : []).map((row) => ({
        id: row.id,
        label: row.label ?? "",
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
      })),
    };
  });

export const revokeShareLink = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ accessToken: accessTokenInput, id: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data }) => {
    const user = await verifiedUser(data.accessToken);
    if (!user) return { ok: false as const, message: "Sign in first." };
    const limit = checkRateLimit(`share-revoke:${user.id}`, 30, 60 * 60 * 1000);
    if (!limit.allowed) throw rateLimitError(limit.retryAfterSeconds);
    // Scoped to the owner: revoking someone else's link matches no row.
    const res = await serviceRest(
      `share_links?id=eq.${encodeURIComponent(data.id)}&user_id=eq.${encodeURIComponent(user.id)}&revoked_at=is.null`,
      {
        method: "PATCH",
        prefer: "return=representation",
        body: { revoked_at: new Date().toISOString() },
      },
    );
    if (!res || !res.ok) return { ok: false as const, message: NOT_READY };
    const rows = (await res.json().catch(() => [])) as unknown[];
    return Array.isArray(rows) && rows.length > 0
      ? { ok: true as const, message: "Link revoked. It no longer opens." }
      : { ok: false as const, message: "That link was already revoked or not found." };
  });

export type SharedProfileResult =
  | { ok: true; snapshot: ShareSnapshot; createdAt: string; expiresAt: string | null }
  | { ok: false; message: string };

export const getSharedProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ token: z.string().max(128) }).parse(d))
  .handler(async ({ data }): Promise<SharedProfileResult> => {
    // One generic message for unknown / revoked / expired: no oracle.
    const unavailable: SharedProfileResult = {
      ok: false,
      message: "This share link is not available. It may have been revoked or expired.",
    };
    if (!isShareToken(data.token)) return unavailable;
    let ip = "unknown";
    try {
      ip = getRequest()?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    } catch {
      // Rate-limit key falls back to a shared bucket.
    }
    const limit = checkRateLimit(`share-view:${ip}`, 120, 60 * 60 * 1000);
    if (!limit.allowed) throw rateLimitError(limit.retryAfterSeconds);

    const res = await serviceRest(
      `share_links?token_hash=eq.${await hashToken(data.token)}&select=id,label,snapshot,created_at,expires_at,revoked_at&limit=1`,
      { method: "GET" },
    );
    if (!res || !res.ok) return unavailable;
    const rows = (await res.json().catch(() => [])) as ShareRow[];
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (!row || row.revoked_at) return unavailable;
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) return unavailable;
    return {
      ok: true,
      snapshot: sanitizeShareSnapshot(row.snapshot),
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    };
  });
