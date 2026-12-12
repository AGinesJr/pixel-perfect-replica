/**
 * Pricing / plan constants for Badgester (Workforce Prep), Tier 1 item
 * 1.16 (pricing + student plan) and the voice-minute caps.
 *
 * Pure constants and date/number helpers only — no checkout, no Stripe,
 * no network. These describe what the pricing page shows and what the
 * entitlement layer should grant; actually charging anyone is out of
 * scope here (no purchases are wired to these constants yet).
 */

export type PlanId = "free" | "student" | "semester" | "pro";

export type BillingPeriod = "free" | "month" | "semester";

export type PlanDefinition = {
  id: PlanId;
  /** Display name. The semester pass is a student plan paid up front. */
  name: string;
  /** Price in USD cents (0 for free). Cents avoid float money math. */
  priceCents: number;
  billingPeriod: BillingPeriod;
  /** Voice-interview minutes included per month. */
  voiceMinutesPerMonth: number;
  /** True when the plan requires a verified student email. */
  requiresStudentVerification: boolean;
};

/** Student re-verification cadence: quarterly, modelled as 92 days. */
export const STUDENT_VERIFICATION_INTERVAL_DAYS = 92;

/** Length of the student semester pass, in calendar months. */
export const SEMESTER_PASS_MONTHS = 4;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The plan catalogue. Prices: Free $0, Student $9.99/mo, Student Semester
 * Pass $39.99 for 4 months, Pro $19.99/mo. Voice caps: Pro 180 min/mo,
 * verified Student (monthly or semester) 90 min/mo, Free 0.
 */
export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: "free",
    name: "Free",
    priceCents: 0,
    billingPeriod: "free",
    voiceMinutesPerMonth: 0,
    requiresStudentVerification: false,
  },
  student: {
    id: "student",
    name: "Student",
    priceCents: 999,
    billingPeriod: "month",
    voiceMinutesPerMonth: 90,
    requiresStudentVerification: true,
  },
  semester: {
    id: "semester",
    name: "Student Semester Pass",
    priceCents: 3999,
    billingPeriod: "semester",
    voiceMinutesPerMonth: 90,
    requiresStudentVerification: true,
  },
  pro: {
    id: "pro",
    name: "Pro",
    priceCents: 1999,
    billingPeriod: "month",
    voiceMinutesPerMonth: 180,
    requiresStudentVerification: false,
  },
};

/** Voice-minute cap per plan, derived from {@link PLANS}. */
export const VOICE_CAPS_MINUTES: Record<PlanId, number> = {
  free: PLANS.free.voiceMinutesPerMonth,
  student: PLANS.student.voiceMinutesPerMonth,
  semester: PLANS.semester.voiceMinutesPerMonth,
  pro: PLANS.pro.voiceMinutesPerMonth,
};

/** "$19.99" / "$0" style display formatting for a cent amount. */
export function formatPriceUsd(priceCents: number): string {
  if (!Number.isFinite(priceCents) || priceCents <= 0) return "$0";
  return `$${(priceCents / 100).toFixed(2)}`;
}

/**
 * Effective monthly cost of the semester pass, in cents, rounded to the
 * nearest cent ($39.99 / 4 = $10.00/mo displayed, vs $9.99 monthly — the
 * pass buys freedom from monthly billing, not a discount).
 */
export function semesterMonthlyEquivalentCents(): number {
  return Math.round(PLANS.semester.priceCents / SEMESTER_PASS_MONTHS);
}

/* ------------------------------------------------------------------ */
/* Student email check                                                 */
/* ------------------------------------------------------------------ */

/**
 * Well-known disposable-mail domains. They can never satisfy the academic
 * suffix rules below, but are rejected explicitly so the intent is clear
 * and a future suffix change cannot quietly let them through.
 */
const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "10minutemail.com",
  "tempmail.com",
  "throwawaymail.com",
  "yopmail.com",
  "sharklasers.com",
  "getnada.com",
  "dispostable.com",
  "fakeinbox.com",
]);

function isValidEmailShape(email: string): { local: string; domain: string } | null {
  if (email.length > 254) return null;
  const parts = email.split("@");
  if (parts.length !== 2) return null;
  const [local, domain] = parts as [string, string];
  if (!local || local.length > 64) return null;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return null;
  if (!domain || domain.length > 253 || !domain.includes(".")) return null;
  const labels = domain.split(".");
  for (const label of labels) {
    if (!label || label.length > 63) return null;
    if (!/^[a-z0-9-]+$/.test(label)) return null;
    if (label.startsWith("-") || label.endsWith("-")) return null;
  }
  return { local, domain };
}

/**
 * True when the email's domain is an academic domain:
 * - `*.edu` (e.g. `harvard.edu`, `cs.harvard.edu`)
 * - `*.edu.<cc>` (e.g. `unimelb.edu.au`, `usp.edu.br`)
 * - `*.ac.<cc>` (e.g. `ox.ac.uk`, `u-tokyo.ac.jp`)
 *
 * The academic label must be in suffix position, so `harvard.edu.com`,
 * `fakeedu.com`, and `edu.example.com` do not count. This is a cheap
 * signal, not proof of enrolment — it pairs with quarterly
 * re-verification ({@link studentVerificationDue}), and anyone can lose
 * or keep an alumni address, so it should gate a discount, never access
 * to anything sensitive.
 */
