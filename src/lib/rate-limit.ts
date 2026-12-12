/**
 * In-memory sliding-window rate limiter for server functions.
 * Per-instance only (limits multiply across instances, reset on cold
 * start) — documented reality until a shared store is wired. Sliding
 * window removes the 2x fixed-window boundary burst; map is pruned.
 */
const buckets = new Map<string, number[]>();
const MAX_BUCKETS = 10_000;

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  const cutoff = now - windowMs;
  let stamps = (buckets.get(key) ?? []).filter((t) => t > cutoff);
  if (stamps.length >= limit) {
    buckets.set(key, stamps);
    const retryAfterSeconds = Math.max(1, Math.ceil((stamps[0]! + windowMs - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  stamps = [...stamps, now];
  if (!buckets.has(key) && buckets.size >= MAX_BUCKETS) {
    for (const [k, v] of buckets) {
      if (!v.length || v[v.length - 1]! <= cutoff) buckets.delete(k);
      if (buckets.size < MAX_BUCKETS) break;
    }
  }
  buckets.set(key, stamps);
  return { allowed: true, retryAfterSeconds: 0 };
}

export function rateLimitError(retryAfterSeconds: number): Error {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return new Error(
    `Too many requests. Please try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`,
  );
}
