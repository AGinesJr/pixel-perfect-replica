import { describe, expect, it } from "vitest";
import type { BadgeRecord } from "@/lib/badge";
import { buildBadgePdf } from "@/lib/badge-pdf";
import {
  bakeCredentialIntoPng,
  crc32,
  extractBakedCredential,
  parsePngChunks,
} from "@/lib/badge-png";

/** Minimal valid PNG: signature + IHDR (1×1) + IEND, correct CRCs. */
function minimalPng(): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    new DataView(out.buffer).setUint32(8 + data.length, crc32(out.slice(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, 1);
  new DataView(ihdr.buffer).setUint32(4, 1);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

describe("baked PNG round-trip", () => {
  it("embeds and extracts the credential JSON (unicode safe)", () => {
    const credential = JSON.stringify({
      type: ["VerifiableCredential", "OpenBadgeCredential"],
      name: "Badgester — Workforce Prep ✓",
      score: 82,
    });
    const baked = bakeCredentialIntoPng(minimalPng(), credential);
    expect(extractBakedCredential(baked)).toBe(credential);
    const types = parsePngChunks(baked).map((chunk) => chunk.type);
    expect(types).toEqual(["IHDR", "iTXt", "IEND"]);
  });

  it("re-baking replaces instead of stacking credential chunks", () => {
    const once = bakeCredentialIntoPng(minimalPng(), '{"v":1}');
    const twice = bakeCredentialIntoPng(once, '{"v":2}');
    expect(extractBakedCredential(twice)).toBe('{"v":2}');
    expect(parsePngChunks(twice).filter((chunk) => chunk.type === "iTXt")).toHaveLength(1);
  });

  it("returns null for an unbaked PNG and rejects non-PNG bytes", () => {
    expect(extractBakedCredential(minimalPng())).toBeNull();
    expect(() => bakeCredentialIntoPng(new Uint8Array([1, 2, 3]), "{}")).toThrow("Not a PNG");
  });

  it("chunk CRCs verify", () => {
    const baked = bakeCredentialIntoPng(minimalPng(), '{"ok":true}');
    for (const chunk of parsePngChunks(baked)) {
      const stored = new DataView(baked.buffer, baked.byteOffset + chunk.end - 4, 4).getUint32(0);
      const computed = crc32(baked.slice(chunk.start + 4, chunk.end - 4));
      expect(computed).toBe(stored);
    }
  });
});

describe("badge PDF", () => {
  const badge: BadgeRecord = {
    id: "00000000-0000-0000-0000-000000000001",
    slug: "abcdefghijklmnopqrstuv",
    displayName: "Test (Holder)",
    generalScore: 82,
    industryScores: [{ industry: "Healthcare", score: 90, attempts: 2 }],
    threshold: 70,
    isPublished: true,
    issuedAt: "2026-12-12T00:00:00.000Z",
    expiresAt: "2027-12-12T00:00:00.000Z",
    revokedAt: null,
    statusListIndex: 3,
    vc: null,
    vcJwt: null,
  };

  it("produces a structurally valid one-page PDF with badge facts", () => {
    const pdf = new TextDecoder().decode(
      buildBadgePdf(badge, "https://example.app/verify/abcdefghijklmnopqrstuv"),
    );
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("General score: 82 / 100");
    expect(pdf).toContain("Healthcare: 90 / 100");
    expect(pdf).toContain("Credential ID: abcdefghijklmnopqrstuv");
    expect(pdf).toContain("not affiliated");
    expect(pdf).toContain("Test \\(Holder\\)"); // parens escaped
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
    // xref offsets point at their objects.
    const xref = pdf.slice(pdf.indexOf("xref\n"));
    const offsets = [...xref.matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(6);
    offsets.forEach((offset, index) => {
      expect(pdf.slice(offset, offset + 7)).toBe(`${index + 1} 0 obj`);
    });
  });
});
