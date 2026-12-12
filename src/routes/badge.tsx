import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Award } from "lucide-react";
import { BadgeCard } from "@/components/BadgeCard";
import { BadgeShare } from "@/components/BadgeShare";
import {
  BADGE_INDUSTRY_THRESHOLD,
  badgeStatus,
  badgeVerifyUrl,
  computeBadgeScores,
  type BadgeRecord,
} from "@/lib/badge";
import { listMyBadges, publishBadge, revokeBadge, setBadgePublished } from "@/lib/badge-api";
import { jobs } from "@/lib/data";
import { useProgress } from "@/lib/progress";
import { getStoredSession, isSupabaseConfigured } from "@/lib/supabase";

export const Route = createFileRoute("/badge")({
  head: () => ({
    meta: [
      { title: "My Badge — Badgester" },
      {
        name: "description",
        content:
          "Publish your Badgester Workforce Readiness Badge: general score plus every industry score at or above the threshold, with a public verification page for recruiters.",
      },
    ],
  }),
  component: MyBadge,
});

const industryByJobId = new Map(jobs.map((job) => [job.id, job.industry]));

function MyBadge() {
  const { state, ready } = useProgress();
  const [badges, setBadges] = useState<BadgeRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [displayName, setDisplayName] = useState("");
  const signedIn = Boolean(getStoredSession());
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const scores = useMemo(
    () =>
      computeBadgeScores(
        state.applications,
        (application) =>
          application.jobSnapshot?.industry ?? industryByJobId.get(application.jobId),
      ),
    [state.applications],
  );

  useEffect(() => {
    if (state.name && !displayName) setDisplayName(state.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.name]);

  useEffect(() => {
    let active = true;
    if (!signedIn || !isSupabaseConfigured) {
      setLoaded(true);
      return;
    }
    listMyBadges()
      .then((rows) => {
        if (active) setBadges(rows);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Your badges could not be loaded.");
        }
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [signedIn]);

  async function act(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy("");
    }
  }

  const current = badges[0];
  const currentStatus = current ? badgeStatus(current) : null;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:py-10">
      <header>
        <p className="flex items-center gap-2 text-sm font-semibold text-primary">
          <Award className="h-4 w-4" aria-hidden /> Your badge
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">
          Badgester Workforce Readiness Badge
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          One badge: your general score on top, plus <strong>every</strong> industry score at or
          above {BADGE_INDUSTRY_THRESHOLD}/100 underneath — so a recruiter sees the industry score
          that matters for their role. Scores come from your practice applications and mock
          interviews. Badges are valid for 12 months and can be unpublished or revoked at any time.
        </p>
      </header>

      {error ? (
        <p
          role="alert"
          className="mt-6 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm"
        >
          {error}
        </p>
      ) : null}

      <div className="mt-8">
        <BadgeCard
          displayName={current?.displayName || displayName || state.name}
          generalScore={current?.generalScore ?? scores.generalScore}
          industryScores={current?.industryScores ?? scores.industryScores}
          threshold={current?.threshold ?? BADGE_INDUSTRY_THRESHOLD}
          {...(current ? { badge: current } : {})}
        />
      </div>

      {!ready || !loaded ? (
        <p className="mt-6 text-sm text-muted-foreground">Loading your scores…</p>
      ) : current ? (
        <div className="mt-8 space-y-6">
          <section className="rounded-2xl border p-5">
            <h2 className="font-semibold">
              {currentStatus === "revoked"
                ? "This badge is revoked"
                : currentStatus === "expired"
                  ? "This badge has expired"
                  : current.isPublished
                    ? "Your badge is published"
                    : "Your badge is unpublished"}
            </h2>
            <p className="mt-1 break-all text-sm text-muted-foreground">
              Verification page:{" "}
              <a className="underline" href={`/verify/${current.slug}`}>
                {badgeVerifyUrl(current.slug, origin)}
              </a>
              {current.isPublished
                ? " — anyone with this link can verify your scores. It is not listed anywhere public."
                : " — it will not answer until you publish again."}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {currentStatus !== "revoked" ? (
                <button
                  type="button"
                  disabled={busy !== ""}
                  className="inline-flex min-h-11 items-center rounded-lg border border-input px-4 text-sm font-medium hover:bg-accent disabled:opacity-60"
                  onClick={() =>
                    void act("publish-toggle", async () => {
                      const updated = await setBadgePublished(current.id, !current.isPublished);
                      setBadges((rows) =>
                        rows.map((row) => (row.id === updated.id ? updated : row)),
                      );
                    })
                  }
                >
                  {current.isPublished ? "Unpublish" : "Publish again"}
                </button>
              ) : null}
              {scores.eligible ? (
                <button
                  type="button"
                  disabled={busy !== ""}
                  className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:brightness-105 disabled:opacity-60"
                  onClick={() =>
                    void act("republish", async () => {
                      const fresh = await publishBadge({
                        scores,
                        displayName: displayName || state.name,
                      });
                      setBadges((rows) => [fresh, ...rows]);
                    })
                  }
                >
                  Publish updated badge from current scores
                </button>
              ) : null}
              {currentStatus !== "revoked" ? (
                <button
                  type="button"
                  disabled={busy !== ""}
                  className="inline-flex min-h-11 items-center rounded-lg border border-destructive/50 px-4 text-sm font-medium text-destructive hover:bg-destructive/10 disabled:opacity-60"
                  onClick={() => {
                    if (
                      !window.confirm(
                        "Revoke this badge permanently? The verification page will show REVOKED and this cannot be undone.",
                      )
                    ) {
                      return;
                    }
                    void act("revoke", async () => {
                      const updated = await revokeBadge(current.id);
                      setBadges((rows) =>
                        rows.map((row) => (row.id === updated.id ? updated : row)),
                      );
                    });
                  }}
                >
                  Revoke permanently
                </button>
              ) : null}
            </div>
            {badges.length > 1 ? (
              <p className="mt-3 text-xs text-muted-foreground">
                You have {badges.length} badges; the newest is shown. Older verification links keep
                working until they expire or are revoked.
              </p>
            ) : null}
          </section>
          {current.isPublished && currentStatus !== "revoked" ? (
            <BadgeShare badge={current} verifyUrl={badgeVerifyUrl(current.slug, origin)} />
          ) : null}
        </div>
      ) : (
        <section className="mt-8 rounded-2xl border p-5">
          {scores.scoredAttempts === 0 ? (
            <>
              <h2 className="font-semibold">No scores yet</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Complete a scored practice application or mock interview first — your badge is built
                from those scores.
              </p>
              <Link
                to="/jobs"
                className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:brightness-105"
              >
                Find a practice role
              </Link>
            </>
          ) : !scores.eligible ? (
            <>
              <h2 className="font-semibold">Not badge-ready yet</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Your general score is {scores.generalScore}/100. A badge publishes once at least one
                industry reaches {BADGE_INDUSTRY_THRESHOLD}/100
                {scores.allIndustryScores.length
                  ? ` — closest so far: ${scores.allIndustryScores
                      .map((entry) => `${entry.industry} ${entry.score}`)
                      .join(", ")}.`
                  : "."}{" "}
                Keep practicing; re-scores update these numbers.
              </p>
            </>
          ) : (
            <>
              <h2 className="font-semibold">You&apos;re badge-ready</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Publishing creates your verification page and LinkedIn fields. Your name and scores
                on the badge will be visible to anyone with the link.
              </p>
              <label className="mt-4 block text-sm font-medium">
                Name on the badge
                <input
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  maxLength={160}
                  className="mt-1 block min-h-11 w-full rounded-lg border border-input bg-background px-3"
                  placeholder="Your full name"
                />
              </label>
              {!signedIn ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  <Link to="/account" className="font-semibold underline">
                    Sign in
                  </Link>{" "}
                  to publish — the badge is tied to your account so only you can unpublish or revoke
                  it.
                </p>
              ) : !isSupabaseConfigured ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  Badge publishing is not switched on in this deployment yet.
                </p>
              ) : (
                <button
                  type="button"
                  disabled={busy !== ""}
                  className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:brightness-105 disabled:opacity-60"
                  onClick={() =>
                    void act("publish", async () => {
                      const fresh = await publishBadge({ scores, displayName });
                      setBadges([fresh]);
                    })
                  }
                >
                  {busy === "publish" ? "Publishing…" : "Publish my badge"}
                </button>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
