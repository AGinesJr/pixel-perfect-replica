import { describe, expect, it } from "vitest";
import type { BadgeRecord } from "@/lib/badge";
import {
  buildBadgeCredential,
  buildStatusListCredential,
  createStatusBitstring,
  decodeStatusList,
  encodeStatusList,
  hashRecipientEmail,
  isPlaceholderDid,
  isRevokedInStatusList,
  isStatusBitSet,
  setStatusBit,
  STATUS_LIST_MIN_BITS,
} from "@/lib/badge-vc";

const badge: BadgeRecord = {
  id: "00000000-0000-0000-0000-000000000001",
  slug: "abcdefghijklmnopqrstuv",
  displayName: "Test Holder",
  generalScore: 82,
  industryScores: [
    { industry: "Healthcare", score: 90, attempts: 2 },
    { industry: "Technology", score: 74, attempts: 1 },
  ],
  threshold: 70,
  isPublished: true,
  issuedAt: "2026-12-12T00:00:00.000Z",
  expiresAt: "2027-12-12T00:00:00.000Z",
  revokedAt: null,
  statusListIndex: 42,
  vc: null,
  vcJwt: null,
};
const verifyUrl = "https://example.app/verify/abcdefghijklmnopqrstuv";

type VcShape = {
  "@context": string[];
  id: string;
  type: string[];
  issuer: { id: string };
  validFrom: string;
  validUntil: string;
  credentialSubject: {
    achievement: { type: string[]; description: string };
    result: { value: string }[];
    identifier: Record<string, unknown>[];
    type: string;
    statusPurpose: string;
    encodedList: string;
  };
  credentialStatus: Record<string, unknown>;
};

describe("Open Badges VC shape", () => {
  it("builds a self-issued OpenBadgeCredential with every industry result", async () => {
    const salt = "testsalt";
    const hash = await hashRecipientEmail("Holder@Example.com ", salt);
    const vc = buildBadgeCredential(badge, {
      issuerDid: "did:web:example.invalid",
      verifyUrl,
      recipientEmailHash: hash,
      recipientSalt: salt,
      statusListUrl: "https://example.app/status/1",
    }) as unknown as VcShape;

    expect(vc["@context"]).toContain("https://www.w3.org/ns/credentials/v2");
    expect(vc["@context"]).toContain("https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json");
    expect(vc.type).toEqual(["VerifiableCredential", "OpenBadgeCredential"]);
    expect(vc.issuer.id).toBe("did:web:example.invalid");
    expect(vc.validFrom).toBe(badge.issuedAt);
    expect(vc.validUntil).toBe(badge.expiresAt);
    expect(vc.id).toBe(verifyUrl);

    const subject = vc.credentialSubject;
    expect(subject.achievement.type).toEqual(["Achievement"]);
    expect(subject.achievement.description).toContain("Healthcare 90/100");
    expect(subject.achievement.description).toContain("Technology 74/100");
    expect(subject.achievement.description).toContain("not affiliated");
    expect(subject.result).toHaveLength(3); // general + 2 industries
    expect(subject.result[0]?.value).toBe("82");

    // Recipient is a salted hash only — raw email appears nowhere.
    expect(subject.identifier[0]).toMatchObject({
      type: "IdentityObject",
      hashed: true,
      identityType: "emailAddress",
      salt,
    });
    expect(subject.identifier[0]?.["identityHash"]).toMatch(/^sha256\$[0-9a-f]{64}$/);
    expect(JSON.stringify(vc)).not.toContain("Holder@Example.com");
    expect(JSON.stringify(vc).toLowerCase()).not.toContain("holder@example.com");

    expect(vc.credentialStatus).toMatchObject({
      type: "BitstringStatusListEntry",
      statusPurpose: "revocation",
      statusListIndex: "42",
      statusListCredential: "https://example.app/status/1",
    });
  });

  it("omits credentialStatus until a status list is hosted", () => {
    const vc = buildBadgeCredential(badge, { verifyUrl });
    expect(vc["credentialStatus"]).toBeUndefined();
    expect(isPlaceholderDid((vc["issuer"] as { id: string }).id)).toBe(true);
  });

  it("salt changes the recipient hash; same salt+email is stable", async () => {
    const a = await hashRecipientEmail("a@example.com", "salt1");
    const b = await hashRecipientEmail("a@example.com", "salt2");
    const c = await hashRecipientEmail(" A@example.com", "salt1");
    expect(a).not.toBe(b);
    expect(a).toBe(c);
  });
});

describe("Bitstring Status List revocation", () => {
  it("meets the 16KB minimum and sets/checks bits MSB-first", () => {
    const bits = createStatusBitstring();
    expect(bits.length * 8).toBeGreaterThanOrEqual(STATUS_LIST_MIN_BITS);
    const revoked = setStatusBit(bits, 42, true);
    expect(isStatusBitSet(revoked, 42)).toBe(true);
    expect(isStatusBitSet(revoked, 41)).toBe(false);
    expect(isStatusBitSet(bits, 42)).toBe(false); // original untouched
    expect(isStatusBitSet(setStatusBit(revoked, 42, false), 42)).toBe(false);
    expect(() => setStatusBit(bits, bits.length * 8, true)).toThrow();
  });

  it("encodedList round-trips and revocation check reads it", async () => {
    let bits = createStatusBitstring();
    bits = setStatusBit(bits, 0, true);
    bits = setStatusBit(bits, 42, true);
    bits = setStatusBit(bits, 131_071, true);
    const encoded = await encodeStatusList(bits);
    expect(encoded.startsWith("u")).toBe(true);
    const decoded = await decodeStatusList(encoded);
    expect(decoded).toEqual(bits);
    expect(await isRevokedInStatusList(encoded, 42)).toBe(true);
    expect(await isRevokedInStatusList(encoded, 43)).toBe(false);
    await expect(decodeStatusList("not-multibase")).rejects.toThrow();
  });

  it("builds the status-list credential shape", () => {
    const credential = buildStatusListCredential({
      id: "https://example.app/status/1",
      issuerDid: "did:web:example.invalid",
      encodedList: "uabc",
    }) as unknown as VcShape;
    expect(credential.type).toContain("BitstringStatusListCredential");
    expect(credential.credentialSubject).toMatchObject({
      type: "BitstringStatusList",
      statusPurpose: "revocation",
      encodedList: "uabc",
    });
  });
});