export function isStudentEmail(email: string): boolean {
  if (typeof email !== "string") return false;
  const normalized = email.trim().toLowerCase();
  const parsed = isValidEmailShape(normalized);
  if (!parsed) return false;
  const { domain } = parsed;
  if (DISPOSABLE_DOMAINS.has(domain)) return false;
  const labels = domain.split(".");
  const last = labels[labels.length - 1] ?? "";
  const secondLast = labels[labels.length - 2] ?? "";
  // *.edu — need at least one institution label before .edu.
  if (last === "edu") return labels.length >= 2 && secondLast.length > 0;
  // *.edu.<cc> / *.ac.<cc> — need an institution label before edu/ac.
  if (/^[a-z]{2}$/.test(last) && (secondLast === "edu" || secondLast === "ac")) {
    return labels.length >= 3;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Verification + semester-pass dates                                  */
/* ------------------------------------------------------------------ */

/** Anything date-like the helpers accept: Date, ISO string, or epoch ms. */
export type DateInput = Date | string | number | null | undefined;

function toTime(input: DateInput): number | null {
  if (input == null) return null;
  const time = input instanceof Date ? input.getTime() : new Date(input).getTime();
  return Number.isFinite(time) ? time : null;
}

/**
 * When the next quarterly student re-verification falls due
 * (verifiedAt + 92 days), or null when there is no valid verification
 * timestamp to count from.
 */
export function nextVerificationDate(verifiedAt: DateInput): Date | null {
  const verified = toTime(verifiedAt);
  if (verified == null) return null;
  return new Date(verified + STUDENT_VERIFICATION_INTERVAL_DAYS * DAY_MS);
}

/**
 * True when student status needs re-verifying: never verified (or an
 * unparseable timestamp), or the quarterly deadline has been reached.
 * The deadline instant itself counts as due. A future `verifiedAt`
 * (clock skew) is not due.
 */
export function studentVerificationDue(
  verifiedAt: DateInput,
  now: DateInput = new Date(),
): boolean {
  const next = nextVerificationDate(verifiedAt);
  if (!next) return true;
  const nowTime = toTime(now) ?? Date.now();
  return nowTime >= next.getTime();
}

/**
 * End of a semester pass starting at `start`: +4 calendar months in UTC,
 * preserving the time of day and clamping the day to the target month's
 * length (Oct 31 + 4 months -> Feb 28/29). Null for invalid input.
 */
export function semesterPassEnd(start: DateInput): Date | null {
  const startTime = toTime(start);
  if (startTime == null) return null;
  const d = new Date(startTime);
  const targetMonth = d.getUTCMonth() + SEMESTER_PASS_MONTHS;
  const targetYear = d.getUTCFullYear() + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  const daysInTarget = new Date(Date.UTC(targetYear, month + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      targetYear,
      month,
      Math.min(d.getUTCDate(), daysInTarget),
      d.getUTCHours(),
      d.getUTCMinutes(),
      d.getUTCSeconds(),
      d.getUTCMilliseconds(),
    ),
  );
}

/** True when a semester pass starting at `start` is still active at `now`. */
export function isSemesterPassActive(
  start: DateInput,
  now: DateInput = new Date(),
): boolean {
  const startTime = toTime(start);
  const end = semesterPassEnd(start);
  if (startTime == null || !end) return false;
  const nowTime = toTime(now) ?? Date.now();
  return nowTime >= startTime && nowTime < end.getTime();
}

/* ------------------------------------------------------------------ */
/* Voice-minute caps                                                   */
/* ------------------------------------------------------------------ */

/**
 * Monthly voice-minute cap for a plan. Student plans only carry their
 * 90 minutes while student status is verified — an unverified or
 * lapsed-verification student gets 0 (same as Free) until they
 * re-verify. Pro is 180 regardless; Free and unknown plans are 0.
 */
export function voiceCapForPlan(
  plan: PlanId | string | null | undefined,
  studentVerified: boolean = false,
): number {
  switch (plan) {
    case "pro":
      return VOICE_CAPS_MINUTES.pro;
    case "student":
    case "semester":
      return studentVerified ? VOICE_CAPS_MINUTES.student : 0;
    case "free":
    default:
      return 0;
  }
}

/**
 * Minutes left this month: `cap - used`, floored at 0. Fractional
 * minutes are preserved (usage is usually tracked in seconds). Invalid
 * or negative inputs are treated as 0 rather than producing NaN or a
 * negative balance.
 */
export function voiceMinutesRemaining(cap: number, used: number): number {
  const safeCap = Number.isFinite(cap) && cap > 0 ? cap : 0;
  const safeUsed = Number.isFinite(used) && used > 0 ? used : used === Infinity ? Infinity : 0;
  return Math.max(0, safeCap - safeUsed);
}

/** True when at least some voice time remains under the cap. */
export function hasVoiceMinutesRemaining(cap: number, used: number): boolean {
  return voiceMinutesRemaining(cap, used) > 0;
}
