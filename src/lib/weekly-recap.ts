/**
 * Weekly recap (Tier 3): a progress story built only from the user's
 * real recorded activity — applications practiced, tracker entries
 * touched, score movement, XP, quests, daily reps, and streak. State
 * comes from useProgress, which is already the local+cloud merge, so
 * the recap reflects both. Nothing is estimated or backfilled: a quiet
 * week reads as a quiet week, with one small next step.
 */
import { dayKey, streakFor } from "./gamification";
import { engagementOf, type ProgressState } from "./progress";

export type WeeklyRecap = {
  /** Inclusive window, local days. */
  startDay: string;
  endDay: string;
  applicationsPracticed: number;
  /** Tracker entries created or moved (updatedAt in window). */
  trackerTouched: number;
  trackerByStage: { stage: string; count: number }[];
  /** Latest score minus the score before it; null when not knowable. */
  scoreDelta: number | null;
  latestScore: number | null;
  xpEarned: number;
  questsDone: number;
  dailyReps: number;
  activeDays: number;
  streakCurrent: number;
  streakBest: number;
  /** One-line story, honest at every activity level. */
  headline: string;
  lines: string[];
};

function inWindow(iso: string, startMs: number, endMs: number): boolean {
  const t = Date.parse(iso);
  return Number.isFinite(t) && t >= startMs && t <= endMs;
}

export function weeklyRecap(state: ProgressState, now: Date = new Date()): WeeklyRecap {
  const endMs = now.getTime();
  // Last 7 local calendar days, today included — one window definition
  // for timestamps and day-keyed records alike.
  const startDate = new Date(now);
  startDate.setHours(0, 0, 0, 0);
  startDate.setDate(startDate.getDate() - 6);
  const startMs = startDate.getTime();
  const eng = engagementOf(state);
  const today = dayKey(now);
  const streak = streakFor(eng.activityDays, today);

  const applicationsPracticed = state.applications.filter((a) =>
    inWindow(a.submittedAt, startMs, endMs),
  ).length;

  const touched = state.tracker.filter((t) => inWindow(t.updatedAt, startMs, endMs));
  const stageCounts = new Map<string, number>();
  for (const entry of state.tracker) {
    stageCounts.set(entry.stage, (stageCounts.get(entry.stage) ?? 0) + 1);
  }
  const trackerByStage = [...stageCounts.entries()]
    .map(([stage, count]) => ({ stage, count }))
    .sort((a, b) => b.count - a.count);

  // Score movement: latest evaluation in the window vs the one before it
  // (whenever that was). No second score, no invented delta.
  const scored = state.applications
    .filter((a) => a.evaluation)
    .map((a) => ({ at: Date.parse(a.submittedAt), score: a.evaluation!.score }))
    .filter((a) => Number.isFinite(a.at))
    .sort((a, b) => a.at - b.at);
  const latestInWindow = [...scored].reverse().find((a) => a.at >= startMs && a.at <= endMs);
  let scoreDelta: number | null = null;
  let latestScore: number | null = null;
  if (latestInWindow) {
    latestScore = latestInWindow.score;
    const index = scored.indexOf(latestInWindow);
    if (index > 0) scoreDelta = latestInWindow.score - scored[index - 1]!.score;
  }

  const xpEarned = eng.xpEvents
    .filter((e) => !e.derived && inWindow(e.at, startMs, endMs))
    .reduce((sum, e) => sum + e.xp, 0);
  const startDay = dayKey(new Date(startMs));
  const questsDone = eng.questCompletions.filter(
    (q) => q.date >= startDay && q.date <= today,
  ).length;
  const dailyReps = eng.dailyReps.filter((r) => r.date >= startDay && r.date <= today).length;
  const activeDays = eng.activityDays.filter((d) => d >= startDay && d <= today).length;

  const lines: string[] = [];
  if (applicationsPracticed > 0) {
    lines.push(
      `You practiced ${applicationsPracticed} application${applicationsPracticed === 1 ? "" : "s"} this week.`,
    );
  }
  if (touched.length > 0) {
    lines.push(
      `${touched.length} tracked application${touched.length === 1 ? "" : "s"} moved or added.`,
    );
  }
  if (scoreDelta !== null && scoreDelta > 0) {
    lines.push(
      `Your latest score is up ${scoreDelta} point${scoreDelta === 1 ? "" : "s"} (now ${latestScore}/100).`,
    );
  } else if (scoreDelta !== null && scoreDelta < 0) {
    lines.push(
      `Your latest score dipped ${Math.abs(scoreDelta)} points (now ${latestScore}/100) — the gaps list is your fix-it plan.`,
    );
  } else if (latestScore !== null) {
    lines.push(`Latest practice score: ${latestScore}/100.`);
  }
  if (dailyReps > 0) {
    lines.push(`${dailyReps} daily rep${dailyReps === 1 ? "" : "s"} answered.`);
  }
  if (questsDone > 0) {
    lines.push(`${questsDone} daily quest${questsDone === 1 ? "" : "s"} completed.`);
  }
  if (xpEarned > 0) lines.push(`+${xpEarned} XP earned.`);
  if (streak.current > 0) {
    lines.push(`${streak.current}-day streak going (best ${streak.best}).`);
  }

  const headline =
    lines.length === 0
      ? "A quiet week — one 60-second rep restarts the story."
      : activeDays >= 5
        ? "A strong week of showing up."
        : applicationsPracticed + touched.length >= 3
          ? "Real momentum this week."
          : "Progress, banked.";

  return {
    startDay,
    endDay: today,
    applicationsPracticed,
    trackerTouched: touched.length,
    trackerByStage,
    scoreDelta,
    latestScore,
    xpEarned,
    questsDone,
    dailyReps,
    activeDays,
    streakCurrent: streak.current,
    streakBest: streak.best,
    headline,
    lines,
  };
}

