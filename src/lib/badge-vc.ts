import { BADGE_DISCLAIMER, BADGE_ISSUER_NAME, BADGE_NAME, type BadgeRecord } from "@/lib/badge";

/**
 * Open Badges 3.0 eligibility layer (self-issued W3C Verifiable Credential).
 *
 * The badge works fully without this: publishing, the public verification
 * page, LinkedIn copy-paste, PNG and PDF need no domain and no keys. This
 * module builds the standards-shaped credential so that, once a domain is
 * owned and did:web is hosted, signing (supabase/functions/badge-sign) can
 * turn the same badge into a verifiable Open Badge without a data migration.
 *
 * Until then the issuer DID is a placeholder and any credential built here
 * is an UNSIGNED draft — the UI labels it as such. Signing is disabled-safe:
 * the edge function refuses to sign until BADGE_ISSUER_DID and the signing
 * key secret are configured. See docs/tier2-badge-setup.md.
 */
export const PLACEHOLDER_ISSUER_DID = "did:web:example.invalid";
export const OPEN_BADGES_CONTEXT = "https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json";
export const VC_CONTEXT = "https://www.w3.org/ns/credentials/v2";

export function configuredIssuerDid(): string {
  const did = (import.meta.env["VITE_BADGE_ISSUER_DID"] as string | undefined)?.trim();
  return did && did.startsWith("did:web:") ? did : PLACEHOLDER_ISSUER_DID;
}

export function isPlaceholderDid(did: string): boolean {
  return did === PLACEHOLDER_ISSUER_DID || did.includes("example.invalid");
}

/** Random salt for the recipient email hash (base64url, 128 bits). */
export function generateRecipientSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Salted SHA-256 of the recipient email, Open Badges IdentityObject style.
 * The raw email is never stored on the badge row or in the credential; a
 * verifier who knows the email + salt can recompute and match.
 */
export async function hashRecipientEmail(email: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}${email.trim().toLowerCase()}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `sha256$${hex}`;
}

export type BadgeVcOptions = {
  issuerDid?: string;
  /** Public verification page URL for this badge. */
  verifyUrl: string;
  /** Salted email hash from hashRecipientEmail; omit to leave recipient unbound. */
  recipientEmailHash?: string;
  recipientSalt?: string;
  /** Status-list credential URL; omit until hosted (revocation then checks the verify page). */
  statusListUrl?: string;
};

