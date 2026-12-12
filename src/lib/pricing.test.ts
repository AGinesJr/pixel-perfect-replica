import { describe, expect, it } from "vitest";
import {
  PLANS,
  SEMESTER_PASS_MONTHS,
  STUDENT_VERIFICATION_INTERVAL_DAYS,
  VOICE_CAPS_MINUTES,
  formatPriceUsd,
  hasVoiceMinutesRemaining,
  isSemesterPassActive,
  isStudentEmail,
  nextVerificationDate,
  semesterMonthlyEquivalentCents,
  semesterPassEnd,
  studentVerificationDue,
  voiceCapForPlan,
  voiceMinutesRemaining,
} from "./pricing";

const DAY = 24 * 60 * 60 * 1000;

describe("PLANS", () => {
  it("has the Tier 1 prices: free $0, student $9.99/mo, semester $39.99, pro $19.99/mo", () => {
    expect(PLANS.free.priceCents).toBe(0);
    expect(PLANS.student.priceCents).toBe(999);
    expect(PLANS.student.billingPeriod).toBe("month");
    expect(PLANS.semester.priceCents).toBe(3999);
    expect(PLANS.semester.billingPeriod).toBe("semester");
    expect(PLANS.pro.priceCents).toBe(1999);
    expect(PLANS.pro.billingPeriod).toBe("month");
  });

  it("keys match plan ids and student plans require verification", () => {
    for (const [key, plan] of Object.entries(PLANS)) {
      expect(plan.id).toBe(key);
    }
    expect(PLANS.student.requiresStudentVerification).toBe(true);
    expect(PLANS.semester.requiresStudentVerification).toBe(true);
    expect(PLANS.free.requiresStudentVerification).toBe(false);
    expect(PLANS.pro.requiresStudentVerification).toBe(false);
  });

  it("carries the voice caps: pro 180, student/semester 90, free 0", () => {
    expect(VOICE_CAPS_MINUTES).toEqual({ free: 0, student: 90, semester: 90, pro: 180 });
    expect(PLANS.pro.voiceMinutesPerMonth).toBe(180);
    expect(PLANS.student.voiceMinutesPerMonth).toBe(90);
    expect(PLANS.semester.voiceMinutesPerMonth).toBe(90);
    expect(PLANS.free.voiceMinutesPerMonth).toBe(0);
  });

  it("formats prices for display", () => {
    expect(formatPriceUsd(PLANS.free.priceCents)).toBe("$0");
    expect(formatPriceUsd(PLANS.student.priceCents)).toBe("$9.99");
    expect(formatPriceUsd(PLANS.semester.priceCents)).toBe("$39.99");
    expect(formatPriceUsd(PLANS.pro.priceCents)).toBe("$19.99");
    expect(formatPriceUsd(-5)).toBe("$0");
    expect(formatPriceUsd(NaN)).toBe("$0");
  });

  it("semester pass is 4 months; monthly equivalent rounds to $10.00", () => {
    expect(SEMESTER_PASS_MONTHS).toBe(4);
    expect(semesterMonthlyEquivalentCents()).toBe(1000);
  });
});

