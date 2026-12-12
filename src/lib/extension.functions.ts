import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { checkRateLimit, rateLimitError } from "./rate-limit";
import { serviceRest, verifiedUser } from "./entitlement.server";
import { hashSecret } from "./extension-api.server";
import { PAIRING_CODE_TTL_MS, pairingCodeFromBytes } from "./extension";

/**
 * App-side pairing for the Badgester browser extension (Tier 3C).
 * A signed-in user generates a short-lived, single-use code here and
 * types it into the extension popup; the extension exchanges it for a
 * bearer token at POST /api/extension/pair. Only hashes are stored.
 */

const NOT_READY =
  "The browser extension is not available yet. It turns on once the Tier 3 database update is applied.";

const accessTokenInput = z.string().max(4096).optional();

export const createExtensionPairingCode = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ accessToken: accessTokenInput }).parse(d))
  .handler(async ({ data }) => {
    const user = await verifiedUser(data.accessToken);
    if (!user) return { ok: false as const, message: "Sign in first to pair the extension." };
    const limit = checkRateLimit(`extension-code:${user.id}`, 10, 60 * 60 * 1000);
    if (!limit.allowed) throw rateLimitError(limit.retryAfterSeconds);

    const code = pairingCodeFromBytes(crypto.getRandomValues(new Uint8Array(8)));
    const expiresAt = new Date(Date.now() + PAIRING_CODE_TTL_MS).toISOString();
    // Invalidate any still-unused codes so only the newest one works.
    await serviceRest(
      `extension_pairing_codes?user_id=eq.${encodeURIComponent(user.id)}&used_at=is.null`,
      { method: "PATCH", prefer: "return=minimal", body: { used_at: new Date().toISOString() } },
    );
    const res = await serviceRest("extension_pairing_codes", {
      method: "POST",
      prefer: "return=minimal",
      body: { user_id: user.id, code_hash: await hashSecret(code), expires_at: expiresAt },
    });
    if (!res || !res.ok) return { ok: false as const, message: NOT_READY };
    // Raw code shown exactly once, to its owner, in their signed-in session.
    return { ok: true as const, code, expiresAt };
  });

export const revokeExtensionTokens = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ accessToken: accessTokenInput }).parse(d))
  .handler(async ({ data }) => {
    const user = await verifiedUser(data.accessToken);
    if (!user) return { ok: false as const, message: "Sign in first." };
    const limit = checkRateLimit(`extension-revoke:${user.id}`, 10, 60 * 60 * 1000);
    if (!limit.allowed) throw rateLimitError(limit.retryAfterSeconds);
    const res = await serviceRest(
      `extension_tokens?user_id=eq.${encodeURIComponent(user.id)}&revoked_at=is.null`,
      {
        method: "PATCH",
        prefer: "return=representation",
        body: { revoked_at: new Date().toISOString() },
      },
    );
    if (!res || !res.ok) return { ok: false as const, message: NOT_READY };
    const rows = (await res.json().catch(() => [])) as unknown[];
    const count = Array.isArray(rows) ? rows.length : 0;
    return {
      ok: true as const,
      message:
        count > 0
          ? `Disconnected ${count} paired extension${count === 1 ? "" : "s"}. Pair again any time with a fresh code.`
          : "No paired extensions to disconnect.",
    };
  });
