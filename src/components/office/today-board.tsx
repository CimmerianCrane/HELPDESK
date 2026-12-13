'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { JobStatusBadge } from '@/components/office/job-badges'
import { formatTime } from '@/lib/format'
import type { TodayBoardJob, TodayBoardSite } from '@/server/dashboard/dashboard'
import { initials } from '@/server/dashboard/travel'

type Filter = 'all' | 'in-progress' | 'travelling' | 'scheduled' | 'completed' | 'unassigned'

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'in-progress', label: 'In progress' },
  { key: 'travelling', label: 'Travelling' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'completed', label: 'Completed' },
  { key: 'unassigned', label: 'Unassigned' },
]

const COMPLETED = new Set(['COMPLETED', 'REVIEWED', 'INVOICED', 'CLOSED'])

/** What the pill filters on. "Travelling" means dispatched and not yet arrived — never a live fix. */
function stateOf(job: TodayBoardJob): Exclude<Filter, 'all' | 'unassigned'> {
  if (COMPLETED.has(job.status)) return 'completed'
  if (job.status === 'IN_PROGRESS') return 'in-progress'
  if (job.status === 'DISPATCHED') return 'travelling'
  return 'scheduled'
}

const TRAVEL_LABELS: Record<TodayBoardSite['travel']['kind'], string> = {
  left: 'Left depot',
  'on-site': 'Arrived',
  finished: 'Finished',
  // The data cannot produce an ETA, so the scheduled start is shown as "Due".
  due: 'Due',
}

/**
 * The day board: filter pills over site cards, with the unassigned rail beside them.
 *
 * A client component because the filter must feel instant; the data is already whole. Filtering
 * removes job rows and any site card left with none — it never re-groups, so a site's travel chip
 * still describes every job due there, not just the visible ones.
 */
