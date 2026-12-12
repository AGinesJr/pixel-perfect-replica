import { useEffect, useState } from "react";
import { CELEBRATE_EVENT } from "@/lib/celebrate";

const COLORS = ["#24D7E8", "#A5E65A", "#FBBF58", "#7AA8FF", "#C4A7FF"];

/** Deterministic pseudo-random pieces so SSR/hydration never disagree. */
const PIECES = Array.from({ length: 36 }, (_, i) => {
  const seed = Math.sin(i * 127.1) * 43758.5453;
  const rand = seed - Math.floor(seed);
  const seed2 = Math.sin(i * 311.7) * 12543.123;
  const rand2 = seed2 - Math.floor(seed2);
  return {
    left: `${(rand * 100).toFixed(2)}%`,
    delay: `${(rand2 * 0.35).toFixed(2)}s`,
    duration: `${(1.6 + rand * 1.1).toFixed(2)}s`,
    color: COLORS[i % COLORS.length]!,
    rotate: `${Math.round(rand2 * 540 - 270)}deg`,
    round: i % 3 === 0,
  };
});

/**
 * Confetti-lite: a short CSS burst on level-up / quest / milestone.
 * Mounted once in the root; bursts only when celebrate() asks.
 */
export function CelebrationLayer() {
  const [burst, setBurst] = useState(0);
  useEffect(() => {
    const onCelebrate = () => setBurst((b) => b + 1);
    window.addEventListener(CELEBRATE_EVENT, onCelebrate);
    return () => window.removeEventListener(CELEBRATE_EVENT, onCelebrate);
  }, []);
  useEffect(() => {
    if (!burst) return;
    const timer = setTimeout(() => setBurst(0), 3200);
    return () => clearTimeout(timer);
  }, [burst]);
  if (!burst) return null;
  return (
    <div key={burst} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[90] overflow-hidden">
      {PIECES.map((piece, i) => (
        <span
          key={i}
          className="wp-confetti-piece"
          style={{
            left: piece.left,
            backgroundColor: piece.color,
            borderRadius: piece.round ? "9999px" : "2px",
            animationDelay: piece.delay,
            animationDuration: piece.duration,
            ["--wp-confetti-rotate" as string]: piece.rotate,
          }}
        />
      ))}
    </div>
  );
}

/** Inline burst for a fresh score result (interview invitation / jump). */
export function ScoreCelebration() {
  const [show, setShow] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setShow(false), 3200);
    return () => clearTimeout(timer);
  }, []);
  if (!show) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[90] overflow-hidden">
      {PIECES.map((piece, i) => (
        <span
          key={i}
          className="wp-confetti-piece"
          style={{
            left: piece.left,
            backgroundColor: piece.color,
            borderRadius: piece.round ? "9999px" : "2px",
            animationDelay: piece.delay,
            animationDuration: piece.duration,
            ["--wp-confetti-rotate" as string]: piece.rotate,
          }}
        />
      ))}
    </div>
  );
}
