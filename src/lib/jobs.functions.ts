import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { checkRateLimit, rateLimitError } from "./rate-limit";
import { verifiedUser } from "./entitlement.server";

type Job = {
  guid?: string; title?: string; companyName?: string; companyLogo?: string | null;
  excerpt?: string; description?: string; applicationLink?: string; pubDate?: string | number;
  employmentType?: string; minSalary?: number | null; maxSalary?: number | null; salaryPeriod?: string;
  currency?: string; categories?: string[]; parentCategories?: string[]; locationRestrictions?: string[];
  timezoneRestrictions?: string[]; location?: string; source?: "Adzuna" | "JSearch" | "Himalayas" | "USAJOBS"; isRemote?: boolean;
};
type HimalayasResponse = { jobs?: Job[]; data?: Job[]; totalCount?: number };
type USAJobsDescriptor = {
  PositionID?: string; PositionTitle?: string; PositionURI?: string; ApplyURI?: string[];
  OrganizationName?: string; DepartmentName?: string;
  PositionLocation?: Array<{ LocationName?: string; CityName?: string; CountrySubDivisionCode?: string }>;
  PublicationStartDate?: string;
  PositionRemuneration?: Array<{ MinimumRange?: string; MaximumRange?: string; RateIntervalCode?: string }>;
  PositionFormattedDescription?: Array<{ Label?: string; Content?: string }>;
  UserArea?: { Details?: { JobSummary?: string; MajorDuties?: string; Requirements?: string } };
};
type USAJobsResponse = { SearchResult?: { SearchResultCountAll?: number; SearchResultItems?: Array<{ MatchedObjectDescriptor?: USAJobsDescriptor }> } };
type SearchResult = { jobs: Job[]; totalCount: number; expiresAt: number; locationSearchAvailable: boolean; sources: string[]; hasMore: boolean };

const cache = new Map<string, SearchResult>();
const CACHE_MS = 30 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
const searchInput = z.object({
  query: z.string().trim().max(120).default(""),
  city: z.string().trim().max(80).default(""),
  state: z.string().trim().max(40).default(""),
  zip: z.string().trim().max(10).regex(/^$|^\d{5}(-\d{4})?$/).default(""),
  radius: z.number().int().min(5).max(100).default(25),
  seniority: z.enum(["", "Entry-level", "Mid-level", "Senior", "Manager", "Director", "Executive"]).default(""),
  employmentType: z.enum(["", "Full Time", "Part Time", "Contractor", "Temporary", "Intern", "Volunteer", "Other"]).default(""),
  page: z.number().int().min(1).max(20).default(1),
  // Federal listings are opt-in: they muddy the board for most seekers.
  includeFederal: z.boolean().default(false),
  accessToken: z.string().max(4096).optional(),
});

function formatUSAJobs(job: USAJobsDescriptor): Job | null {
  const title = job.PositionTitle?.trim();
  const applicationLink = job.ApplyURI?.[0] || job.PositionURI;
  if (!title || !applicationLink) return null;
  const locations = (job.PositionLocation || []).map((item) =>
    [item.CityName, item.CountrySubDivisionCode].filter(Boolean).join(", ") || item.LocationName
  ).filter(Boolean);
  const remuneration = job.PositionRemuneration?.[0];
  const minSalary = remuneration?.MinimumRange ? Number(remuneration.MinimumRange) : null;
  const maxSalary = remuneration?.MaximumRange ? Number(remuneration.MaximumRange) : null;
  const summary = job.UserArea?.Details?.JobSummary || job.UserArea?.Details?.MajorDuties ||
    job.PositionFormattedDescription?.find((item) => item.Label?.toLowerCase().includes("summary"))?.Content;
  return {
    guid: "usajobs-" + (job.PositionID || applicationLink), title,
    companyName: job.OrganizationName || job.DepartmentName || "U.S. Federal Government",
    ...(summary ? { excerpt: summary.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 900) } : {}),
    applicationLink, ...(job.PublicationStartDate ? { pubDate: job.PublicationStartDate } : {}),
    minSalary: minSalary != null && Number.isFinite(minSalary) ? minSalary : null,
    maxSalary: maxSalary != null && Number.isFinite(maxSalary) ? maxSalary : null,
    ...(remuneration?.RateIntervalCode ? { salaryPeriod: remuneration.RateIntervalCode.toLowerCase() === "pa" ? "annual" : remuneration.RateIntervalCode } : {}),
    currency: "USD", categories: ["Federal government"], location: locations.join(" · ") || "Location listed on USAJOBS",
    source: "USAJOBS", isRemote: false,
  };
}