export function TodayBoard({
  board,
  unassigned,
  onCall,
  timezone,
  mayAssign,
}: {
  board: TodayBoardSite[]
  unassigned: TodayBoardJob[]
  onCall: Array<{ technicianId: string; technicianName: string; from: Date; until: Date }>
  timezone: string
  mayAssign: boolean
}) {
  const [filter, setFilter] = useState<Filter>('all')

  const counts = useMemo<Record<Filter, number>>(() => {
    const all = [...board.flatMap((site) => site.jobs), ...unassigned]
    const count = (state: Exclude<Filter, 'all' | 'unassigned'>) =>
      all.filter((job) => stateOf(job) === state).length

    return {
      all: all.length,
      'in-progress': count('in-progress'),
      travelling: count('travelling'),
      scheduled: count('scheduled'),
      completed: count('completed'),
      unassigned: unassigned.length,
    }
  }, [board, unassigned])

  const visibleSites = useMemo(
    () =>
      board
        .map((site) => ({
          ...site,
          jobs:
            filter === 'unassigned'
              ? []
              : site.jobs.filter((job) => filter === 'all' || stateOf(job) === filter),
        }))
        .filter((site) => site.jobs.length > 0),
    [board, filter],
  )

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4">
        <div
          role="group"
          aria-label="Filter today's jobs"
          className="flex flex-wrap gap-2"
        >
          {FILTERS.map(({ key, label }) => {
            const active = filter === key
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(key)}
                className={`min-h-11 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
                  active
                    ? 'border-ink bg-ink text-white'
                    : 'border-line bg-field text-ink hover:border-control'
                }`}
              >
                {label} <span data-num>{counts[key]}</span>
              </button>
            )
          })}
        </div>

        {counts.all === 0 ? (
          <p className="rounded-xl border border-line bg-field p-6 text-sm text-muted">
            Nothing is booked for today. The{' '}
            <Link href="/schedule" className="text-ink underline underline-offset-2">
              schedule board
            </Link>{' '}
            is where that changes.
          </p>
        ) : visibleSites.length === 0 ? (
          <p className="rounded-xl border border-line bg-field p-6 text-sm text-muted">
            Nothing matches this filter.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {visibleSites.map((site) => (
              <SiteCard key={site.siteId} site={site} timezone={timezone} />
            ))}
          </div>
        )}
      </div>

      <aside className="min-w-0 space-y-4">
        <section className="rounded-xl border border-line bg-field p-4">
          <h2 className="text-sm font-semibold text-ink">Not yet assigned</h2>
          {unassigned.length === 0 ? (
            <p className="mt-1 text-sm text-muted">Every job today has a technician.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {unassigned.map((job) => (
                <li key={job.jobId} className="border-t border-rule pt-3 first:border-t-0 first:pt-0">
                  <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">
                    {job.jobTypeName}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-sm text-ink">
                    {job.description ?? job.number}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    <span data-code>{job.number}</span>
                    {job.assetTags.length > 0 ? ` · ${job.assetTags.join(', ')}` : ''}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {job.siteName} · {formatTime(job.scheduledStart, timezone)}
                    {job.scheduledEnd ? `–${formatTime(job.scheduledEnd, timezone)}` : ''}
                  </p>
                  <Link
                    href={`/jobs/${job.jobId}#crew`}
                    className="mt-2 block min-h-11 w-full rounded-md bg-accent px-3 py-2 text-center text-sm font-medium text-accent-fg hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                  >
                    {mayAssign ? 'Assign technician' : 'View job'}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-line bg-field p-4">
          <h2 className="text-sm font-semibold text-ink">On call tonight</h2>
          {onCall.length === 0 ? (
            <p className="mt-1 text-sm text-muted">
              Nobody is rostered. The{' '}
              <Link href="/schedule/roster" className="text-ink underline underline-offset-2">
                roster
              </Link>{' '}
              is where that is fixed.
            </p>
          ) : (
            <ul className="mt-2 text-sm">
              {onCall.map((shift) => (
                <li
                  key={shift.technicianId}
                  className="flex items-center gap-2 border-t border-rule py-2 first:border-t-0"
                >
                  <span
                    className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-white"
                    aria-hidden
                  >
                    {initials(shift.technicianName)}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">{shift.technicianName}</span>
                    <span className="block text-xs text-muted">
                      {formatTime(shift.from, timezone)}–{formatTime(shift.until, timezone)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  )
}

function SiteCard({ site, timezone }: { site: TodayBoardSite; timezone: string }) {
  return (
    <section className="rounded-xl border border-line bg-field p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="min-w-0 truncate text-[15px] font-semibold text-ink">{site.siteName}</h2>
        <span className="shrink-0 text-xs text-muted">
          {TRAVEL_LABELS[site.travel.kind]} {formatTime(site.travel.at, timezone)}
        </span>
      </div>
      <p className="mt-0.5 truncate text-xs text-muted">{site.customerName}</p>

      {site.crew.length > 0 ? (
        <ul className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {site.crew.map((member) => (
            <li key={member.technicianId} className="flex items-center gap-1.5">
              <span
                className="flex size-6 items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-white"
                aria-hidden
              >
                {member.initials}
              </span>
              <span className="text-xs text-ink">
                {member.name}
                {member.isLead ? <span className="sr-only"> (lead)</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <ul className="mt-3">
        {site.jobs.map((job) => (
          <li key={job.jobId} className="border-t border-rule py-3 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">
                {job.jobTypeName}
              </p>
              <JobStatusBadge status={job.status} plain />
            </div>
            <p className="mt-1 line-clamp-2 text-sm text-ink">
              {job.description ?? job.number}
            </p>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted">
              <span className="min-w-0">
                <span data-code>{job.number}</span>
                {job.assetTags.length > 0 ? ` · ${job.assetTags.join(', ')}` : ''}
              </span>
              <span data-num className="shrink-0">
                {formatTime(job.scheduledStart, timezone)}
                {job.scheduledEnd ? `–${formatTime(job.scheduledEnd, timezone)}` : ''}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
