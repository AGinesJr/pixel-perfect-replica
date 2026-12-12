import { describe, expect, it } from "vitest";
import { normalizeProfileLink, safeHttpsUrl, validateProfileLink } from "./profile-links";
import {
  answerChecklist,
  applyTarget,
  coverLetterDraft,
  tailoredResumeSummary,
  upsertTrackerEntry,
} from "./guided-apply";
import { buildShareSnapshot, isShareToken, sanitizeShareSnapshot } from "./share";
import { CSP_REPORT_ONLY, securityHeaders, withSecurityHeaders } from "./security-headers";
import { emptyProgress, sanitizeProgress, type ProgressState } from "./progress";

const state: ProgressState = {
  ...emptyProgress,
  name: "Jordan Lee",
  contactEmail: "jordan@example.com",
  phone: "555-0100",
  city: "Orlando",
  state: "FL",
  resume:
    "Registered nurse with acute care experience on a medical unit.\nBLS certification current.\nManaged scheduling for a retail team of twelve.",
  linkedinUrl: "https://www.linkedin.com/in/jordanlee",
  portfolioUrl: "https://jordan.example.com/work",
};

describe("profile links (https allowlist + brand host)", () => {
  it("accepts https brand URLs and clears empty", () => {
    expect(validateProfileLink("linkedin", " https://www.linkedin.com/in/x ")).toEqual({
      ok: true,
      url: "https://www.linkedin.com/in/x",
    });
    expect(validateProfileLink("indeed", "")).toEqual({ ok: true, url: "" });
    expect(validateProfileLink("handshake", "https://app.joinhandshake.com/users/1").ok).toBe(true);
    expect(validateProfileLink("portfolio", "https://example.com/me").ok).toBe(true);
  });

  it("rejects non-https, credentials, IPs, and lookalike hosts", () => {
    for (const bad of [
      "http://www.linkedin.com/in/x",
      "javascript:alert(1)",
      "data:text/html,hi",
      "https://user:pass@www.linkedin.com/in/x",
      "https://127.0.0.1/in/x",
      "https://evillinkedin.com/in/x",
      "https://linkedin.com.evil.example/in/x",
      "www.linkedin.com/in/x",
    ]) {
      expect(validateProfileLink("linkedin", bad).ok, bad).toBe(false);
    }
    expect(validateProfileLink("linkedin", "https://example.com/in/x").ok).toBe(false);
    expect(normalizeProfileLink("indeed", "http://indeed.com/x")).toBe("");
    expect(safeHttpsUrl("https://example.com/?utm_source=x&a=1#frag")).toBe(
      "https://example.com/?a=1",
    );
  });
});

describe("guided apply targets", () => {
  it("uses a safe employer link, plain-text label, new-tab disclaimer", () => {
    const target = applyTarget({
      title: "Nurse",
      company: "Acme Health",
      url: "https://careers.acme.example/jobs/1",
    });
    expect(target.kind).toBe("employer");
    expect(target.label).toBe("Continue at Acme Health");
    expect(target.disclaimer).toContain("not affiliated");
  });

  it("labels Indeed URLs as Indeed and falls back to prefilled search", () => {
    expect(
      applyTarget({
        title: "Nurse",
        company: "Acme",
        url: "https://www.indeed.com/viewjob?jk=abc",
      }),
    ).toMatchObject({ kind: "indeed", label: "Continue on Indeed" });
    const fallback = applyTarget({
      title: "Registered Nurse",
      company: "Acme Health",
      location: "Orlando, FL",
      url: "javascript:alert(1)",
    });
    const url = new URL(fallback.url);
    expect(url.origin + url.pathname).toBe("https://www.indeed.com/jobs");
    expect(url.searchParams.get("q")).toBe("Registered Nurse Acme Health");
    expect(url.searchParams.get("l")).toBe("Orlando, FL");
    expect(fallback.disclaimer).toContain("not affiliated with or endorsed by Indeed");
  });

  it("practice jobs never link to the fictional employer", () => {
    const target = applyTarget({
      title: "Nurse",
      company: "Fictional Co",
      url: "https://fictional.example/jobs/1",
      practice: true,
    });
    expect(target.kind).toBe("indeed");
  });
});

