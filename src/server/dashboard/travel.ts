import type { JobStatus } from '@prisma/client'

/**
 * Where a site's crew has got to, derived from the jobs due there today.
 *
 * There is no per-technician check-in in this system, so this is an aggregate of job state, not a
 * live position: a job is dispatched (the crew has left), in progress (they are on site) or
 * completed (they have finished). ETA cannot be derived at all — the dashboard shows the scheduled
 * start under the word "Due", never "ETA".
 *
 * shortcut: travel state is derived from job status; no per-technician check-in exists — add
 * JobCheckIn and a phone action if live ETA is needed.
 */
export type TravelKind = 'left' | 'on-site' | 'finished' | 'due'

export interface TodayTravel {
  kind: TravelKind
  at: Date
}

export interface TravelInput {
  status: JobStatus
  scheduledStart: Date
  onSiteAt: Date | null
  completedAt: Date | null
  dispatchedAt: Date | null
}

const ON_SITE: ReadonlySet<JobStatus> = new Set(['IN_PROGRESS'])
const FINISHED: ReadonlySet<JobStatus> = new Set([
  'COMPLETED',
  'REVIEWED',
  'INVOICED',
  'CLOSED',
])

/**
 * The most advanced job at the site wins: on site beats left, left beats finished, finished beats
 * due. A site with two crews in different states therefore reads as the furthest-along one, and the
 * job rows underneath still carry each job's own status.
 */
export function siteTravel(jobs: TravelInput[]): TodayTravel {
  const onSite = jobs.filter((job) => ON_SITE.has(job.status))
  if (onSite.length > 0) {
    return { kind: 'on-site', at: earliest(onSite.map((job) => job.onSiteAt ?? job.scheduledStart)) }
  }

  const left = jobs.filter((job) => job.status === 'DISPATCHED')
  if (left.length > 0) {
    return { kind: 'left', at: earliest(left.map((job) => job.dispatchedAt ?? job.scheduledStart)) }
  }

  if (jobs.length > 0 && jobs.every((job) => FINISHED.has(job.status))) {
    return { kind: 'finished', at: latest(jobs.map((job) => job.completedAt ?? job.scheduledStart)) }
  }

  return { kind: 'due', at: earliest(jobs.map((job) => job.scheduledStart)) }
}

/** Two initials, so an avatar reads as a person without a photo. */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('')
}

function earliest(dates: Date[]): Date {
  return dates.reduce((a, b) => (a.getTime() <= b.getTime() ? a : b))
}

function latest(dates: Date[]): Date {
  return dates.reduce((a, b) => (a.getTime() >= b.getTime() ? a : b))
}
