import {
  BADGE_DISCLAIMER,
  BADGE_ISSUER_NAME,
  BADGE_NAME,
  badgeStatus,
  formatBadgeDate,
  type BadgeRecord,
  type IndustryScore,
} from "@/lib/badge";

/** Shared badge visual: general score on top, every strong industry under it. */
export function BadgeCard({
  displayName,
  generalScore,
  industryScores,
  threshold,
  badge,
}: {
  displayName?: string;
  generalScore: number;
  industryScores: IndustryScore[];
  threshold: number;
  badge?: BadgeRecord;
}) {
  const status = badge ? badgeStatus(badge) : null;
  return (
    <section
      aria-label={BADGE_NAME}
      className="overflow-hidden rounded-2xl border border-cyan-400/30 bg-[#0B1220] text-white shadow-lg"
    >
      <div className="flex flex-col gap-6 p-6 sm:flex-row sm:items-center sm:p-8">
        <div className="flex shrink-0 flex-col items-center">
          <div className="flex h-36 w-36 flex-col items-center justify-center rounded-full border-4 border-lime-300">
            <span className="metric-value text-5xl font-bold">{generalScore}</span>
            <span className="text-xs text-slate-300">general score / 100</span>
          </div>
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-cyan-300">{BADGE_ISSUER_NAME}</p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight">Workforce Readiness Badge</h2>
          {displayName ? <p className="mt-1 text-lg text-slate-200">{displayName}</p> : null}
          <p className="mt-4 text-sm font-semibold text-lime-300">
            Industry scores at or above {threshold}:
          </p>
          {industryScores.length ? (
            <ul className="mt-2 space-y-1">
              {industryScores.map((entry) => (
                <li key={entry.industry} className="flex items-baseline gap-2">
                  <span>{entry.industry}</span>
                  <span className="metric-value font-bold">{entry.score}/100</span>
                  <span className="text-xs text-slate-400">
                    ({entry.attempts} scored {entry.attempts === 1 ? "attempt" : "attempts"})
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-slate-300">No industry has reached {threshold} yet.</p>
          )}
          {badge ? (
            <p className="mt-4 text-sm text-slate-300">
              Issued {formatBadgeDate(badge.issuedAt)} · Expires {formatBadgeDate(badge.expiresAt)}
              {status === "revoked" ? (
                <span className="ml-2 font-bold text-red-300">REVOKED</span>
              ) : status === "expired" ? (
                <span className="ml-2 font-bold text-amber-300">EXPIRED</span>
              ) : status === "active" ? (
                <span className="ml-2 font-bold text-lime-300">VALID</span>
              ) : status === "unpublished" ? (
                <span className="ml-2 font-bold text-slate-300">UNPUBLISHED</span>
              ) : null}
            </p>
          ) : null}
        </div>
      </div>
      <p className="border-t border-white/10 px-6 py-4 text-xs leading-5 text-slate-400 sm:px-8">
        {BADGE_DISCLAIMER}
      </p>
    </section>
  );
}
