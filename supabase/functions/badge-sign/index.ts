// Badge signing (Tier 2): turns a published badge row into a signed
// Open Badges 3.0 Verifiable Credential (compact JWS, EdDSA/Ed25519).
//
// DISABLED-SAFE BY DESIGN: until BADGE_ISSUER_DID (a real did:web the
// project controls) and a signing key secret are configured, every signing
// request returns 503 and nothing is written. No domain is assumed or
// purchased by this code. The badge itself (publish, verify page, LinkedIn,
// PNG/PDF) works without this function.
//
// Secrets (Supabase function secrets, never git):
//   BADGE_ISSUER_DID            e.g. did:web:badgester.example (real domain)
//   BADGE_SIGNING_KEY_PKCS8_B64 base64 PKCS#8 DER Ed25519 private key, OR
//   BADGE_SIGNING_KEY_JWK       private JWK JSON {kty:"OKP",crv:"Ed25519",d,x}
// Optional:
//   BADGE_STATUS_LIST_URL       public URL serving the status-list credential
//   APP_BASE_URL                public app origin for verification URLs
//   ALLOWED_ORIGINS             comma-separated CORS allowlist override
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are injected by Supabase.
//
// Trust note: scores originate from the holder's practice data. Signing
// attests that this badge record was issued by Badgester as stored; it is
// not a proctored assessment. The credential and verify page say so.
//
// The VC builder below mirrors src/lib/badge-vc.ts (edge functions deploy
// standalone). Keep the two in sync.

const DEFAULT_ALLOWED_ORIGINS = [
  "https://career-compass-ai-5798.lovable.app",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://127.0.0.1:5173",
];

const BADGE_NAME = "Badgester Workforce Readiness Badge";
const BADGE_ISSUER_NAME = "Badgester — Workforce Prep";
const BADGE_DISCLAIMER =
  "This badge reflects scores from Badgester practice applications and mock interviews. " +
  "It is not a license, certification, or accredited credential, and it is not affiliated " +
  "with LinkedIn, any employer, school, or government agency.";

type IndustryScore = { industry: string; score: number; attempts: number };
type BadgeRow = {
  id: string;
  user_id: string;
  slug: string;
  display_name: string;
  general_score: number;
  industry_scores: IndustryScore[];
  threshold: number;
  is_published: boolean;
  issued_at: string;
  expires_at: string;
  revoked_at: string | null;
  status_list_index: number;
  recipient_email_hash: string | null;
  recipient_salt: string | null;
};

