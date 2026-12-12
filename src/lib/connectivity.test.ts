import { describe, expect, it } from "vitest";
import {
  INDEED_DISCLAIMER,
  buildIndeedCompanyUrl,
  buildIndeedSearchUrl,
  indeedCompanySlug,
  parsePastedJobUrl,
} from "./connectivity";

describe("INDEED_DISCLAIMER", () => {
  it("is plain text stating no affiliation or endorsement", () => {
    expect(INDEED_DISCLAIMER).toContain("not affiliated with or endorsed by Indeed");
    expect(INDEED_DISCLAIMER).not.toMatch(/<[^>]+>/); // no markup
  });
});

describe("buildIndeedSearchUrl", () => {
  it("builds the basic q/l deep link", () => {
    const url = new URL(buildIndeedSearchUrl({ query: "registered nurse", location: "Orlando, FL" }));
    expect(url.origin + url.pathname).toBe("https://www.indeed.com/jobs");
    expect(url.searchParams.get("q")).toBe("registered nurse");
    expect(url.searchParams.get("l")).toBe("Orlando, FL");
  });

  it("omits empty, whitespace, and missing fields", () => {
    expect(buildIndeedSearchUrl({})).toBe("https://www.indeed.com/jobs");
    expect(buildIndeedSearchUrl({ query: "  ", location: "" })).toBe(
      "https://www.indeed.com/jobs",
    );
    expect(buildIndeedSearchUrl({ query: null, location: undefined })).toBe(
      "https://www.indeed.com/jobs",
    );
    const onlyQuery = new URL(buildIndeedSearchUrl({ query: "nurse", location: " " }));
    expect(onlyQuery.searchParams.has("l")).toBe(false);
  });

  it("trims values", () => {
    const url = new URL(buildIndeedSearchUrl({ query: "  nurse  ", location: " Tampa " }));
    expect(url.searchParams.get("q")).toBe("nurse");
    expect(url.searchParams.get("l")).toBe("Tampa");
  });

  it("safely encodes characters that could break out into extra params", () => {
    const built = buildIndeedSearchUrl({
      query: 'nurse & doctor #1 "quoted" a+b=c',
      location: "Sanford, FL &l=evil",
    });
    const url = new URL(built);
    expect(url.searchParams.get("q")).toBe('nurse & doctor #1 "quoted" a+b=c');
    expect(url.searchParams.get("l")).toBe("Sanford, FL &l=evil");
    expect([...url.searchParams.keys()].sort()).toEqual(["l", "q"]);
    expect(url.hash).toBe("");
  });

  it("encodes unicode", () => {
    const url = new URL(buildIndeedSearchUrl({ query: "enfermera — café" }));
    expect(url.searchParams.get("q")).toBe("enfermera — café");
  });

  it("adds the remote filter only when remote is true", () => {
    const remote = new URL(buildIndeedSearchUrl({ query: "nurse", remote: true }));
    expect(remote.searchParams.get("remotejob")).toBeTruthy();
    const notRemote = new URL(buildIndeedSearchUrl({ query: "nurse", remote: false }));
    expect(notRemote.searchParams.has("remotejob")).toBe(false);
  });

  it("keeps an explicit location alongside the remote filter", () => {
    const url = new URL(
      buildIndeedSearchUrl({ query: "nurse", location: "Florida", remote: true }),
    );
    expect(url.searchParams.get("l")).toBe("Florida");
    expect(url.searchParams.get("remotejob")).toBeTruthy();
  });

  it("maps job types, including common spellings, to jt", () => {
    const jt = (jobType: string) =>
      new URL(buildIndeedSearchUrl({ query: "x", jobType })).searchParams.get("jt");
    expect(jt("fulltime")).toBe("fulltime");
    expect(jt("full-time")).toBe("fulltime");
    expect(jt("Full Time")).toBe("fulltime");
    expect(jt("part_time")).toBe("parttime");
    expect(jt("contract")).toBe("contract");
    expect(jt("temp")).toBe("temporary");
    expect(jt("intern")).toBe("internship");
    expect(jt("internship")).toBe("internship");
  });

  it("omits unrecognised job types instead of passing them through", () => {
    const url = new URL(
      buildIndeedSearchUrl({ query: "x", jobType: "fulltime&l=evil" }),
    );
    expect(url.searchParams.has("jt")).toBe(false);
    expect(url.searchParams.has("l")).toBe(false);
  });

  it("snaps recency to Indeed's 1/3/7/14 fromage buckets", () => {
    const fromage = (recencyDays: number) =>
      new URL(buildIndeedSearchUrl({ query: "x", recencyDays })).searchParams.get("fromage");
    expect(fromage(1)).toBe("1");
    expect(fromage(2)).toBe("3");
    expect(fromage(3)).toBe("3");
    expect(fromage(5)).toBe("7");
    expect(fromage(7)).toBe("7");
    expect(fromage(10)).toBe("14");
    expect(fromage(30)).toBe("14");
    expect(fromage(0.5)).toBe("1");
  });

  it("omits non-positive or non-finite recency", () => {
    for (const recencyDays of [0, -3, NaN, Infinity]) {
      const url = new URL(buildIndeedSearchUrl({ query: "x", recencyDays }));
      expect(url.searchParams.has("fromage")).toBe(false);
    }
  });

  it("combines all filters", () => {
    const url = new URL(
      buildIndeedSearchUrl({
        query: "care coordinator",
        location: "Remote",
        remote: true,
        jobType: "full-time",
        recencyDays: 7,
      }),
    );
    expect(url.searchParams.get("q")).toBe("care coordinator");
    expect(url.searchParams.get("l")).toBe("Remote");
    expect(url.searchParams.get("jt")).toBe("fulltime");
    expect(url.searchParams.get("fromage")).toBe("7");
    expect(url.searchParams.get("remotejob")).toBeTruthy();
  });
});

