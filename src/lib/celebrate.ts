import { toast } from "sonner";

/**
 * Reward moments (Tier 2): sonner toast + confetti-lite burst.
 * No new dependencies; the burst is CSS pieces rendered by
 * <CelebrationLayer/> listening for this event. Reduced-motion users
 * get the toast only (CSS disables the animation).
 */
export const CELEBRATE_EVENT = "wp-celebrate";

export function celebrate(opts: {
  title: string;
  description?: string;
  confetti?: boolean;
}): void {
  if (typeof window === "undefined") return;
  // Defer past the synchronous progress write that triggered the award,
  // so the toast never announces XP that failed to persist.
  queueMicrotask(() => {
    toast.success(opts.title, {
      ...(opts.description ? { description: opts.description } : {}),
      duration: 4200,
    });
    if (opts.confetti) {
      window.dispatchEvent(new CustomEvent(CELEBRATE_EVENT));
    }
  });
}

export function celebrateXp(opts: {
  xp: number;
  label: string;
  questTitle?: string | null;
  levelUp?: number | null;
  newAchievements?: string[];
}): void {
  const parts: string[] = [];
  if (opts.questTitle) parts.push(`Daily quest complete: ${opts.questTitle}`);
  if (opts.levelUp) parts.push(`Level ${opts.levelUp} reached`);
  for (const name of opts.newAchievements ?? []) parts.push(`Milestone unlocked: ${name}`);
  celebrate({
    title: opts.xp > 0 ? `+${opts.xp} XP — ${opts.label}` : opts.label,
    ...(parts.length ? { description: parts.join(" · ") } : {}),
    confetti: Boolean(opts.levelUp || opts.questTitle || (opts.newAchievements?.length ?? 0) > 0),
  });
}