async function fetchHimalayas(data: z.infer<typeof searchInput>): Promise<{ jobs: Job[]; totalCount: number }> {
  const url = new URL("https://himalayas.app/jobs/api/search");
  url.searchParams.set("country", "US");
  url.searchParams.set("sort", data.query ? "relevant" : "recent");
  url.searchParams.set("page", String(data.page));
  if (data.query) url.searchParams.set("q", data.query);
  if (data.seniority) url.searchParams.set("seniority", data.seniority);
  if (data.employmentType) url.searchParams.set("employment_type", data.employmentType);
  const response = await fetch(url.toString(), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(response.status === 429 ? "Himalayas rate limit reached" : "Himalayas unavailable");
  const payload = (await response.json()) as HimalayasResponse | Job[];
  const jobs = Array.isArray(payload) ? payload : Array.isArray(payload.jobs) ? payload.jobs : Array.isArray(payload.data) ? payload.data : [];
  return {
    jobs: jobs.filter((job) => job && job.title && job.applicationLink).map((job) => ({ ...job, source: "Himalayas", isRemote: true })),
    totalCount: Array.isArray(payload) ? jobs.length : Number(payload.totalCount ?? jobs.length),
  };
}

async function fetchUSAJobs(data: z.infer<typeof searchInput>, locationName: string, stateOnly: boolean): Promise<{ jobs: Job[]; totalCount: number }> {
  const apiKey = process.env["USAJOBS_API_KEY"];
  const userAgent = process.env["USAJOBS_USER_AGENT"];
  if (!apiKey || !userAgent) return { jobs: [], totalCount: 0 };
  const url = new URL("https://data.usajobs.gov/api/search");
  url.searchParams.set("WhoMayApply", "Public");
  url.searchParams.set("Fields", "Full");
  url.searchParams.set("ResultsPerPage", "25");
  url.searchParams.set("Page", String(data.page));
  if (data.query) url.searchParams.set("Keyword", data.query);
  if (locationName) {
    url.searchParams.set("LocationName", locationName);
    if (!stateOnly) url.searchParams.set("Radius", String(data.radius));
  }
  const response = await fetch(url.toString(), {
    headers: { Accept: "application/json", Host: "data.usajobs.gov", "User-Agent": userAgent, "Authorization-Key": apiKey },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("USAJOBS is temporarily unavailable");
  const payload = (await response.json()) as USAJobsResponse;
  const items = payload.SearchResult?.SearchResultItems ?? [];
  return {
    jobs: items.map((item) => item.MatchedObjectDescriptor ? formatUSAJobs(item.MatchedObjectDescriptor) : null).filter((job): job is Job => Boolean(job)),
    totalCount: Number(payload.SearchResult?.SearchResultCountAll ?? items.length),
  };
}

type AdzunaJob = {
  id?: string | number;
  title?: string;
  company?: { display_name?: string };
  description?: string;
  redirect_url?: string;
  created?: string;
  contract_time?: string;
  salary_min?: number;
  salary_max?: number;
  location?: { display_name?: string };
  category?: { label?: string };
};
type JSearchJob = {
  job_id?: string;
  job_title?: string;
  employer_name?: string;
  employer_logo?: string;
  job_description?: string;
  job_apply_link?: string;
  job_posted_at_datetime_utc?: string;
  job_employment_type?: string;
  job_min_salary?: number;
  job_max_salary?: number;
  job_salary_period?: string;
  job_city?: string;
  job_state?: string;
  job_is_remote?: boolean;
};

const stripHtml = (text: string) =>
  text
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Adzuna (free tier). Returns empty when keys are not configured yet. */
async function fetchAdzuna(
  data: z.infer<typeof searchInput>,
): Promise<{ jobs: Job[]; totalCount: number }> {
  const appId = process.env["ADZUNA_APP_ID"];
  const appKey = process.env["ADZUNA_APP_KEY"];
  if (!appId || !appKey) return { jobs: [], totalCount: 0 };
  const url = new URL(`https://api.adzuna.com/v1/api/jobs/us/search/${data.page}`);
  url.searchParams.set("app_id", appId);
  url.searchParams.set("app_key", appKey);
  url.searchParams.set("results_per_page", "25");
  url.searchParams.set("content-type", "application/json");
  if (data.query) url.searchParams.set("what", data.query);
  const where = data.zip || [data.city, data.state].filter(Boolean).join(", ");
  if (where) {
    url.searchParams.set("where", where);
    url.searchParams.set("distance", String(Math.round(data.radius * 1.60934)));
  }
  const response = await fetch(url.toString(), {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("Adzuna unavailable");
  const payload = (await response.json()) as { results?: AdzunaJob[]; count?: number };
  const jobs = (payload.results ?? [])
    .filter((job): job is AdzunaJob & { title: string; redirect_url: string } =>
      Boolean(job.title && job.redirect_url),
    )
    .map((job): Job => ({
      guid: "adzuna-" + (job.id ?? job.redirect_url),
      title: job.title,
      companyName: job.company?.display_name || "Employer listed on Adzuna",
      ...(job.description ? { excerpt: stripHtml(job.description).slice(0, 900) } : {}),
      applicationLink: job.redirect_url,
      ...(job.created ? { pubDate: job.created } : {}),
      ...(job.contract_time ? { employmentType: job.contract_time } : {}),
      minSalary: job.salary_min ?? null,
      maxSalary: job.salary_max ?? null,
      salaryPeriod: "annual",
      currency: "USD",
      ...(job.category?.label ? { categories: [job.category.label] } : {}),
      ...(job.location?.display_name ? { location: job.location.display_name } : {}),
      source: "Adzuna",
      isRemote: /remote/i.test(job.location?.display_name ?? ""),
    }));
  return { jobs, totalCount: Number(payload.count ?? jobs.length) };
}

/** JSearch via RapidAPI (free tier). Returns empty when key is not configured yet. */
async function fetchJSearch(
  data: z.infer<typeof searchInput>,
): Promise<{ jobs: Job[]; totalCount: number }> {
  const apiKey = process.env["JSEARCH_API_KEY"];
  if (!apiKey) return { jobs: [], totalCount: 0 };
  const where = [data.city, data.state].filter(Boolean).join(", ") || data.zip;
  const query = [data.query || "jobs", where ? `in ${where}` : ""].filter(Boolean).join(" ");
  const url = new URL("https://jsearch.p.rapidapi.com/search");
  url.searchParams.set("query", query);
  url.searchParams.set("page", String(data.page));
  url.searchParams.set("num_pages", "1");
  url.searchParams.set("country", "us");
  const response = await fetch(url.toString(), {
    headers: {
      Accept: "application/json",
      "X-RapidAPI-Key": apiKey,
      "X-RapidAPI-Host": "jsearch.p.rapidapi.com",
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("JSearch unavailable");
  const payload = (await response.json()) as { data?: JSearchJob[] };
  const jobs = (payload.data ?? [])
    .filter((job): job is JSearchJob & { job_title: string; job_apply_link: string } =>
      Boolean(job.job_title && job.job_apply_link),
    )
    .map((job): Job => ({
      guid: "jsearch-" + (job.job_id ?? job.job_apply_link),
      title: job.job_title,
      companyName: job.employer_name || "Employer listed on JSearch",
      ...(job.employer_logo ? { companyLogo: job.employer_logo } : {}),
      ...(job.job_description ? { excerpt: stripHtml(job.job_description).slice(0, 900) } : {}),
      applicationLink: job.job_apply_link,
      ...(job.job_posted_at_datetime_utc ? { pubDate: job.job_posted_at_datetime_utc } : {}),
      ...(job.job_employment_type ? { employmentType: job.job_employment_type } : {}),
      minSalary: job.job_min_salary ?? null,
      maxSalary: job.job_max_salary ?? null,
      ...(job.job_salary_period ? { salaryPeriod: job.job_salary_period.toLowerCase() } : {}),
      currency: "USD",
      location:
        [job.job_city, job.job_state].filter(Boolean).join(", ") ||
        (job.job_is_remote ? "Remote" : "Location listed on JSearch"),
      source: "JSearch",
      isRemote: Boolean(job.job_is_remote),
    }));
  return { jobs, totalCount: jobs.length };
}

export const searchLiveJobs = createServerFn({ method: "GET" })
  .validator((input: unknown) => searchInput.parse(input))
  .handler(async ({ data }) => {
    // Auth required: live feeds run on tiny free quotas (Adzuna/JSearch),
    // so anonymous traffic must not be able to burn them.
    const user = await verifiedUser(data.accessToken);
    if (!user) throw new Error("Please sign in to search live jobs.");
    const { accessToken: _accessToken, ...search } = data;
    const cacheKey = JSON.stringify(search);
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached;
    // Rate-limit only cache misses — those are the calls that spend quota.
    const r = checkRateLimit(`jobs:user:${user.id}`, 30, 60 * 60 * 1000);
    if (!r.allowed) throw rateLimitError(r.retryAfterSeconds);
    const locationName = search.zip || [search.city, search.state].filter(Boolean).join(", ");
    const stateOnly = !search.zip && !search.city && Boolean(search.state);
    const usaJobsConfigured = Boolean(process.env["USAJOBS_API_KEY"] && process.env["USAJOBS_USER_AGENT"]);
    const adzunaConfigured = Boolean(process.env["ADZUNA_APP_ID"] && process.env["ADZUNA_APP_KEY"]);
    const jsearchConfigured = Boolean(process.env["JSEARCH_API_KEY"]);
    const empty = Promise.resolve({ jobs: [], totalCount: 0 });
    const [adzunaResult, jsearchResult, remoteResult, federalResult] = await Promise.allSettled([
      adzunaConfigured ? fetchAdzuna(search) : empty,
      jsearchConfigured ? fetchJSearch(search) : empty,
      fetchHimalayas(search),
      search.includeFederal && usaJobsConfigured ? fetchUSAJobs(search, locationName, stateOnly) : empty,
    ]);
    const settled = (r: PromiseSettledResult<{ jobs: Job[]; totalCount: number }>) =>
      r.status === "fulfilled" ? r.value : null;
    const adzuna = settled(adzunaResult);
    const jsearch = settled(jsearchResult);
    const remote = settled(remoteResult);
    const federal = settled(federalResult);
    if (!adzuna && !jsearch && !remote && !federal) throw new Error("Job listings are temporarily unavailable. Please try again shortly.");
    // Real-board sources first; federal last and only when opted in.
    const jobs = [...(adzuna?.jobs ?? []), ...(jsearch?.jobs ?? []), ...(remote?.jobs ?? []), ...(federal?.jobs ?? [])];
    const seen = new Set<string>();
    const deduplicated = jobs.filter((job) => {
      const key = (job.applicationLink || job.guid || (job.companyName || "") + "-" + (job.title || "")).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const totalCount = (adzuna?.totalCount ?? 0) + (jsearch?.totalCount ?? 0) + (remote?.totalCount ?? 0) + (federal?.totalCount ?? 0);
    const result: SearchResult = {
      jobs: deduplicated,
      totalCount,
      expiresAt: Date.now() + CACHE_MS,
      locationSearchAvailable: adzunaConfigured || jsearchConfigured || usaJobsConfigured,
      sources: [
        ...(adzunaConfigured && adzuna ? ["Adzuna"] : []),
        ...(jsearchConfigured && jsearch ? ["JSearch"] : []),
        ...(remote ? ["Himalayas"] : []),
        ...(search.includeFederal && usaJobsConfigured && federal ? ["USAJOBS"] : []),
      ],
      // Sources page at ~25 results; another page exists only while the
      // reported totals reach past this page and this page came back full-ish.
      hasMore: deduplicated.length > 0 && search.page < 20 && totalCount > search.page * 25,
    };
    // Never cache a partial failure: a quota-dead source must be retried on
    // the next search instead of serving a degraded result for 30 minutes.
    const partialFailure =
      (adzunaConfigured && !adzuna) ||
      (jsearchConfigured && !jsearch) ||
      !remote ||
      (search.includeFederal && usaJobsConfigured && !federal);
    if (!partialFailure) {
      if (cache.size >= CACHE_MAX_ENTRIES) {
        const now = Date.now();
        for (const [key, value] of cache) if (value.expiresAt <= now) cache.delete(key);
        while (cache.size >= CACHE_MAX_ENTRIES) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          cache.delete(oldest);
        }
      }
      cache.set(cacheKey, result);
    }
    return result;
  });