describe("buildIndeedCompanyUrl / indeedCompanySlug", () => {
  it("slugifies company names into /cmp/<slug>", () => {
    expect(buildIndeedCompanyUrl("The Home Depot")).toBe(
      "https://www.indeed.com/cmp/The-Home-Depot",
    );
    expect(buildIndeedCompanyUrl("Acme Health, Inc.")).toBe(
      "https://www.indeed.com/cmp/Acme-Health-Inc",
    );
    expect(buildIndeedCompanyUrl("  AdventHealth  ")).toBe(
      "https://www.indeed.com/cmp/AdventHealth",
    );
  });

  it("folds accents, drops apostrophes, collapses separators", () => {
    expect(indeedCompanySlug("Café L'Oréal")).toBe("Cafe-LOreal");
    expect(indeedCompanySlug("Smith  --  Jones / Co")).toBe("Smith-Jones-Co");
    expect(indeedCompanySlug("AT&T")).toBe("AT-T");
  });

  it("falls back to the company index for unslugable names", () => {
    expect(buildIndeedCompanyUrl("")).toBe("https://www.indeed.com/cmp");
    expect(buildIndeedCompanyUrl("!!! ***")).toBe("https://www.indeed.com/cmp");
  });

  it("never lets a name inject path segments or params", () => {
    const url = new URL(buildIndeedCompanyUrl("../../etc?x=1#y"));
    expect(url.pathname).toBe("/cmp/etc-x-1-y");
    expect(url.search).toBe("");
    expect(url.hash).toBe("");
  });
});