describe("guided apply drafts (no fabrication)", () => {
  const job = {
    title: "Registered Nurse",
    company: "Acme Health",
    location: "Orlando, FL",
    required: ["Active RN license", "BLS certification", "acute care experience"],
  };

  it("summary quotes matching resume lines only", () => {
    const summary = tailoredResumeSummary(state, job);
    expect(summary).toContain("acute care experience");
    expect(summary).not.toContain("retail team");
  });

  it("summary admits no match instead of inventing experience", () => {
    const summary = tailoredResumeSummary({ ...state, resume: "" }, job);
    expect(summary).toContain("[Add 2–3 lines");
  });

  it("cover letter uses known contact facts, brackets the rest", () => {
    const letter = coverLetterDraft(state, job);
    expect(letter).toContain("Jordan Lee");
    expect(letter).toContain("Acme Health hiring team");
    const anon = coverLetterDraft({ ...state, name: "", resume: "" }, job);
    expect(anon).toContain("[Your name]");
    expect(anon).toContain("[One result");
  });

  it("checklist prefills known answers, never authorization/salary", () => {
    const items = answerChecklist(state, job);
    expect(items.find((item) => item.id === "contact")?.copyText).toContain("jordan@example.com");
    expect(items.find((item) => item.id === "auth")?.copyText).toBeUndefined();
    expect(items.find((item) => item.id === "salary")?.copyText).toBeUndefined();
  });

  it("tracker upsert de-duplicates and updates stage", () => {
    const first = upsertTrackerEntry(
      [],
      { title: "Nurse", company: "Acme", stage: "Saved" },
      "2026-12-12T00:00:00Z",
      () => "id-1",
    );
    expect(first.created).toBe(true);
    const second = upsertTrackerEntry(
      first.tracker,
      { title: "nurse", company: "ACME", stage: "Applied" },
      "2026-12-13T00:00:00Z",
      () => "id-2",
    );
    expect(second.created).toBe(false);
    expect(second.tracker).toHaveLength(1);
    expect(second.entry).toMatchObject({ id: "id-1", stage: "Applied" });
  });
});

describe("share snapshot", () => {
  const withScore: ProgressState = {
    ...state,
    applications: [
      {
        id: "a1",
        jobId: "j1",
        submittedAt: "2026-12-01T00:00:00Z",
        resume: "",
        coverLetter: "",
        jobSnapshot: { title: "Registered Nurse" } as NonNullable<
          ProgressState["applications"][number]["jobSnapshot"]
        >,
        evaluation: {
          decision: "interview",
          score: 87,
          summary: "Strong.",
          strengths: ["Acute care depth"],
          gaps: [],
          criteria: [],
        },
      },
    ],
  };

  it("includes score; links only on opt-in; resume only when ticked", () => {
    const off = buildShareSnapshot(withScore, { includeResume: false });
    expect(off.bestScore).toBe(87);
    expect(off.links).toEqual({});
    expect(off.resume).toBe("");
    const on = buildShareSnapshot(
      { ...withScore, shareProfileLinks: true },
      { includeResume: true },
    );
    expect(on.links.linkedin).toContain("linkedin.com");
    expect(on.resume).toContain("Registered nurse");
    // Never contact details.
    expect(JSON.stringify(on)).not.toContain("jordan@example.com");
    expect(JSON.stringify(on)).not.toContain("555-0100");
  });

  it("server sanitizer caps and re-validates links", () => {
    const clean = sanitizeShareSnapshot({
      name: "x".repeat(500),
      bestScore: 250,
      applicationsScored: -3,
      strengths: ["ok", 42, "y".repeat(500)],
      resume: "r".repeat(20000),
      links: {
        linkedin: "https://evil.example/in/x",
        portfolio: "https://example.com/me",
        indeed: "javascript:alert(1)",
      },
      contactEmail: "leak@example.com",
    });
    expect(clean.name).toHaveLength(160);
    expect(clean.bestScore).toBe(100);
    expect(clean.applicationsScored).toBe(0);
    expect(clean.resume).toHaveLength(8000);
    expect(clean.links).toEqual({ portfolio: "https://example.com/me" });
    expect(JSON.stringify(clean)).not.toContain("leak@example.com");
  });

  it("token shape is strict", () => {
    expect(isShareToken("a".repeat(43))).toBe(true);
    expect(isShareToken("short")).toBe(false);
    expect(isShareToken("../../etc/passwd".padEnd(43, "x"))).toBe(false);
  });
});

describe("progress sanitize keeps only valid profile links", () => {
  it("drops invalid stored links, keeps opt-in boolean", () => {
    const clean = sanitizeProgress({
      linkedinUrl: "https://www.linkedin.com/in/x",
      indeedUrl: "http://indeed.com/x",
      portfolioUrl: "javascript:alert(1)",
      shareProfileLinks: "yes",
    });
    expect(clean.linkedinUrl).toContain("linkedin.com");
    expect(clean.indeedUrl).toBe("");
    expect(clean.portfolioUrl).toBe("");
    expect(clean.shareProfileLinks).toBe(false);
  });
});

describe("security headers (CSP report-only, no X-Frame-Options)", () => {
  it("enforces non-CSP headers; CSP is report-only with frame-ancestors", () => {
    const headers = securityHeaders("https://career-compass-ai-5798.lovable.app/");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["Permissions-Policy"]).toContain("microphone=(self)");
    expect(headers["Strict-Transport-Security"]).toContain("max-age=");
    expect(headers["Content-Security-Policy"]).toBeUndefined();
    expect(headers["Content-Security-Policy-Report-Only"]).toBe(CSP_REPORT_ONLY);
    expect(CSP_REPORT_ONLY).toContain("frame-ancestors 'self' https://lovable.dev");
    expect(headers["X-Frame-Options"]).toBeUndefined();
  });

  it("skips HSTS on http and preserves existing headers", () => {
    expect(securityHeaders("http://localhost:5173/")["Strict-Transport-Security"]).toBeUndefined();
    const wrapped = withSecurityHeaders(
      new Response("ok", { headers: { "x-content-type-options": "custom" } }),
      "https://example.com/",
    );
    expect(wrapped.headers.get("x-content-type-options")).toBe("custom");
    expect(wrapped.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });
});