function allowedOrigins(): string[] {
  const configured = Deno.env.get("ALLOWED_ORIGINS");
  if (!configured) return DEFAULT_ALLOWED_ORIGINS;
  return configured.split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean);
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin")?.replace(/\/$/, "");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Content-Type": "application/json",
    Vary: "Origin",
  };
  if (origin && allowedOrigins().includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64Decode(text: string): Uint8Array {
  const binary = atob(text.replace(/\s/g, ""));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function signingConfig(): { did: string } | { error: string } {
  const did = Deno.env.get("BADGE_ISSUER_DID")?.trim();
  if (!did || !did.startsWith("did:web:") || did.includes("example.invalid")) {
    return {
      error:
        "Badge signing is not enabled: BADGE_ISSUER_DID is unset or still a placeholder. " +
        "It needs a real did:web on a domain the project controls (see docs/tier2-badge-setup.md).",
    };
  }
  if (!Deno.env.get("BADGE_SIGNING_KEY_PKCS8_B64") && !Deno.env.get("BADGE_SIGNING_KEY_JWK")) {
    return { error: "Badge signing is not enabled: no signing key secret is configured." };
  }
  return { did };
}

async function importSigningKey(): Promise<CryptoKey> {
  const jwk = Deno.env.get("BADGE_SIGNING_KEY_JWK");
  if (jwk) {
    return crypto.subtle.importKey("jwk", JSON.parse(jwk), { name: "Ed25519" }, false, [
      "sign",
    ]);
  }
  const pkcs8 = Deno.env.get("BADGE_SIGNING_KEY_PKCS8_B64") ?? "";
  return crypto.subtle.importKey("pkcs8", base64Decode(pkcs8), { name: "Ed25519" }, false, [
    "sign",
  ]);
}

async function signJwt(
  did: string,
  claims: Record<string, unknown>,
): Promise<string> {
  const header = { alg: "EdDSA", typ: "vc+jwt", kid: `${did}#key-1` };
  const encoder = new TextEncoder();
  const signingInput =
    `${base64UrlEncode(encoder.encode(JSON.stringify(header)))}.` +
    base64UrlEncode(encoder.encode(JSON.stringify(claims)));
  const key = await importSigningKey();
  const signature = await crypto.subtle.sign(
    { name: "Ed25519" },
    key,
    encoder.encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

function buildCredential(badge: BadgeRow, did: string, verifyUrl: string) {
  const industryText = badge.industry_scores
    .map((entry) => `${entry.industry} ${entry.score}/100`)
    .join(", ");
  const resultId = (name: string) =>
    `${verifyUrl}#result-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const credential: Record<string, unknown> = {
    "@context": [
      "https://www.w3.org/ns/credentials/v2",
      "https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json",
    ],
    id: verifyUrl,
    type: ["VerifiableCredential", "OpenBadgeCredential"],
    name: BADGE_NAME,
    issuer: { id: did, type: ["Profile"], name: BADGE_ISSUER_NAME },
    validFrom: badge.issued_at,
    validUntil: badge.expires_at,
    credentialSubject: {
      type: ["AchievementSubject"],
      ...(badge.display_name ? { name: badge.display_name } : {}),
      ...(badge.recipient_email_hash
        ? {
            identifier: [
              {
                type: "IdentityObject",
                hashed: true,
                identityType: "emailAddress",
                identityHash: badge.recipient_email_hash,
                ...(badge.recipient_salt ? { salt: badge.recipient_salt } : {}),
              },
            ],
          }
        : {}),
      achievement: {
        id: `${verifyUrl}#achievement`,
        type: ["Achievement"],
        name: BADGE_NAME,
        description:
          `General workforce-readiness score ${badge.general_score}/100. ` +
          `Industry scores at or above the ${badge.threshold}/100 threshold: ${industryText}. ` +
          BADGE_DISCLAIMER,
        criteria: {
          narrative:
            `Earned by scoring at least ${badge.threshold}/100 in one or more industries ` +
            `across Badgester practice applications and mock interviews. The general score ` +
            `and every industry score at or above the threshold are listed on the badge. ` +
            `Valid for 12 months from issue unless revoked.`,
        },
        resultDescription: [
          {
            id: resultId("general"),
            type: ["ResultDescription"],
            name: "General score",
            resultType: "Percent",
          },
          ...badge.industry_scores.map((entry) => ({
            id: resultId(entry.industry),
            type: ["ResultDescription"],
            name: `${entry.industry} score`,
            resultType: "Percent",
          })),
        ],
      },
      result: [
        { type: ["Result"], resultDescription: resultId("general"), value: String(badge.general_score) },
        ...badge.industry_scores.map((entry) => ({
          type: ["Result"],
          resultDescription: resultId(entry.industry),
          value: String(entry.score),
        })),
      ],
    },
  };
  const statusListUrl = Deno.env.get("BADGE_STATUS_LIST_URL")?.trim();
  if (statusListUrl) {
    credential["credentialStatus"] = {
      id: `${statusListUrl}#${badge.status_list_index}`,
      type: "BitstringStatusListEntry",
      statusPurpose: "revocation",
      statusListIndex: String(badge.status_list_index),
      statusListCredential: statusListUrl,
    };
  }
  return credential;
}

/** Rebuild + store the revocation bitstring from revoked badge rows. */
async function refreshStatusList(
  supabaseUrl: string,
  serviceKey: string,
): Promise<string> {
  const response = await fetch(
    `${supabaseUrl}/rest/v1/badges?revoked_at=not.is.null&select=status_list_index`,
    { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
  );
  const revoked = (await response.json().catch(() => [])) as { status_list_index: number }[];
  const maxIndex = revoked.reduce((max, row) => Math.max(max, row.status_list_index), 0);
  const bits = new Uint8Array(Math.max(16_384, Math.ceil((maxIndex + 1) / 8)));
  for (const row of revoked) {
    const byteIndex = Math.floor(row.status_list_index / 8);
    bits[byteIndex] = (bits[byteIndex] ?? 0) | (0x80 >> (row.status_list_index % 8));
  }
  const stream = new CompressionStream("gzip");
  const writer = stream.writable.getWriter();
  void writer.write(bits as BufferSource);
  void writer.close();
  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  const gzipped = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    gzipped.set(chunk, offset);
    offset += chunk.length;
  }
  const encodedList = `u${base64UrlEncode(gzipped)}`;
  await fetch(`${supabaseUrl}/rest/v1/badge_status_lists?on_conflict=id`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({ id: 1, encoded_list: encodedList }),
  });
  return encodedList;
}

