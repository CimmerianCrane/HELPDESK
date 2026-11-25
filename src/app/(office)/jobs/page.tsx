import type { Metadata } from 'next'
import Link from 'next/link'
import { JobSlaBadge, JobStatusBadge } from '@/components/office/job-badges'
import { SavedFilters } from '@/components/office/saved-filters'
import { PriorityBadge } from '@/components/office/ticket-badges'
import { cardClass, inputClass } from '@/components/office/ui'
import { formatDateTime } from '@/lib/format'
import { pageNumber } from '@/lib/validation/jobs'
import { requireAuth } from '@/server/auth/context'
import { can } from '@/server/auth/permissions'
import { JOB_STATUS_LABELS } from '@/server/jobs/labels'
import { JOB_STATUSES } from '@/server/jobs/status'
import { listJobs, listJobTypes, openJobStats } from '@/server/jobs/jobs'
import { listSavedJobFilters } from '@/server/jobs/saved-filters'
import { listTechnicians } from '@/server/schedule/roster'
import { getSettings } from '@/server/settings/settings'
import { PRIORITY_SHORT_LABELS } from '@/server/tickets/labels'
import { deleteJobFilterAction, saveJobFilterAction } from './filter-actions'

export const metadata: Metadata = { title: 'Jobs — Cimmerian Crane Services' }
export const dynamic = 'force-dynamic'

/** How many rows a page shows. At the assumed scale (~500 cranes) this is most of an ordinary month. */
const PAGE_SIZE = 50

/**
 * The company-wide job list (brief §8): search, the filters that decide most mornings, and the rest
 * of them one disclosure away.
 *
 * Everything here is a URL — the filters, the sort and the page all live in the query string, so a
 * link to "P1s this week, breached" is a link somebody can send, and a saved filter is one row rather
 * than a model. The six filters nobody reaches for daily sit inside a `<details>`: they still post
 * with the form when it is closed, so the query string is unchanged — the page is just shorter.
 *
 * There is no calendar here. Work by date lives on `/schedule`, where the board is; the grid this page
 * used to draw was a second, weaker answer to the same question.
 */
