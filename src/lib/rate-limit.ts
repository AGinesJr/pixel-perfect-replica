/**
 * Minimal in-memory fixed-window rate limiter for server functions.
 * Per-instance only: good enough to stop casual abuse of paid AI calls
 * until a shared store (Supabase/Redis) is wired up.
 */
type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (bucket.count >= limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  bucket.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}

export function rateLimitError(retryAfterSeconds: number): Error {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return new Error(
    `Too many requests. Please try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`,
  );
}
