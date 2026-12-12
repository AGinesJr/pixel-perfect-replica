import { useMemo, useState } from "react";
import { CalendarRange, Download, Share2 } from "lucide-react";
import { downloadBytes } from "@/lib/badge-canvas";
import type { ProgressState } from "@/lib/progress";
import { renderRecapPng, weeklyRecap } from "@/lib/weekly-recap";

/**
 * Weekly recap card (Tier 3): the progress story from real recorded
 * activity (local + cloud merged state), with a shareable stats-only
 * image. No name or employer details ever leave in the image.
 */
export function WeeklyRecapCard({ state }: { state: ProgressState }) {
  const recap = useMemo(() => weeklyRecap(state), [state]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shared, setShared] = useState("");

  async function shareImage() {
    setBusy(true);
    setError("");
    setShared("");
    try {
      const bytes = await renderRecapPng(recap);
      const filename = `badgester-weekly-recap-${recap.endDay}.png`;
      const file = new File([bytes as BlobPart], filename, { type: "image/png" });
      const nav = navigator as Navigator & {
        canShare?: (data: { files: File[] }) => boolean;
        share?: (data: { files: File[]; title: string; text: string }) => Promise<void>;
      };
      if (nav.canShare?.({ files: [file] }) && nav.share) {
        await nav.share({
          files: [file],
          title: "My Badgester weekly recap",
          text: recap.headline,
        });
        setShared("Shared.");
      } else {
        downloadBytes(bytes, filename, "image/png");
        setShared("Recap image downloaded — post it anywhere.");
      }
    } catch (e) {
      // User cancelling the share sheet is not an error worth shouting.
      if (e instanceof Error && e.name === "AbortError") return;
      setError("Could not create the recap image in this browser.");
    } finally {
      setBusy(false);
    }
  }

  const stats: { label: string; value: string }[] = [
    { label: "Applications practiced", value: String(recap.applicationsPracticed) },
    { label: "Tracker moves", value: String(recap.trackerTouched) },
    {
      label: recap.scoreDelta === null ? "Latest score" : "Score change",
      value:
        recap.scoreDelta === null
          ? recap.latestScore === null
            ? "—"
            : `${recap.latestScore}/100`
          : `${recap.scoreDelta >= 0 ? "+" : ""}${recap.scoreDelta}`,
    },
    { label: "Day streak", value: String(recap.streakCurrent) },
    { label: "XP this week", value: `+${recap.xpEarned}` },
  ];

  return (
    <article className="rounded-2xl border border-border bg-card p-5" aria-label="Weekly recap">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <CalendarRange className="h-5 w-5 text-primary" aria-hidden="true" />
        Your week in progress
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {recap.startDay} → {recap.endDay} · from your recorded activity on this account
      </p>
      <p className="mt-3 text-lg font-bold">{recap.headline}</p>
      {recap.lines.length > 0 ? (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-muted-foreground">
          {recap.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Nothing recorded in the last 7 days. That is fine — progress never resets, and one small
          rep today starts a new story.
        </p>
      )}

      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-lg border bg-background p-3 text-center">
            <dd className="metric-value font-display text-2xl font-bold">{stat.value}</dd>
            <dt className="mt-1 text-[11px] leading-4 text-muted-foreground">{stat.label}</dt>
          </div>
        ))}
      </dl>

      {recap.trackerByStage.length > 0 && (
        <p className="mt-3 flex flex-wrap gap-1.5 text-xs text-muted-foreground">
          <span className="font-semibold">Tracker now:</span>
          {recap.trackerByStage.map(({ stage, count }) => (
            <span key={stage} className="rounded-full bg-muted px-2 py-0.5">
              {stage} {count}
            </span>
          ))}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void shareImage()}
          disabled={busy}
          className="inline-flex h-10 items-center gap-2 rounded-md border px-4 text-sm font-semibold hover:bg-muted disabled:opacity-60"
        >
          {busy ? (
            "Rendering…"
          ) : (
            <>
              <Share2 className="h-4 w-4" aria-hidden="true" /> Share recap image
              <Download className="h-4 w-4" aria-hidden="true" />
            </>
          )}
        </button>
        <span className="text-xs text-muted-foreground">
          Stats only — no name, resume, or employer details in the image.
        </span>
      </div>
      {shared && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {shared}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </article>
  );
}