describe("isStudentEmail", () => {
  it("accepts .edu addresses, including subdomains and plus addressing", () => {
    expect(isStudentEmail("jane@harvard.edu")).toBe(true);
    expect(isStudentEmail("jane@cs.harvard.edu")).toBe(true);
    expect(isStudentEmail("jane.doe+2027@ucf.edu")).toBe(true);
    expect(isStudentEmail("JANE@UCF.EDU")).toBe(true);
    expect(isStudentEmail("  jane@ucf.edu  ")).toBe(true);
  });

  it("accepts .edu.<cc> academic domains", () => {
    expect(isStudentEmail("jane@unimelb.edu.au")).toBe(true);
    expect(isStudentEmail("jane@usp.edu.br")).toBe(true);
    expect(isStudentEmail("jane@cs.unam.edu.mx")).toBe(true);
  });

  it("accepts .ac.<cc> academic domains", () => {
    expect(isStudentEmail("jane@ox.ac.uk")).toBe(true);
    expect(isStudentEmail("jane@cs.ox.ac.uk")).toBe(true);
    expect(isStudentEmail("jane@u-tokyo.ac.jp")).toBe(true);
    expect(isStudentEmail("jane@iitb.ac.in")).toBe(true);
  });

  it("rejects ordinary consumer and company domains", () => {
    expect(isStudentEmail("jane@gmail.com")).toBe(false);
    expect(isStudentEmail("jane@acmehealth.com")).toBe(false);
    expect(isStudentEmail("jane@example.org")).toBe(false);
    expect(isStudentEmail("jane@school.k12.fl.us")).toBe(false);
  });

  it("rejects academic labels that are not in suffix position", () => {
    expect(isStudentEmail("jane@harvard.edu.com")).toBe(false);
    expect(isStudentEmail("jane@fakeedu.com")).toBe(false);
    expect(isStudentEmail("jane@edu.example.com")).toBe(false);
    expect(isStudentEmail("jane@ac.uk.com")).toBe(false);
    expect(isStudentEmail("jane@notac.uk")).toBe(false);
    expect(isStudentEmail("jane@education.com")).toBe(false);
  });

  it("rejects bare academic suffixes with no institution", () => {
    expect(isStudentEmail("jane@edu")).toBe(false);
    expect(isStudentEmail("jane@edu.au")).toBe(false);
    expect(isStudentEmail("jane@ac.uk")).toBe(false);
  });

  it("rejects disposable-mail domains", () => {
    expect(isStudentEmail("jane@mailinator.com")).toBe(false);
    expect(isStudentEmail("jane@10minutemail.com")).toBe(false);
    expect(isStudentEmail("jane@yopmail.com")).toBe(false);
  });

  it("rejects malformed addresses", () => {
    for (const bad of [
      "",
      "not-an-email",
      "jane@",
      "@ucf.edu",
      "jane@@ucf.edu",
      "jane doe@ucf.edu",
      "jane@ucf..edu",
      ".jane@ucf.edu",
      "jane.@ucf.edu",
      "ja..ne@ucf.edu",
      "jane@-ucf.edu",
      "jane@ucf-.edu",
      "jane@ucf_edu.com",
      `${"a".repeat(65)}@ucf.edu`,
    ]) {
      expect(isStudentEmail(bad), bad).toBe(false);
    }
  });
});

describe("student verification cadence (quarterly = 92 days)", () => {
  const verifiedAt = new Date("2026-09-01T12:00:00.000Z");

  it("interval constant is 92 days", () => {
    expect(STUDENT_VERIFICATION_INTERVAL_DAYS).toBe(92);
  });

  it("nextVerificationDate is verifiedAt + 92 days", () => {
    expect(nextVerificationDate(verifiedAt)?.getTime()).toBe(
      verifiedAt.getTime() + 92 * DAY,
    );
    expect(nextVerificationDate("2026-09-01T12:00:00.000Z")?.toISOString()).toBe(
      "2026-12-02T12:00:00.000Z",
    );
    expect(nextVerificationDate(verifiedAt.getTime())?.getTime()).toBe(
      verifiedAt.getTime() + 92 * DAY,
    );
  });

  it("nextVerificationDate is null without a valid timestamp", () => {
    expect(nextVerificationDate(null)).toBeNull();
    expect(nextVerificationDate(undefined)).toBeNull();
    expect(nextVerificationDate("not a date")).toBeNull();
    expect(nextVerificationDate(new Date(NaN))).toBeNull();
  });

  it("is not due before the deadline and due at/after it", () => {
    const deadline = verifiedAt.getTime() + 92 * DAY;
    expect(studentVerificationDue(verifiedAt, verifiedAt)).toBe(false);
    expect(studentVerificationDue(verifiedAt, new Date(deadline - 1))).toBe(false);
    expect(studentVerificationDue(verifiedAt, new Date(deadline))).toBe(true);
    expect(studentVerificationDue(verifiedAt, new Date(deadline + DAY))).toBe(true);
  });

  it("is due when never verified or the timestamp is invalid", () => {
    const now = new Date("2026-12-12T00:00:00.000Z");
    expect(studentVerificationDue(null, now)).toBe(true);
    expect(studentVerificationDue(undefined, now)).toBe(true);
    expect(studentVerificationDue("garbage", now)).toBe(true);
  });

  it("is not due when verifiedAt is in the future (clock skew)", () => {
    const now = new Date("2026-12-12T00:00:00.000Z");
    expect(studentVerificationDue(new Date(now.getTime() + DAY), now)).toBe(false);
  });

  it("accepts ISO strings and epoch ms for both arguments", () => {
    expect(studentVerificationDue("2026-09-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z")).toBe(
      false,
    );
    expect(
      studentVerificationDue(Date.UTC(2026, 0, 1), Date.UTC(2026, 0, 1) + 92 * DAY),
    ).toBe(true);
  });
});