export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams

  // One string per key; a repeated key keeps its first value rather than becoming an array Zod
  // would flatten differently in two places.
  const single = (key: string): string => {
    const value = params[key]
    return (Array.isArray(value) ? value[0] : value) ?? ''
  }

  // Identity and settings are independent, so they share a round trip.
  const [context, settings] = await Promise.all([requireAuth(), getSettings()])

  const filters = {
    q: single('q'),
    status: single('status'),
    priority: single('priority'),
    customerId: single('customerId'),
    jobTypeId: single('jobTypeId'),
    technicianId: single('technicianId'),
    from: single('from'),
    to: single('to'),
    sla: single('sla'),
    sort: single('sort'),
  }

  // The query this page is showing, so "save this filter" stores exactly what is on screen.
  const currentQuery = new URLSearchParams(
    Object.entries(filters).filter(([, value]) => value !== ''),
  ).toString()

  const [jobs, stats, saved, technicians, jobTypes] = await Promise.all([
    listJobs(context, filters, undefined, new Date(), settings.timezone),
    openJobStats(context),
    listSavedJobFilters(context),
    can(context.role, 'job.schedule')
      ? listTechnicians(context)
      : Promise.resolve([]),
    listJobTypes(context),
  ])

  const page = Math.min(pageNumber(single('page'), 1), Math.max(1, Math.ceil(jobs.length / PAGE_SIZE)))
  const pageJobs = jobs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const pages = Math.max(1, Math.ceil(jobs.length / PAGE_SIZE))

  const mayCreate = can(context.role, 'job.create')
  const filtered = currentQuery !== ''

  // A saved link like "?sla=breached&sort=scheduled" must not render a list the reader cannot
  // explain, so the extra filters force their disclosure open.
  const advancedCount = [
    filters.sla,
    filters.technicianId,
    filters.jobTypeId,
    filters.from,
    filters.to,
    filters.sort,
  ].filter((value) => value !== '').length

  /** The current filters plus an override, as a link. Used by paging. */
  const href = (overrides: Record<string, string>): string => {
    const query = new URLSearchParams(
      Object.entries({ ...filters, page: page > 1 ? String(page) : '', ...overrides }).filter(
        ([, value]) => value !== '',
      ),
    )
    const text = query.toString()
    return text ? `/jobs?${text}` : '/jobs'
  }

  const exportHref = `/jobs/export?${new URLSearchParams(
    Object.entries(filters).filter(([, value]) => value !== ''),
  ).toString()}`

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-title font-semibold text-ink">Jobs</h1>
          <p className="mt-1 text-muted">The work, from the decision to the invoice.</p>
        </div>

        {mayCreate ? (
          <Link href="/jobs/new" className="rounded-md bg-accent px-4 py-2 font-medium text-white hover:bg-anchor-soft">
            Create a job
          </Link>
        ) : null}
      </div>

      <dl className="grid gap-4 sm:grid-cols-3">
        <div className={`${cardClass} py-4`}>
          <dt className="text-xs font-medium text-muted">Open</dt>
          <dd className="mt-1 text-2xl font-semibold text-ink">{stats.open}</dd>
        </div>
        <div className={`${cardClass} py-4`}>
          <dt className="text-xs font-medium text-muted">Past an SLA target</dt>
          <dd
            className={
              stats.breached > 0
                ? 'mt-1 text-2xl font-semibold text-neg'
                : 'mt-1 text-2xl font-semibold text-ink'
            }
          >
            {stats.breached}
          </dd>
        </div>
        <div className={`${cardClass} py-4`}>
          <dt className="text-xs font-medium text-muted">On hold</dt>
          <dd
            className={
              stats.onHold > 0
                ? 'mt-1 text-2xl font-semibold text-warn'
                : 'mt-1 text-2xl font-semibold text-ink'
            }
          >
            {stats.onHold}
          </dd>
        </div>
      </dl>

      <form method="get" className="space-y-4 rounded-lg bg-panel p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <label htmlFor="q" className="block text-sm font-medium text-ink">
              Search
            </label>
            <input
              id="q"
              name="q"
              defaultValue={filters.q}
              placeholder="Job number, customer, asset tag or PO reference"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="status" className="block text-sm font-medium text-ink">
              Status
            </label>
            <select id="status" name="status" defaultValue={filters.status} className={inputClass}>
              <option value="">All</option>
              {JOB_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {JOB_STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="priority" className="block text-sm font-medium text-ink">
              Priority
            </label>
            <select id="priority" name="priority" defaultValue={filters.priority} className={inputClass}>
              <option value="">All</option>
              {Object.entries(PRIORITY_SHORT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <details open={advancedCount > 0 || undefined}>
          <summary className="cursor-pointer text-sm font-medium text-ink">
            More filters
            {advancedCount > 0 ? (
              <span className="ml-2 font-normal text-muted">— {advancedCount} set</span>
            ) : null}
          </summary>

          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="sla" className="block text-sm font-medium text-ink">
                SLA state
              </label>
              <select id="sla" name="sla" defaultValue={filters.sla} className={inputClass}>
                <option value="">Any</option>
                <option value="breached">Breached</option>
                <option value="at-risk">At risk</option>
                <option value="on-time">On time</option>
              </select>
            </div>

            <div>
              <label htmlFor="technicianId" className="block text-sm font-medium text-ink">
                Technician
              </label>
              <select
                id="technicianId"
                name="technicianId"
                defaultValue={filters.technicianId}
                className={inputClass}
              >
                <option value="">Anybody</option>
                {technicians.map((technician) => (
                  <option key={technician.id} value={technician.id}>
                    {technician.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="jobTypeId" className="block text-sm font-medium text-ink">
                Kind of work
              </label>
              <select
                id="jobTypeId"
                name="jobTypeId"
                defaultValue={filters.jobTypeId}
                className={inputClass}
              >
                <option value="">All</option>
                {jobTypes.map((jobType) => (
                  <option key={jobType.id} value={jobType.id}>
                    {jobType.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sort" className="block text-sm font-medium text-ink">
                Sort
              </label>
              <select id="sort" name="sort" defaultValue={filters.sort} className={inputClass}>
                <option value="">Working order</option>
                <option value="newest">Newest first</option>
                <option value="scheduled">By visit date</option>
              </select>
            </div>

            <div>
              <label htmlFor="from" className="block text-sm font-medium text-ink">
                Visit from
              </label>
              <input
                id="from"
                name="from"
                type="date"
                defaultValue={filters.from}
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="to" className="block text-sm font-medium text-ink">
                Visit to
              </label>
              <input
                id="to"
                name="to"
                type="date"
                defaultValue={filters.to}
                className={inputClass}
              />
            </div>
          </div>
        </details>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            className="rounded-md bg-accent px-4 py-2 font-medium text-white hover:bg-anchor-soft"
          >
            Filter
          </button>

          {filtered ? (
            <Link href="/jobs" className="text-sm text-muted underline">
              Clear
            </Link>
          ) : null}

          <a
            href={exportHref}
            className="ml-auto rounded-md border border-line bg-field px-3 py-2 text-sm text-ink hover:bg-raised"
          >
            Export CSV
          </a>
        </div>
      </form>

      <SavedFilters
        filters={saved}
        currentQuery={currentQuery}
        saveAction={saveJobFilterAction}
        deleteAction={deleteJobFilterAction}
      />

      {jobs.length === 0 ? (
        <div className={`${cardClass} text-center`}>
          <p className="font-medium text-ink">
            {filtered ? 'Nothing matches those filters.' : 'No jobs yet.'}
          </p>
          <p className="mt-1 text-sm text-muted">
            {filtered
              ? 'Try a shorter search, or clear the filters.'
              : mayCreate
                ? 'Raise one directly, or turn a triaged ticket into jobs.'
                : 'Jobs appear here once the office has decided what is happening.'}
          </p>
        </div>
      ) : (
        <>
          {/* Below `md` the table cannot fit a phone without scrolling sideways, so the same rows are
              a two-line list: the job and its customer, then the state that decides what happens next. */}
          <ul className="divide-y divide-rule overflow-hidden rounded-lg bg-field md:hidden">
            {pageJobs.map((job) => (
              <li key={job.id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      href={`/jobs/${job.id}`}
                      className="font-medium text-ink underline decoration-line"
                    >
                      {job.number}
                    </Link>
                    <span className="block truncate text-xs text-muted">{job.jobType.name}</span>
                  </div>
                  <JobStatusBadge status={job.status} />
                </div>

                <p className="mt-1 truncate text-sm">
                  <Link href={`/customers/${job.customer.id}`} className="text-ink underline">
                    {job.customer.tradingName ?? job.customer.legalName}
                  </Link>
                  {job.site ? <span className="text-muted"> · {job.site.name}</span> : null}
                </p>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
                  <PriorityBadge priority={job.priority} />
                  <span>
                    {job.cranes.length === 0
                      ? 'No crane'
                      : job.cranes.map((crane) => crane.assetTag).join(', ')}
                  </span>
                  {job.scheduledStart ? (
                    <span>{formatDateTime(job.scheduledStart, settings.timezone)}</span>
                  ) : null}
                </div>

                <div className="mt-2">
                  <WorstSla sla={job.sla} />
                </div>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto rounded-lg bg-field md:block">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Jobs</caption>
              <thead className="border-b border-line bg-sheet text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Job</th>
                  <th scope="col" className="px-4 py-3 font-medium">Customer</th>
                  <th scope="col" className="px-4 py-3 font-medium">Cranes</th>
                  <th scope="col" className="px-4 py-3 font-medium">Priority</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 font-medium">Visit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {pageJobs.map((job) => (
                  <tr key={job.id} className="align-top hover:bg-sheet">
                    <td className="px-4 py-3">
                      <Link
                        href={`/jobs/${job.id}`}
                        className="font-medium text-ink underline decoration-line hover:decoration-ink"
                      >
                        {job.number}
                      </Link>
                      <span className="mt-0.5 block text-xs text-muted">{job.jobType.name}</span>
                      {job.ticket ? (
                        <Link
                          href={`/tickets/${job.ticket.id}`}
                          className="mt-0.5 block text-xs text-muted underline"
                        >
                          from {job.ticket.number}
                        </Link>
                      ) : null}
                      <div className="mt-1.5">
                        <WorstSla sla={job.sla} />
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Link href={`/customers/${job.customer.id}`} className="text-ink underline">
                        {job.customer.tradingName ?? job.customer.legalName}
                      </Link>
                      {job.site ? (
                        <span className="block text-xs text-muted">{job.site.name}</span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {job.cranes.length === 0
                        ? '—'
                        : job.cranes.map((crane) => crane.assetTag).join(', ')}
                    </td>
                    <td className="px-4 py-3">
                      <PriorityBadge priority={job.priority} />
                    </td>
                    <td className="px-4 py-3">
                      <JobStatusBadge status={job.status} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted">
                      {job.scheduledStart ? (
                        <>
                          {formatDateTime(job.scheduledStart, settings.timezone)}
                          <span className="block text-xs text-faint">
                            raised {job.reportedAt ? formatDateTime(job.reportedAt, settings.timezone) : '—'}
                          </span>
                        </>
                      ) : (
                        <>
                          Not scheduled
                          <span className="block text-xs text-faint">
                            raised {job.reportedAt ? formatDateTime(job.reportedAt, settings.timezone) : '—'}
                          </span>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {pages > 1 ? (
            <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <p className="text-muted">
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, jobs.length)} of{' '}
                {jobs.length}.
              </p>
              <div className="flex gap-2">
                {page > 1 ? (
                  <Link
                    href={href({ page: String(page - 1) })}
                    className="rounded-md border border-line bg-field px-3 py-1.5 text-ink hover:bg-raised"
                  >
                    ← Previous
                  </Link>
                ) : null}
                {page < pages ? (
                  <Link
                    href={href({ page: String(page + 1) })}
                    className="rounded-md border border-line bg-field px-3 py-1.5 text-ink hover:bg-raised"
                  >
                    Next →
                  </Link>
                ) : null}
              </div>
            </nav>
          ) : null}
        </>
      )}
    </div>
  )
}

/**
 * One SLA chip for a row, showing the clock that is in more trouble.
 *
 * Two stacked badges per row made every row tall and made the reader compare two clocks to find the
 * one that matters. The label names which clock it is, so "Response — 3h left" is still specific.
 */
function WorstSla({ sla }: { sla: { response: import('@/server/sla/sla').SlaResult; resolution: import('@/server/sla/sla').SlaResult } }) {
  const rank = { met: 0, 'on-time': 1, 'at-risk': 2, breached: 3 } as const
  const worse =
    rank[sla.resolution.state as keyof typeof rank] > rank[sla.response.state as keyof typeof rank]
      ? sla.resolution
      : sla.response
  return <JobSlaBadge label="SLA" sla={worse} />
}