describe("parsePastedJobUrl — rejection", () => {
  it("rejects empty and garbage input", () => {
    expect(parsePastedJobUrl("")).toBeNull();
    expect(parsePastedJobUrl("   ")).toBeNull();
    expect(parsePastedJobUrl("not a url")).toBeNull();
    expect(parsePastedJobUrl("www.indeed.com/viewjob?jk=abc")).toBeNull(); // no scheme
  });

  it("rejects non-http(s) schemes", () => {
    expect(parsePastedJobUrl("javascript:alert(1)")).toBeNull();
    expect(parsePastedJobUrl("JavaScript:alert(document.cookie)")).toBeNull();
    expect(parsePastedJobUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(parsePastedJobUrl("file:///etc/passwd")).toBeNull();
    expect(parsePastedJobUrl("ftp://example.com/jobs/1")).toBeNull();
    expect(parsePastedJobUrl("mailto:jobs@example.com")).toBeNull();
  });

  it("rejects URLs with embedded credentials", () => {
    expect(parsePastedJobUrl("https://user:pass@www.indeed.com/viewjob?jk=abc")).toBeNull();
    expect(parsePastedJobUrl("https://user@linkedin.com/jobs/view/123")).toBeNull();
    // Classic phishing shape: real host hidden after @.
    expect(parsePastedJobUrl("https://www.indeed.com@evil.example/viewjob?jk=abc")).toBeNull();
  });

  it("rejects localhost, .local, bare hosts, and IP literals", () => {
    expect(parsePastedJobUrl("http://localhost:3000/jobs/1")).toBeNull();
    expect(parsePastedJobUrl("https://myhost.local/jobs/1")).toBeNull();
    expect(parsePastedJobUrl("https://intranet/jobs/1")).toBeNull();
    expect(parsePastedJobUrl("http://192.168.1.10/jobs/1")).toBeNull();
    expect(parsePastedJobUrl("http://[::1]/jobs/1")).toBeNull();
  });

  it("rejects absurdly long input", () => {
    expect(parsePastedJobUrl(`https://example.com/jobs/${"a".repeat(5000)}`)).toBeNull();
  });
});

describe("parsePastedJobUrl — Indeed", () => {
  it("extracts jk from a viewjob URL and strips tracking", () => {
    const parsed = parsePastedJobUrl(
      "https://www.indeed.com/viewjob?jk=1a2b3c4d5e6f7a8b&from=serp&tk=xyz&utm_source=email",
    );
    expect(parsed).toEqual({
      url: "https://www.indeed.com/viewjob?jk=1a2b3c4d5e6f7a8b",
      source: "indeed",
      titleGuess: null,
      companyGuess: null,
      indeedJobKey: "1a2b3c4d5e6f7a8b",
    });
  });

  it("canonicalises /rc/clk click-tracking links to /viewjob?jk=", () => {
    const parsed = parsePastedJobUrl(
      "https://www.indeed.com/rc/clk?jk=abc123&bb=xyz&xkcb=SoDA&vjs=3",
    );
    expect(parsed?.url).toBe("https://www.indeed.com/viewjob?jk=abc123");
    expect(parsed?.indeedJobKey).toBe("abc123");
  });

  it("reads vjk from a search URL without rewriting it to viewjob", () => {
    const parsed = parsePastedJobUrl(
      "https://www.indeed.com/jobs?q=nurse&l=Orlando&vjk=deadbeefcafe",
    );
    expect(parsed?.source).toBe("indeed");
    expect(parsed?.indeedJobKey).toBe("deadbeefcafe");
    expect(parsed?.url).toContain("/jobs?");
    expect(parsed?.url).toContain("q=nurse");
  });

  it("guesses company and title from /cmp/<company>/jobs/<title>-<hash>", () => {
    const parsed = parsePastedJobUrl(
      "https://www.indeed.com/cmp/AdventHealth/jobs/Registered-Nurse-RN-1a2b3c4d5e6f",
    );
    expect(parsed?.source).toBe("indeed");
    expect(parsed?.companyGuess).toBe("Adventhealth");
    expect(parsed?.titleGuess).toBe("Registered Nurse RN");
  });

  it("recognises country Indeed hosts", () => {
    expect(parsePastedJobUrl("https://ca.indeed.com/viewjob?jk=abc")?.source).toBe("indeed");
    expect(parsePastedJobUrl("https://uk.indeed.com/viewjob?jk=abc")?.source).toBe("indeed");
    expect(parsePastedJobUrl("https://indeed.co.uk/viewjob?jk=abc")?.source).toBe("indeed");
    expect(parsePastedJobUrl("https://www.indeed.com.au/viewjob?jk=abc")?.source).toBe("indeed");
  });

  it("does not treat lookalike hosts as Indeed", () => {
    expect(parsePastedJobUrl("https://evilindeed.com/viewjob?jk=abc")?.source).toBe("other");
    expect(parsePastedJobUrl("https://indeed.com.evil.example/viewjob?jk=abc")?.source).toBe(
      "other",
    );
    expect(
      parsePastedJobUrl("https://indeed.com.evil.example/viewjob?jk=abc")?.indeedJobKey,
    ).toBeNull();
  });
});

describe("parsePastedJobUrl — LinkedIn", () => {
  it("guesses title and company from /jobs/view/<title>-at-<company>-<id>", () => {
    const parsed = parsePastedJobUrl(
      "https://www.linkedin.com/jobs/view/senior-care-coordinator-at-acme-health-3847562910?trk=public_jobs",
    );
    expect(parsed?.source).toBe("linkedin");
    expect(parsed?.titleGuess).toBe("Senior Care Coordinator");
    expect(parsed?.companyGuess).toBe("Acme Health");
    expect(parsed?.url).not.toContain("trk=");
    expect(parsed?.indeedJobKey).toBeNull();
  });

  it("handles numeric-only job ids with no guesses", () => {
    const parsed = parsePastedJobUrl("https://www.linkedin.com/jobs/view/3847562910/");
    expect(parsed?.source).toBe("linkedin");
    expect(parsed?.titleGuess).toBeNull();
    expect(parsed?.companyGuess).toBeNull();
  });

  it("keeps currentJobId on search URLs and strips refId/trackingId", () => {
    const parsed = parsePastedJobUrl(
      "https://www.linkedin.com/jobs/search/?currentJobId=123456&refId=abc&trackingId=def",
    );
    expect(parsed?.url).toContain("currentJobId=123456");
    expect(parsed?.url).not.toContain("refId");
    expect(parsed?.url).not.toContain("trackingId");
  });

  it("guesses company from /company/<slug>", () => {
    const parsed = parsePastedJobUrl("https://www.linkedin.com/company/acme-health/jobs/");
    expect(parsed?.companyGuess).toBe("Acme Health");
  });

  it("recognises country subdomains but not lookalikes", () => {
    expect(parsePastedJobUrl("https://uk.linkedin.com/jobs/view/123")?.source).toBe("linkedin");
    expect(parsePastedJobUrl("https://linkedin.com.evil.example/jobs/view/1")?.source).toBe(
      "other",
    );
  });
});

describe("parsePastedJobUrl — Handshake", () => {
  it("detects joinhandshake hosts and guesses nothing from numeric ids", () => {
    for (const raw of [
      "https://app.joinhandshake.com/jobs/9876543",
      "https://ucf.joinhandshake.com/stu/jobs/9876543",
      "https://joinhandshake.com/postings/12345",
    ]) {
      const parsed = parsePastedJobUrl(raw);
      expect(parsed?.source).toBe("handshake");
      expect(parsed?.titleGuess).toBeNull();
      // The subdomain is the school, never guessed as the employer.
      expect(parsed?.companyGuess).toBeNull();
    }
  });
});

describe("parsePastedJobUrl — generic boards / ATS", () => {
  it("guesses title and company from /<company>/jobs/<title-slug>", () => {
    const parsed = parsePastedJobUrl(
      "https://boards.example.com/acme-health/jobs/care-coordinator-123456?utm_medium=email#apply",
    );
    expect(parsed?.source).toBe("other");
    expect(parsed?.companyGuess).toBe("Acme Health");
    expect(parsed?.titleGuess).toBe("Care Coordinator");
    expect(parsed?.url).toBe(
      "https://boards.example.com/acme-health/jobs/care-coordinator-123456",
    );
  });

  it("guesses company from careers.<company>.com hosts", () => {
    const parsed = parsePastedJobUrl("https://careers.acmehealth.com/positions/rn-case-manager");
    expect(parsed?.companyGuess).toBe("Acmehealth");
    expect(parsed?.titleGuess).toBe("RN Case Manager");
  });

  it("handles Greenhouse / Lever / Ashby company-segment shapes", () => {
    expect(
      parsePastedJobUrl("https://boards.greenhouse.io/acmehealth/jobs/4567890")?.companyGuess,
    ).toBe("Acmehealth");
    expect(
      parsePastedJobUrl("https://boards.greenhouse.io/acmehealth/jobs/4567890")?.titleGuess,
    ).toBeNull();
    expect(
      parsePastedJobUrl(
        "https://jobs.lever.co/acmehealth/123e4567-e89b-12d3-a456-426614174000",
      )?.companyGuess,
    ).toBe("Acmehealth");
    expect(
      parsePastedJobUrl("https://jobs.ashbyhq.com/acme-health/123e4567-e89b-12d3-a456-426614174000")
        ?.companyGuess,
    ).toBe("Acme Health");
  });

  it("handles SmartRecruiters /<Company>/<id>-<title>", () => {
    const parsed = parsePastedJobUrl(
      "https://jobs.smartrecruiters.com/AcmeHealth/743999123456789-care-coordinator",
    );
    expect(parsed?.companyGuess).toBe("Acmehealth");
    expect(parsed?.titleGuess).toBe("Care Coordinator");
  });

  it("handles Workday subdomain + /job/<location>/<Title>_R123", () => {
    const parsed = parsePastedJobUrl(
      "https://acmehealth.wd5.myworkdayjobs.com/en-US/External/job/Orlando-FL/Care-Coordinator_R-12345",
    );
    expect(parsed?.companyGuess).toBe("Acmehealth");
    expect(parsed?.titleGuess).toBe("Care Coordinator");
  });

  it("handles iCIMS /jobs/<id>/<title-slug>/job", () => {
    const parsed = parsePastedJobUrl(
      "https://acmehealth.icims.com/jobs/1234/care-coordinator/job",
    );
    expect(parsed?.companyGuess).toBe("Acmehealth");
    expect(parsed?.titleGuess).toBe("Care Coordinator");
  });

  it("guesses a title from a bare trailing slug", () => {
    const parsed = parsePastedJobUrl("https://example.com/openings/senior-qa-analyst");
    expect(parsed?.titleGuess).toBe("Senior QA Analyst");
  });

  it("returns null guesses when the URL carries no slug", () => {
    const parsed = parsePastedJobUrl("https://example.com/jobs/98765");
    expect(parsed?.source).toBe("other");
    expect(parsed?.titleGuess).toBeNull();
    expect(parsed?.companyGuess).toBeNull();
  });
});

describe("parsePastedJobUrl — paste hygiene", () => {
  it("trims surrounding whitespace", () => {
    const parsed = parsePastedJobUrl("  https://www.indeed.com/viewjob?jk=abc123 \n");
    expect(parsed?.indeedJobKey).toBe("abc123");
  });

  it("extracts the URL when pasted with surrounding text", () => {
    const parsed = parsePastedJobUrl(
      "Check this one out: https://www.linkedin.com/jobs/view/nurse-at-acme-1234567890 — looks good!",
    );
    expect(parsed?.source).toBe("linkedin");
    expect(parsed?.titleGuess).toBe("Nurse");
    expect(parsed?.companyGuess).toBe("Acme");
  });

  it("strips sentence punctuation stuck to the end of an extracted URL", () => {
    const parsed = parsePastedJobUrl("(see https://www.indeed.com/viewjob?jk=abc123).");
    expect(parsed?.url).toBe("https://www.indeed.com/viewjob?jk=abc123");
  });

  it("still rejects a javascript: payload even with text around it", () => {
    expect(parsePastedJobUrl("javascript:alert(1) https://example.com/jobs/1")).toBeNull();
  });

  it("strips fragments and utm params but keeps identifying params", () => {
    const parsed = parsePastedJobUrl(
      "https://example.com/jobs/apply?jobId=42&utm_campaign=x&fbclid=y#section",
    );
    expect(parsed?.url).toBe("https://example.com/jobs/apply?jobId=42");
  });

  it("accepts plain http links", () => {
    const parsed = parsePastedJobUrl("http://example.com/careers/nurse-practitioner");
    expect(parsed?.source).toBe("other");
    expect(parsed?.titleGuess).toBe("Nurse Practitioner");
  });
});
