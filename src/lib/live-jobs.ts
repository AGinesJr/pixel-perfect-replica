/** Pure helpers for live job cards (unit-tested). */

export type LiveJobSource = "Adzuna" | "JSearch" | "Himalayas" | "USAJOBS";

/**
 * Badge for a live listing. Only the federal source is badged
 * "Federal government" — a non-remote Adzuna/JSearch job is simply on-site.
 */
export function liveJobBadge(job: {
  source?: LiveJobSource | string | undefined;
  isRemote?: boolean | undefined;
}): string {
  if (job.isRemote) return "Remote · US eligible";
  if (job.source === "USAJOBS") return "Federal government";
  return "On-site / hybrid";
}

export function hasNextPage(input: {
  page: number;
  jobCount: number;
  hasMore?: boolean | undefined;
  loading?: boolean | undefined;
}): boolean {
  if (input.loading) return false;
  if (input.jobCount === 0) return false;
  if (input.page >= 20) return false;
  return Boolean(input.hasMore);
}
