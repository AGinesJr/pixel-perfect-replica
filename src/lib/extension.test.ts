import { describe, expect, it } from "vitest";
import {
  buildTrackerEntry,
  isExtensionToken,
  isPairingCode,
  mergeTrackerEntry,
  normalizePairingCode,
  pairingCodeFromBytes,
  parseJobPostingJsonLd,
  validateSaveJobPayload,
} from "./extension";

describe("pairing codes", () => {
  it("formats bytes as XXXX-XXXX from the unambiguous alphabet", () => {
    const code = pairingCodeFromBytes(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]));
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(code).not.toMatch(/[01OIL]/);
    expect(isPairingCode(code)).toBe(true);
  });

  it("normalizes case, spaces, and missing hyphen", () => {
    expect(normalizePairingCode("abcd efgh")).toBe("ABCD-EFGH");
    expect(normalizePairingCode("abcdefgh")).toBe("ABCD-EFGH");
    expect(normalizePairingCode("ABCD-EFGH")).toBe("ABCD-EFGH");
  });

  it("rejects ambiguous chars, wrong length, and non-strings", () => {
    expect(normalizePairingCode("ABCO-EFGH")).toBeNull(); // O not in alphabet
    expect(normalizePairingCode("ABC1-EFGH")).toBeNull(); // 1 not in alphabet
    expect(normalizePairingCode("ABC-EFGH")).toBeNull();
    expect(normalizePairingCode("ABCD-EFGHJ")).toBeNull();
    expect(normalizePairingCode(12345678)).toBeNull();
    expect(normalizePairingCode(null)).toBeNull();
  });
});

describe("extension tokens", () => {
  it("accepts bge_ + 43 base64url chars only", () => {
    expect(isExtensionToken(`bge_${"a".repeat(43)}`)).toBe(true);
    expect(isExtensionToken(`bge_${"a".repeat(42)}`)).toBe(false);
    expect(isExtensionToken(`bge_${"a".repeat(44)}`)).toBe(false);
    expect(isExtensionToken("a".repeat(43))).toBe(false);
    expect(isExtensionToken(null)).toBe(false);
  });
});

describe("validateSaveJobPayload", () => {
  const good = {
    title: "Care Coordinator",
    company: "Acme Health",
    location: "Remote",
    description: "Help patients.",
    url: "https://careers.example.com/jobs/123",
  };

  it("accepts and trims a valid payload", () => {
    const result = validateSaveJobPayload({ ...good, title: "  Care Coordinator  " });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.job.title).toBe("Care Coordinator");
  });

  it("requires a title", () => {
    expect(validateSaveJobPayload({ ...good, title: "   " }).ok).toBe(false);
    expect(validateSaveJobPayload({ url: good.url }).ok).toBe(false);
  });

  it("rejects non-public / unsafe URLs (same rules as paste-a-job-URL)", () => {
    for (const url of [
      "javascript:alert(1)",
      "http://localhost:3000/jobs/1",
      "http://192.168.1.10/jobs/1",
      "https://user:pass@careers.example.com/jobs/1",
      "not a url",
      "",
    ]) {
      expect(validateSaveJobPayload({ ...good, url }).ok).toBe(false);
    }
  });

  it("strips markup and caps field lengths", () => {
    const result = validateSaveJobPayload({
      ...good,
      title: `<b>${"T".repeat(300)}</b>`,
      description: `<p>${"d".repeat(20000)}</p>`,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.job.title.length).toBeLessThanOrEqual(160);
      expect(result.job.title).not.toContain("<");
      expect(result.job.description.length).toBeLessThanOrEqual(8000);
    }
  });

  it("rejects non-object payloads", () => {
    expect(validateSaveJobPayload(null).ok).toBe(false);
    expect(validateSaveJobPayload("job").ok).toBe(false);
  });
});

describe("parseJobPostingJsonLd", () => {
  it("extracts title/company/location/description", () => {
    const block = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: "Registered Nurse",
      hiringOrganization: { "@type": "Organization", name: "Acme Health" },
      jobLocation: {
        "@type": "Place",
        address: { addressLocality: "Sanford", addressRegion: "FL", addressCountry: "US" },
      },
      description: "<p>Provide <b>care</b>.</p>",
    });
    expect(parseJobPostingJsonLd([block])).toEqual({
      title: "Registered Nurse",
      company: "Acme Health",
      location: "Sanford, FL, US",
      description: "Provide care .",
    });
  });

  it("finds JobPosting inside @graph and marks telecommute as Remote", () => {
    const block = JSON.stringify({
      "@graph": [
        { "@type": "WebPage", name: "Careers" },
        {
          "@type": "JobPosting",
          title: "Coordinator",
          hiringOrganization: "Acme",
          jobLocationType: "TELECOMMUTE",
        },
      ],
    });
    const parsed = parseJobPostingJsonLd([block]);
    expect(parsed.title).toBe("Coordinator");
    expect(parsed.company).toBe("Acme");
    expect(parsed.location).toBe("Remote");
  });

  it("ignores invalid JSON and non-job postings", () => {
    expect(parseJobPostingJsonLd(["{nope", JSON.stringify({ "@type": "Article" })])).toEqual({});
    expect(parseJobPostingJsonLd([])).toEqual({});
  });
});

describe("buildTrackerEntry + mergeTrackerEntry", () => {
  const job = {
    title: "Care Coordinator",
    company: "Acme Health",
    location: "Remote",
    description: "Help patients navigate care.",
    url: "https://careers.example.com/jobs/123",
  };

  it("builds a Saved tracker entry with location/description in notes", () => {
    const entry = buildTrackerEntry(job, "id-1", "2026-12-12T00:00:00.000Z");
    expect(entry.stage).toBe("Saved");
    expect(entry.company).toBe("Acme Health");
    expect(entry.notes).toContain("Location: Remote");
    expect(entry.notes).toContain("Help patients");
  });

  it("falls back to Unknown company", () => {
    const entry = buildTrackerEntry({ ...job, company: "" }, "id-1", "2026-12-12T00:00:00.000Z");
    expect(entry.company).toBe("Unknown company");
  });

  it("prepends to existing tracker and dedupes by URL", () => {
    const entry = buildTrackerEntry(job, "id-1", "2026-12-12T00:00:00.000Z");
    const first = mergeTrackerEntry([], entry);
    expect(first.duplicate).toBe(false);
    expect(first.tracker).toHaveLength(1);

    const again = buildTrackerEntry(
      { ...job, url: "https://careers.example.com/jobs/123/" },
      "id-2",
      "2026-12-12T01:00:00.000Z",
    );
    const second = mergeTrackerEntry(first.tracker, again);
    expect(second.duplicate).toBe(true);
    expect(second.tracker).toHaveLength(1);
  });

  it("tolerates malformed existing tracker values", () => {
    const entry = buildTrackerEntry(job, "id-1", "2026-12-12T00:00:00.000Z");
    expect(mergeTrackerEntry(null, entry).tracker).toHaveLength(1);
    expect(mergeTrackerEntry([{ nope: true }, "x"], entry).tracker).toHaveLength(1);
  });
});