export function buildBadgeCredential(
  badge: BadgeRecord,
  options: BadgeVcOptions,
): Record<string, unknown> {
  const issuerDid = options.issuerDid ?? configuredIssuerDid();
  const industryText = badge.industryScores
    .map((entry) => `${entry.industry} ${entry.score}/100`)
    .join(", ");
  const credential: Record<string, unknown> = {
    "@context": [VC_CONTEXT, OPEN_BADGES_CONTEXT],
    id: options.verifyUrl,
    type: ["VerifiableCredential", "OpenBadgeCredential"],
    name: BADGE_NAME,
    issuer: {
      id: issuerDid,
      type: ["Profile"],
      name: BADGE_ISSUER_NAME,
    },
    validFrom: badge.issuedAt,
    validUntil: badge.expiresAt,
    credentialSubject: {
      type: ["AchievementSubject"],
      ...(badge.displayName ? { name: badge.displayName } : {}),
      ...(options.recipientEmailHash
        ? {
            identifier: [
              {
                type: "IdentityObject",
                hashed: true,
                identityType: "emailAddress",
                identityHash: options.recipientEmailHash,
                ...(options.recipientSalt ? { salt: options.recipientSalt } : {}),
              },
            ],
          }
        : {}),
      achievement: {
        id: `${options.verifyUrl}#achievement`,
        type: ["Achievement"],
        name: BADGE_NAME,
        description:
          `General workforce-readiness score ${badge.generalScore}/100. ` +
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
            id: `${options.verifyUrl}#result-general`,
            type: ["ResultDescription"],
            name: "General score",
            resultType: "Percent",
          },
          ...badge.industryScores.map((entry) => ({
            id: `${options.verifyUrl}#result-${entry.industry.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
            type: ["ResultDescription"],
            name: `${entry.industry} score`,
            resultType: "Percent",
          })),
        ],
      },
      result: [
        {
          type: ["Result"],
          resultDescription: `${options.verifyUrl}#result-general`,
          value: String(badge.generalScore),
        },
        ...badge.industryScores.map((entry) => ({
          type: ["Result"],
          resultDescription: `${options.verifyUrl}#result-${entry.industry.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
          value: String(entry.score),
        })),
      ],
    },
  };
  if (options.statusListUrl && badge.statusListIndex !== null) {
    credential["credentialStatus"] = {
      id: `${options.statusListUrl}#${badge.statusListIndex}`,
      type: "BitstringStatusListEntry",
      statusPurpose: "revocation",
      statusListIndex: String(badge.statusListIndex),
      statusListCredential: options.statusListUrl,
    };
  }
  return credential;
}

/* ------------------------------------------------------------------ */
/* Bitstring Status List (W3C) revocation structure                    */
/* ------------------------------------------------------------------ */

/** Spec minimum: 16KB of bits = 131,072 entries per list. */
export const STATUS_LIST_MIN_BITS = 131_072;

export function createStatusBitstring(minBits: number = STATUS_LIST_MIN_BITS): Uint8Array {
  return new Uint8Array(Math.ceil(Math.max(minBits, 8) / 8));
}

export function setStatusBit(bits: Uint8Array, index: number, revoked: boolean): Uint8Array {
  if (!Number.isInteger(index) || index < 0 || index >= bits.length * 8) {
    throw new Error(`Status list index ${index} is out of range.`);
  }
  const next = new Uint8Array(bits);
  const byteIndex = Math.floor(index / 8);
  const mask = 0x80 >> (index % 8);
  if (revoked) next[byteIndex] = (next[byteIndex] ?? 0) | mask;
  else next[byteIndex] = (next[byteIndex] ?? 0) & ~mask;
  return next;
}

export function isStatusBitSet(bits: Uint8Array, index: number): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= bits.length * 8) return false;
  return ((bits[Math.floor(index / 8)] ?? 0) & (0x80 >> (index % 8))) !== 0;
}

async function pipeThrough(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(bytes as BufferSource);
  void writer.close();
  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(text: string): Uint8Array {
  const padded = text
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(text.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** encodedList: multibase 'u' + base64url(gzip(bitstring)), per W3C spec. */
export async function encodeStatusList(bits: Uint8Array): Promise<string> {
  const gzipped = await pipeThrough(bits, new CompressionStream("gzip"));
  return `u${base64UrlEncode(gzipped)}`;
}

export async function decodeStatusList(encodedList: string): Promise<Uint8Array> {
  if (!encodedList.startsWith("u")) {
    throw new Error("Status list encodedList must be multibase base64url ('u' prefix).");
  }
  const gzipped = base64UrlDecode(encodedList.slice(1));
  return pipeThrough(gzipped, new DecompressionStream("gzip"));
}

/** Revocation check against an encoded status list. */
export async function isRevokedInStatusList(encodedList: string, index: number): Promise<boolean> {
  const bits = await decodeStatusList(encodedList);
  return isStatusBitSet(bits, index);
}

export function buildStatusListCredential(options: {
  id: string;
  issuerDid: string;
  encodedList: string;
  validFrom?: string;
}): Record<string, unknown> {
  return {
    "@context": [VC_CONTEXT],
    id: options.id,
    type: ["VerifiableCredential", "BitstringStatusListCredential"],
    issuer: options.issuerDid,
    validFrom: options.validFrom ?? new Date().toISOString(),
    credentialSubject: {
      id: `${options.id}#list`,
      type: "BitstringStatusList",
      statusPurpose: "revocation",
      encodedList: options.encodedList,
    },
  };
}
