import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { BriefcaseBusiness, Building2, CalendarDays, ExternalLink, Globe2, MapPin, Search, SlidersHorizontal } from "lucide-react";
import { useRef, useState } from "react";
import { searchLiveJobs } from "@/lib/jobs.functions";
import { getValidSession } from "@/lib/supabase";
import { hasNextPage, liveJobBadge } from "@/lib/live-jobs";
import { buildIndeedCompanyUrl, buildIndeedSearchUrl, INDEED_DISCLAIMER } from "@/lib/connectivity";
import { SwipeShortlist } from "@/components/SwipeShortlist";
import { GuidedApplyPanel } from "@/components/GuidedApplyPanel";
import { applyTarget } from "@/lib/guided-apply";
import { useProgress } from "@/lib/progress";
import { MatchBadge } from "@/components/MatchBadge";

export const Route = createFileRoute("/search-jobs")({
  head: () => ({
    meta: [
      { title: "Live Jobs — Badgester" },
      { name: "description", content: "Search live US-eligible remote job listings and prepare to apply with Workforce Prep." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SearchJobs,
});

type Job = {
  guid?: string;
  title?: string;
  companyName?: string;
  companyLogo?: string | null;
  excerpt?: string;
  description?: string;
  applicationLink?: string;
  pubDate?: string | number;
  employmentType?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  salaryPeriod?: string;
  currency?: string;
  categories?: string[];
  parentCategories?: string[];
  locationRestrictions?: string[];
  timezoneRestrictions?: string[];
  location?: string;
  source?: "Adzuna" | "JSearch" | "Himalayas" | "USAJOBS";
  isRemote?: boolean;
};

type SearchResult = { jobs: Job[]; totalCount: number; locationSearchAvailable: boolean; sources: string[]; hasMore: boolean };

const seniorityOptions = ["", "Entry-level", "Mid-level", "Senior", "Manager", "Director", "Executive"];
const employmentOptions = ["", "Full Time", "Part Time", "Contractor", "Temporary", "Intern", "Volunteer", "Other"];
const radiusOptions = [10, 25, 50, 100];

function formatSalary(job: Job) {
  if (job.minSalary == null && job.maxSalary == null) return "";
  const format = (value: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: job.currency || "USD",
      maximumFractionDigits: 0,
    }).format(value);
  const range =
    job.minSalary != null && job.maxSalary != null
      ? `${format(job.minSalary)}–${format(job.maxSalary)}`
      : format((job.minSalary ?? job.maxSalary) as number);
  const period = job.salaryPeriod && job.salaryPeriod !== "annual" ? ` / ${job.salaryPeriod}` : " / year";
  return range + period;
}

function formatPosted(value: string | number | undefined) {
  if (value == null || value === "") return "";
  let dateValue: number | string = value;
  if (typeof value === "number" || /^\d+$/.test(String(value))) {
    const numeric = Number(value);
    dateValue = numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  }
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function SearchJobs() {
  const getLiveJobs = useServerFn(searchLiveJobs);
  const [query, setQuery] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [zip, setZip] = useState("");
  const [radius, setRadius] = useState(25);
  const [seniority, setSeniority] = useState("");
  const [employmentType, setEmploymentType] = useState("");
  const [page, setPage] = useState(1);
  const [includeFederal, setIncludeFederal] = useState(false);
  const [result, setResult] = useState<SearchResult>({ jobs: [], totalCount: 0, locationSearchAvailable: false, sources: [], hasMore: false });
  const requestId = useRef(0);
  const [view, setView] = useState<"list" | "deck">("list");
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");
  const { state: progress, update: updateProgress } = useProgress();
  const [guidedOpen, setGuidedOpen] = useState<string | null>(null);

  async function loadJobs(nextPage = 1) {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    try {
      const session = await getValidSession();
      if (!session) throw new Error("Please sign in to search live jobs.");
      const data = await getLiveJobs({
        data: {
          query: query.trim(),
          city: city.trim(),
          state: state.trim(),
          zip: zip.trim(),
          radius,
          seniority: seniority as "" | "Entry-level" | "Mid-level" | "Senior" | "Manager" | "Director" | "Executive",
          employmentType: employmentType as "" | "Full Time" | "Part Time" | "Contractor" | "Temporary" | "Intern" | "Volunteer" | "Other",
          page: nextPage,
          includeFederal,
          accessToken: session.access_token,
        },
      });
      if (id !== requestId.current) return;
      setResult(data);
      setPage(nextPage);
      setSearched(true);
    } catch (cause) {
      if (id !== requestId.current) return;
      setError(cause instanceof Error ? cause.message : "We couldn't load job listings. Please try again.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }

  // No auto-search on mount: live feeds run on small free quotas, so a
  // search fires only when the user explicitly asks for one.

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void loadJobs(1);
  }

  function clearFilters() {
    requestId.current += 1;
    setQuery("");
    setCity("");
    setState("");
    setZip("");
    setRadius(25);
    setSeniority("");
    setEmploymentType("");
    setIncludeFederal(false);
    setPage(1);
    setLoading(false);
    setError("");
    setSearched(false);
    setResult({ jobs: [], totalCount: 0, locationSearchAvailable: false, sources: [], hasMore: false });
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 md:py-10">
      <div className="max-w-3xl">
        <p className="text-sm font-semibold uppercase tracking-wide text-primary">Live opportunities</p>
        <h1 className="mt-2 text-3xl font-bold md:text-4xl">Live Jobs</h1>
        <p className="mt-3 leading-6 text-muted-foreground">
          Search real openings near your location and remote roles open to US-based candidates. Federal listings are off by default — turn them on below if you want them mixed in.
        </p>
      </div>

      <section className="mt-7 rounded-xl border bg-card p-4 md:p-6">
        <form onSubmit={submitSearch}>
          <label htmlFor="job-search-query" className="mb-2 block text-sm font-semibold">What job are you looking for?</label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                id="job-search-query"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                maxLength={120}
                placeholder="Job title, company, or skill"
                className="h-12 w-full rounded-md border bg-background pl-10 pr-3 text-sm outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
            <button type="submit" disabled={loading} className="inline-flex h-12 items-center justify-center gap-2 rounded-md bg-primary px-5 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60">
              <Search className="h-4 w-4" aria-hidden="true" /> {loading ? "Searching…" : "Search jobs"}
            </button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-sm font-medium">
              <span className="mb-2 block">City</span>
              <input value={city} onChange={(event) => setCity(event.target.value)} maxLength={80} placeholder="e.g. Orlando" autoComplete="address-level2" className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
            </label>
            <label className="text-sm font-medium">
              <span className="mb-2 block">State</span>
              <input value={state} onChange={(event) => setState(event.target.value)} maxLength={40} placeholder="e.g. Florida or FL" autoComplete="address-level1" className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
            </label>
            <label className="text-sm font-medium">
              <span className="mb-2 block">ZIP code</span>
              <input value={zip} onChange={(event) => setZip(event.target.value.replace(/[^0-9-]/g, "").slice(0, 10))} inputMode="numeric" autoComplete="postal-code" maxLength={10} pattern="\\d{5}(-\\d{4})?" placeholder="e.g. 32801" className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
            </label>
            <label className="text-sm font-medium">
              <span className="mb-2 block"><MapPin className="mr-1 inline h-4 w-4 text-muted-foreground" aria-hidden="true" /> Distance</span>
              <select value={radius} onChange={(event) => setRadius(Number(event.target.value))} className="h-11 w-full rounded-md border bg-background px-3 text-sm">
                {radiusOptions.map((option) => <option key={option} value={option}>{option} miles</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">
              <span className="mb-2 flex items-center gap-2"><SlidersHorizontal className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Career level</span>
              <select value={seniority} onChange={(event) => setSeniority(event.target.value)} className="h-11 w-full rounded-md border bg-background px-3 text-sm">
                {seniorityOptions.map((option) => <option key={option || "all"} value={option}>{option || "All levels"}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">
              <span className="mb-2 flex items-center gap-2"><BriefcaseBusiness className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Employment type</span>
              <select value={employmentType} onChange={(event) => setEmploymentType(event.target.value)} className="h-11 w-full rounded-md border bg-background px-3 text-sm">
                {employmentOptions.map((option) => <option key={option || "all"} value={option}>{option || "All employment types"}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={includeFederal} onChange={(event) => setIncludeFederal(event.target.checked)} className="h-4 w-4" />
              Include federal jobs (USAJOBS)
            </label>
            <button type="button" onClick={clearFilters} className="text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground">Clear filters</button>
          </div>
          {searched && !result.locationSearchAvailable && <p className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-5 text-muted-foreground">Location matching is limited right now, so results lean remote. Try a broader search or check back shortly.</p>}
        </form>
      </section>

      <div className="mt-7 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Current openings</h2>
          <p className="mt-1 text-sm text-muted-foreground">{loading ? "Getting the latest listings…" : !searched ? "Enter a role or location, then press Search jobs. Nothing is fetched until you ask." : result.totalCount > 0 ? `${result.totalCount.toLocaleString()} matching listings reported by the connected sources` : "Listings update from connected live job feeds."}</p>
        </div>
        {searched && <p className="text-xs text-muted-foreground">Sources: {result.sources.length ? result.sources.join(" + ") : "none responded"}</p>}
      </div>

      {error && (
        <div role="alert" className="mt-5 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
          <p className="font-semibold">Listings couldn't be loaded</p>
          <p className="mt-1 text-sm text-muted-foreground">{error}</p>
          <button type="button" onClick={() => void loadJobs(page)} className="mt-3 rounded-md border px-3 py-2 text-sm font-semibold hover:bg-muted">Try again</button>
        </div>
      )}

      {loading && result.jobs.length === 0 && (
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {[1, 2, 3, 4].map((item) => <div key={item} className="h-44 animate-pulse rounded-xl border bg-muted/40" />)}
        </div>
      )}

      {!loading && !error && result.jobs.length === 0 && searched && (
        <section className="mt-5 rounded-xl border border-dashed p-8 text-center">
          <Search className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <h3 className="mt-3 font-semibold">No matching jobs found</h3>
          <p className="mt-1 text-sm text-muted-foreground">Try a broader keyword or clear one of the filters.</p>
          <button type="button" onClick={clearFilters} className="mt-4 rounded-md border px-4 py-2 text-sm font-semibold hover:bg-muted">Clear filters</button>
        </section>
      )}

      {result.jobs.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Results view" className="inline-flex rounded-full border bg-card p-1">
            <button
              type="button"
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
              className={`min-h-10 rounded-full px-4 text-sm font-semibold transition-colors ${view === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              List
            </button>
            <button
              type="button"
              aria-pressed={view === "deck"}
              onClick={() => setView("deck")}
              className={`min-h-10 rounded-full px-4 text-sm font-semibold transition-colors ${view === "deck" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              Shortlist deck
            </button>
          </div>
          <p className="text-xs text-muted-foreground">Deck saves go to your shortlist + tracker (+5 XP each).</p>
        </div>
      )}

      {view === "deck" && result.jobs.length > 0 ? (
        <div className="mt-5">
          <SwipeShortlist jobs={result.jobs} />
        </div>
      ) : (
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        {result.jobs.map((job, index) => {
          const salary = formatSalary(job);
          const posted = formatPosted(job.pubDate);
          return (
            <article key={job.guid || job.applicationLink || `${job.companyName}-${job.title}-${index}`} className={`flex min-w-0 flex-col rounded-xl border bg-card p-5 transition-shadow hover:shadow-sm ${guidedOpen === (job.guid || job.applicationLink || `${job.companyName}-${job.title}-${index}`) ? "md:col-span-2" : ""}`}>
              <div className="flex items-start gap-3">
                {job.companyLogo ? (
                  <img src={job.companyLogo} alt="" loading="lazy" className="h-11 w-11 shrink-0 rounded-lg border bg-background object-contain p-1" />
                ) : (
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Building2 className="h-5 w-5" aria-hidden="true" /></span>
                )}
                <div className="min-w-0 flex-1">
                  <h3 className="break-words text-lg font-bold leading-snug">{job.title}</h3>
                  <p className="mt-1 break-words text-sm text-muted-foreground">{job.companyName || "Company not provided"}{job.companyName ? <> · <a href={buildIndeedCompanyUrl(job.companyName)} target="_blank" rel="noopener noreferrer" className="underline">Company reviews on Indeed</a></> : null}</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">{liveJobBadge(job)}</span>
                {job.location && <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-medium"><MapPin className="h-3 w-3" aria-hidden="true" />{job.location}</span>}
                {job.employmentType && <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">{job.employmentType}</span>}
                {salary && <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">{salary}</span>}
              </div>
              {job.excerpt && <p className="mt-4 line-clamp-4 text-sm leading-6 text-muted-foreground">{job.excerpt.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()}</p>}
              <MatchBadge
                resume={progress.resume}
                job={{ title: job.title, description: job.description, excerpt: job.excerpt, categories: job.categories }}
              />
              {(posted || job.categories?.length) && (
                <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {posted && <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> Posted {posted}</span>}
                  {job.categories?.slice(0, 2).map((category) => <span key={category} className="rounded bg-muted px-2 py-1">{category}</span>)}
                </div>
              )}
              <div className="mt-auto space-y-2 pt-5">
                <a href={applyTarget({ title: job.title ?? "", company: job.companyName ?? "", location: job.location, url: job.applicationLink }).url} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
                  View listing &amp; apply <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
                <button type="button" onClick={() => setGuidedOpen(guidedOpen === (job.guid || job.applicationLink || `${job.companyName}-${job.title}-${index}`) ? null : (job.guid || job.applicationLink || `${job.companyName}-${job.title}-${index}`))} className="inline-flex h-10 w-full items-center justify-center rounded-md border px-4 text-sm font-semibold hover:bg-muted" aria-expanded={guidedOpen === (job.guid || job.applicationLink || `${job.companyName}-${job.title}-${index}`)}>
                  {guidedOpen === (job.guid || job.applicationLink || `${job.companyName}-${job.title}-${index}`) ? "Hide guided apply" : "Guided apply — drafts & checklist"}
                </button>
              </div>
              {guidedOpen === (job.guid || job.applicationLink || `${job.companyName}-${job.title}-${index}`) && (
                <div className="mt-4">
                  <GuidedApplyPanel
                    job={{
                      title: job.title ?? "Role",
                      company: job.companyName ?? "",
                      location: job.location,
                      url: job.applicationLink,
                      description: job.description || job.excerpt,
                      required: job.categories ?? [],
                    }}
                    state={progress}
                    update={updateProgress}
                  />
                </div>
              )}
            </article>
          );
        })}
      </div>
      )}

      {result.jobs.length > 0 && (
        <div className="mt-7 flex items-center justify-between gap-3">
          <button type="button" onClick={() => void loadJobs(page - 1)} disabled={page <= 1 || loading} className="h-10 rounded-md border px-4 text-sm font-semibold disabled:opacity-40 hover:bg-muted">Previous</button>
          <span className="text-sm text-muted-foreground">Page {page}</span>
          <button type="button" onClick={() => void loadJobs(page + 1)} disabled={!hasNextPage({ page, jobCount: result.jobs.length, hasMore: result.hasMore, loading })} className="h-10 rounded-md border px-4 text-sm font-semibold disabled:opacity-40 hover:bg-muted">Next</button>
        </div>
      )}

      <section className="mt-10 rounded-xl border bg-card p-5">
        <h2 className="font-semibold">Continue on Indeed</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">We prep you here; you apply where the jobs live. Open Indeed with this search already filled in, then paste any job link into your tracker on the Dashboard to score yourself against it.</p>
        <a href={buildIndeedSearchUrl({ query: query.trim(), location: [city.trim(), state.trim()].filter(Boolean).join(", ") })} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex h-10 items-center gap-2 rounded-md border bg-background px-4 text-sm font-semibold hover:bg-muted">
          Continue on Indeed <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>
        <p className="mt-2 text-xs text-muted-foreground">{INDEED_DISCLAIMER}</p>
      </section>

      <section className="mt-10 rounded-xl border bg-muted/30 p-5">
        <h2 className="font-semibold">Found a role worth pursuing?</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">Open the original posting first, then bring its description into Interview Prep to practice role-specific questions. Job listings are supplied by an independent third-party source; availability and requirements can change.</p>
        <Link to="/job-prep" className="mt-3 inline-flex h-10 items-center rounded-md border bg-background px-4 text-sm font-semibold hover:bg-muted">Go to Interview Prep</Link>
      </section>
      <p className="mt-5 text-xs leading-5 text-muted-foreground">Listing sources: Adzuna and JSearch (real job boards), Himalayas (remote), and USAJOBS federal listings when enabled. Badgester is not affiliated with listed employers or job sources. Job data refreshes on the source's schedule and is cached briefly to respect free API allowances.</p>
    </main>
  );
}