Deno.serve(async (req: Request) => {
  const headers = corsHeaders(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers });

  if (req.method === "OPTIONS") return new Response("ok", { headers });
  const origin = req.headers.get("Origin")?.replace(/\/$/, "");
  if (origin && !allowedOrigins().includes(origin)) {
    return json({ error: "Origin not allowed." }, 403);
  }

  const config = signingConfig();
  if ("error" in config) return json({ error: config.error, enabled: false }, 503);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Supabase service configuration is missing." }, 500);
  }

  // GET: serve the Bitstring Status List credential (revocation truth for
  // verifiers). Public by design — it contains only revocation bits.
  if (req.method === "GET") {
    const encodedList = await refreshStatusList(supabaseUrl, serviceKey);
    const statusListUrl =
      Deno.env.get("BADGE_STATUS_LIST_URL")?.trim() ?? `${supabaseUrl}/functions/v1/badge-sign`;
    const credential = {
      "@context": ["https://www.w3.org/ns/credentials/v2"],
      id: statusListUrl,
      type: ["VerifiableCredential", "BitstringStatusListCredential"],
      issuer: config.did,
      validFrom: new Date().toISOString(),
      credentialSubject: {
        id: `${statusListUrl}#list`,
        type: "BitstringStatusList",
        statusPurpose: "revocation",
        encodedList,
      },
    };
    const jwt = await signJwt(config.did, {
      iss: config.did,
      nbf: Math.floor(Date.now() / 1000),
      vc: credential,
    });
    return json({ credential, jwt });
  }

  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ error: "Sign in to sign your badge." }, 401);
  }
  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: serviceKey, Authorization: authHeader },
  });
  const user = (await userResponse.json().catch(() => ({}))) as { id?: string };
  if (!userResponse.ok || !user.id) return json({ error: "Invalid session." }, 401);

  const body = (await req.json().catch(() => ({}))) as { badgeId?: string };
  if (!body.badgeId) return json({ error: "badgeId is required." }, 400);

  const badgeResponse = await fetch(
    `${supabaseUrl}/rest/v1/badges?id=eq.${encodeURIComponent(body.badgeId)}&select=*`,
    { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
  );
  const rows = (await badgeResponse.json().catch(() => [])) as BadgeRow[];
  const badge = rows[0];
  if (!badge || badge.user_id !== user.id) return json({ error: "Badge not found." }, 404);
  if (!badge.is_published) return json({ error: "Publish the badge before signing it." }, 409);
  if (badge.revoked_at) return json({ error: "A revoked badge cannot be signed." }, 409);
  if (Date.parse(badge.expires_at) <= Date.now()) {
    return json({ error: "An expired badge cannot be signed. Publish a fresh badge." }, 409);
  }
  if (
    !badge.industry_scores.length ||
    badge.industry_scores.some((entry) => entry.score < badge.threshold)
  ) {
    return json({ error: "Badge industry scores do not meet its threshold." }, 422);
  }

  const appBase = (Deno.env.get("APP_BASE_URL") ?? origin ?? "").replace(/\/$/, "");
  if (!appBase) return json({ error: "APP_BASE_URL is not configured." }, 500);
  const verifyUrl = `${appBase}/verify/${badge.slug}`;
  const credential = buildCredential(badge, config.did, verifyUrl);
  const jwt = await signJwt(config.did, {
    iss: config.did,
    sub: verifyUrl,
    nbf: Math.floor(Date.parse(badge.issued_at) / 1000),
    exp: Math.floor(Date.parse(badge.expires_at) / 1000),
    vc: credential,
  });

  const updateResponse = await fetch(
    `${supabaseUrl}/rest/v1/badges?id=eq.${encodeURIComponent(badge.id)}`,
    {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ vc: credential, vc_jwt: jwt }),
    },
  );
  if (!updateResponse.ok) {
    return json({ error: "The signed credential could not be stored." }, 500);
  }
  await refreshStatusList(supabaseUrl, serviceKey);
  return json({ enabled: true, vc: credential, vcJwt: jwt });
});