/**
 * Shareable recap image (1200×630 canvas, same identity palette as the
 * badge card). Stats only — no name, email, resume, or employer names —
 * so it is safe to post anywhere. Browser-only; caller guards support.
 */
export async function renderRecapPng(recap: WeeklyRecap): Promise<Uint8Array> {
  const width = 1200;
  const height = 630;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser.");

  ctx.fillStyle = "#0B1220";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#24D7E8";
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, width - 48, height - 48);

  ctx.textAlign = "left";
  ctx.fillStyle = "#24D7E8";
  ctx.font = "600 30px Inter, sans-serif";
  ctx.fillText("BADGESTER · WEEKLY RECAP", 64, 96);
  ctx.fillStyle = "#9FB3C8";
  ctx.font = "500 26px Inter, sans-serif";
  ctx.fillText(`${recap.startDay} → ${recap.endDay}`, 64, 138);

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "700 52px 'Space Grotesk', Inter, sans-serif";
  wrapText(ctx, recap.headline, 64, 220, width - 128, 60);

  const stats: [string, string][] = [
    [String(recap.applicationsPracticed), "applications practiced"],
    [String(recap.trackerTouched), "tracker moves"],
    [
      recap.scoreDelta === null
        ? recap.latestScore === null
          ? "—"
          : `${recap.latestScore}/100`
        : `${recap.scoreDelta >= 0 ? "+" : ""}${recap.scoreDelta}`,
      recap.scoreDelta === null ? "latest score" : "score change",
    ],
    [`${recap.streakCurrent}d`, "streak"],
    [`+${recap.xpEarned}`, "XP this week"],
  ];
  const colWidth = (width - 128) / stats.length;
  stats.forEach(([value, label], index) => {
    const x = 64 + index * colWidth;
    ctx.fillStyle = "#A5E65A";
    ctx.font = "700 56px 'Space Grotesk', Inter, sans-serif";
    ctx.fillText(value, x, 430);
    ctx.fillStyle = "#9FB3C8";
    ctx.font = "500 22px Inter, sans-serif";
    wrapText(ctx, label, x, 468, colWidth - 16, 28);
  });

  ctx.fillStyle = "#9FB3C8";
  ctx.font = "400 24px Inter, sans-serif";
  ctx.fillText("Practice progress, not a hiring promise. Progress never resets.", 64, height - 56);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not render the recap image.");
  return new Uint8Array(await blob.arrayBuffer());
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
): void {
  const words = text.split(/\s+/);
  let line = "";
  let cursorY = y;
  for (const word of words) {
    const trial = line ? `${line} ${word}` : word;
    if (ctx.measureText(trial).width > maxWidth && line) {
      ctx.fillText(line, x, cursorY);
      line = word;
      cursorY += lineHeight;
    } else {
      line = trial;
    }
  }
  if (line) ctx.fillText(line, x, cursorY);
}