describe("voiceCapForPlan", () => {
  it("pro gets 180 regardless of student status", () => {
    expect(voiceCapForPlan("pro", false)).toBe(180);
    expect(voiceCapForPlan("pro", true)).toBe(180);
    expect(voiceCapForPlan("pro")).toBe(180);
  });

  it("verified student and semester plans get 90", () => {
    expect(voiceCapForPlan("student", true)).toBe(90);
    expect(voiceCapForPlan("semester", true)).toBe(90);
  });

  it("unverified/lapsed student plans get 0 until re-verified", () => {
    expect(voiceCapForPlan("student", false)).toBe(0);
    expect(voiceCapForPlan("semester", false)).toBe(0);
    expect(voiceCapForPlan("student")).toBe(0);
  });

  it("free and unknown plans get 0", () => {
    expect(voiceCapForPlan("free", true)).toBe(0);
    expect(voiceCapForPlan("enterprise", true)).toBe(0);
    expect(voiceCapForPlan(null, true)).toBe(0);
    expect(voiceCapForPlan(undefined, true)).toBe(0);
    expect(voiceCapForPlan("", true)).toBe(0);
  });
});

describe("voiceMinutesRemaining", () => {
  it("subtracts usage from the cap", () => {
    expect(voiceMinutesRemaining(180, 0)).toBe(180);
    expect(voiceMinutesRemaining(180, 45)).toBe(135);
    expect(voiceMinutesRemaining(90, 90)).toBe(0);
  });

  it("preserves fractional minutes (usage tracked in seconds)", () => {
    expect(voiceMinutesRemaining(90, 12.5)).toBe(77.5);
    expect(voiceMinutesRemaining(90, 89.99)).toBeCloseTo(0.01);
  });

  it("floors at 0 when usage exceeds the cap", () => {
    expect(voiceMinutesRemaining(90, 120)).toBe(0);
    expect(voiceMinutesRemaining(0, 10)).toBe(0);
    expect(voiceMinutesRemaining(90, Infinity)).toBe(0);
  });

  it("treats invalid inputs as 0 instead of NaN", () => {
    expect(voiceMinutesRemaining(NaN, 10)).toBe(0);
    expect(voiceMinutesRemaining(-90, 0)).toBe(0);
    expect(voiceMinutesRemaining(90, NaN)).toBe(90);
    expect(voiceMinutesRemaining(90, -10)).toBe(90);
  });

  it("hasVoiceMinutesRemaining mirrors the remaining check", () => {
    expect(hasVoiceMinutesRemaining(180, 179)).toBe(true);
    expect(hasVoiceMinutesRemaining(180, 180)).toBe(false);
    expect(hasVoiceMinutesRemaining(0, 0)).toBe(false);
  });
});

describe("semesterPassEnd / isSemesterPassActive", () => {
  it("adds 4 calendar months", () => {
    expect(semesterPassEnd("2026-09-01T00:00:00.000Z")?.toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
    expect(semesterPassEnd(new Date("2026-01-15T08:30:00.000Z"))?.toISOString()).toBe(
      "2026-05-15T08:30:00.000Z",
    );
  });

  it("crosses year boundaries", () => {
    expect(semesterPassEnd("2026-11-20T00:00:00.000Z")?.toISOString()).toBe(
      "2027-03-20T00:00:00.000Z",
    );
  });

  it("clamps the day to the target month's length", () => {
    // Oct 31 + 4 months -> Feb 28 (2027 is not a leap year).
    expect(semesterPassEnd("2026-10-31T00:00:00.000Z")?.toISOString()).toBe(
      "2027-02-28T00:00:00.000Z",
    );
    // Oct 31 + 4 months -> Feb 29 in a leap year.
    expect(semesterPassEnd("2027-10-31T00:00:00.000Z")?.toISOString()).toBe(
      "2028-02-29T00:00:00.000Z",
    );
    // Jan 31 + 4 months -> May 31 (no clamp needed).
    expect(semesterPassEnd("2026-01-31T00:00:00.000Z")?.toISOString()).toBe(
      "2026-05-31T00:00:00.000Z",
    );
  });

  it("preserves time of day in UTC", () => {
    expect(semesterPassEnd("2026-09-01T23:59:58.123Z")?.toISOString()).toBe(
      "2027-01-01T23:59:58.123Z",
    );
  });

  it("returns null for invalid input", () => {
    expect(semesterPassEnd(null)).toBeNull();
    expect(semesterPassEnd(undefined)).toBeNull();
    expect(semesterPassEnd("not a date")).toBeNull();
  });

  it("isSemesterPassActive is true inside [start, end) only", () => {
    const start = "2026-09-01T00:00:00.000Z";
    expect(isSemesterPassActive(start, "2026-08-31T23:59:59.000Z")).toBe(false);
    expect(isSemesterPassActive(start, start)).toBe(true);
    expect(isSemesterPassActive(start, "2026-12-25T00:00:00.000Z")).toBe(true);
    expect(isSemesterPassActive(start, "2027-01-01T00:00:00.000Z")).toBe(false);
    expect(isSemesterPassActive(start, "2027-02-01T00:00:00.000Z")).toBe(false);
    expect(isSemesterPassActive(null, start)).toBe(false);
  });
});
