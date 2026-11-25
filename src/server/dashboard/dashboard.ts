import type { JobStatus } from '@prisma/client'
import { db, type Tx } from '@/lib/db'
import { dayKey, wallTimeToUtc, zonedParts } from '@/lib/time'
import { assertCan } from '@/server/auth/permissions'
import { jobReadWhere } from '@/server/auth/scope'
import type { AuthContext } from '@/server/auth/types'
import { getSettings } from '@/server/settings/settings'
import { initials, siteTravel, type TodayTravel, type TravelInput } from './travel'

/**
 * The office day board (brief §8; UI-REVIEW §5b).
 *
 * One question: who is where today. It reads today's open jobs in one query, groups them by site,
 * and derives each site's travel state from job state. Counts about P1s, SLAs, invoicing and the
 * next 30 days live on the screens that own them (`/jobs`, `/schedules`, `/certificates`); this page
 * does not repeat them.
 */

export interface TodayCrewMember {
  technicianId: string
  name: string
  initials: string
  isLead: boolean
}

/** One of today's jobs, as a row on the day board. */
export interface TodayBoardJob {
  jobId: string
  number: string
  priority: string
  status: JobStatus
  jobTypeName: string
  description: string | null
  assetTags: string[]
  scheduledStart: Date
  scheduledEnd: Date | null
  onSiteAt: Date | null
  completedAt: Date | null
  /** The earliest dispatch recorded for the job, if it has been sent. */
  dispatchedAt: Date | null
  crew: TodayCrewMember[]
  siteId: string
  siteName: string
  customerName: string
}

/** A site's work today: the crew that is out and the jobs they are on. */
export interface TodayBoardSite {
  siteId: string
  siteName: string
  customerName: string
  travel: TodayTravel
  crew: TodayCrewMember[]
  jobs: TodayBoardJob[]
}

export interface TodayBoard {
  summary: { jobs: number; sites: number; techniciansOut: number; unassigned: number }
  board: TodayBoardSite[]
  unassigned: TodayBoardJob[]
  /** Shifts covering tonight, 18:00–08:00 in the operating timezone. */
  onCall: Array<{ technicianId: string; technicianName: string; from: Date; until: Date }>
}

const CLOSED: JobStatus[] = ['CLOSED', 'CANCELLED']

export async function dashboardSummary(
  context: AuthContext,
  client: Tx = db,
  now: Date = new Date(),
): Promise<TodayBoard> {
  assertCan(context, 'dashboard.office')

  // Today's window needs the timezone, so the settings read is its own hop before the rest.
  const settings = await getSettings(client)
  const night = tonightWindow(now, settings.timezone)

  const [todayVisits, onCall] = await Promise.all([
    client.job.findMany({
      where: {
        ...jobReadWhere(context),
        status: { notIn: CLOSED },
        scheduledStart: {
          gte: startOfDay(now, settings.timezone),
          lt: endOfDay(now, settings.timezone),
        },
      },
      orderBy: [{ scheduledStart: 'asc' }, { number: 'asc' }],
      select: {
        id: true,
        number: true,
        priority: true,
        status: true,
        description: true,
        scheduledStart: true,
        scheduledEnd: true,
        onSiteAt: true,
        completedAt: true,
        jobType: { select: { name: true } },
        customer: { select: { legalName: true, tradingName: true } },
        site: { select: { id: true, name: true } },
        cranes: { select: { crane: { select: { assetTag: true } } } },
        technicians: {
          select: {
            isLead: true,
            technician: { select: { id: true, user: { select: { name: true } } } },
          },
        },
        // The earliest dispatch, if any. One nested read keeps the whole board in a single query.
        statusHistory: {
          where: { toStatus: 'DISPATCHED' },
          orderBy: { changedAt: 'asc' },
          take: 1,
          select: { changedAt: true },
        },
      },
    }),
    // Who holds the phone tonight, not who happens to be on call this minute. A handover can put
    // two people on at once; both are shown, because either can take the call.
    client.onCallShift.findMany({
      where: { startAt: { lt: night.end }, endAt: { gt: night.start } },
      orderBy: { startAt: 'asc' },
      select: {
        technicianId: true,
        startAt: true,
        endAt: true,
        technician: { select: { user: { select: { name: true } } } },
      },
    }),
  ])

  return {
    ...buildTodayBoard(todayVisits),
    onCall: onCall.map((row) => ({
      technicianId: row.technicianId,
      technicianName: row.technician.user.name,
      from: row.startAt,
      until: row.endAt,
    })),
  }
}

/**
 * Today's rows, grouped the way a dispatcher reads a day: by site, with the crew and the jobs they
 * are on. A job nobody is assigned to has no crew and goes to the rail instead of a site card.
 *
 * The query's date window guarantees `scheduledStart`; the non-null assertion records that.
 */
function buildTodayBoard(
  rows: Array<{
    id: string
    number: string
    priority: string
    status: JobStatus
    description: string | null
    scheduledStart: Date | null
    scheduledEnd: Date | null
    onSiteAt: Date | null
    completedAt: Date | null
    jobType: { name: string }
    customer: { legalName: string; tradingName: string | null }
    site: { id: string; name: string }
    cranes: Array<{ crane: { assetTag: string } }>
    technicians: Array<{ isLead: boolean; technician: { id: string; user: { name: string } } }>
    statusHistory: Array<{ changedAt: Date }>
  }>,
): Omit<TodayBoard, 'onCall'> {
  const jobs = rows.map((row) => {
    const crew: TodayCrewMember[] = row.technicians
      .map(({ isLead, technician }) => ({
        technicianId: technician.id,
        name: technician.user.name,
        initials: initials(technician.user.name),
        isLead,
      }))
      .sort(byLeadThenName)

    return {
      siteId: row.site.id,
      jobId: row.id,
      number: row.number,
      priority: row.priority,
      status: row.status,
      jobTypeName: row.jobType.name,
      description: row.description,
      assetTags: row.cranes.map(({ crane }) => crane.assetTag),
      scheduledStart: row.scheduledStart!,
      scheduledEnd: row.scheduledEnd,
      onSiteAt: row.onSiteAt,
      completedAt: row.completedAt,
      crew,
      siteName: row.site.name,
      customerName: row.customer.tradingName ?? row.customer.legalName,
      dispatchedAt: row.statusHistory[0]?.changedAt ?? null,
    }
  })

  const bySite = new Map<
    string,
    { siteName: string; customerName: string; jobs: TodayBoardJob[]; inputs: TravelInput[] }
  >()

  for (const job of jobs) {
    // A job with nobody on it is the rail's problem, not a site card's.
    if (job.crew.length === 0) continue

    const group = bySite.get(job.siteId) ?? {
      siteName: job.siteName,
      customerName: job.customerName,
      jobs: [],
      inputs: [],
    }
    group.jobs.push(job)
    group.inputs.push({
      status: job.status,
      scheduledStart: job.scheduledStart,
      onSiteAt: job.onSiteAt,
      completedAt: job.completedAt,
      dispatchedAt: job.dispatchedAt,
    })
    bySite.set(job.siteId, group)
  }

  const board = [...bySite.entries()]
    .map(([siteId, group]) => {
      group.jobs.sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime())
      return {
        siteId,
        siteName: group.siteName,
        customerName: group.customerName,
        travel: siteTravel(group.inputs),
        crew: siteCrew(group.jobs),
        jobs: group.jobs,
      }
    })
    .sort((a, b) => a.jobs[0]!.scheduledStart.getTime() - b.jobs[0]!.scheduledStart.getTime())

  const unassigned = jobs
    .filter((job) => job.crew.length === 0)
    .sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime())

  const techniciansOut = new Set(
    jobs.flatMap((job) => job.crew.map((member) => member.technicianId)),
  )

  return {
    summary: {
      jobs: jobs.length,
      sites: new Set(jobs.map((job) => job.siteId)).size,
      techniciansOut: techniciansOut.size,
      unassigned: unassigned.length,
    },
    board,
    unassigned,
  }
}

/** The crew at a site is the union across its jobs; a lead on any job stays lead. */
function siteCrew(jobs: TodayBoardJob[]): TodayCrewMember[] {
  const byId = new Map<string, TodayCrewMember>()
  for (const job of jobs) {
    for (const member of job.crew) {
      const seen = byId.get(member.technicianId)
      if (!seen || (!seen.isLead && member.isLead)) byId.set(member.technicianId, member)
    }
  }
  return [...byId.values()].sort(byLeadThenName)
}

function byLeadThenName(a: TodayCrewMember, b: TodayCrewMember): number {
  return Number(b.isLead) - Number(a.isLead) || a.name.localeCompare(b.name)
}

/**
 * The night the roster cares about: 18:00 to 08:00 in the operating timezone. Before 08:00 that is
 * the night that started yesterday; from 08:00 it is the one starting this evening.
 */
function tonightWindow(at: Date, timeZone: string): { start: Date; end: Date } {
  const p = zonedParts(at, timeZone)
  const startDay = p.hour < 8 ? p.day - 1 : p.day
  return {
    start: wallTimeToUtc(p.year, p.month, startDay, 18, 0, timeZone),
    end: wallTimeToUtc(p.year, p.month, startDay + 1, 8, 0, timeZone),
  }
}

/** Midnight today in the operating timezone, as an instant. */
function startOfDay(at: Date, timeZone: string): Date {
  const { year, month, day } = dayKeyParts(at, timeZone)
  return wallTimeToUtc(year, month, day, 0, 0, timeZone)
}

/** Midnight tomorrow in the operating timezone — the exclusive end of today's window. */
function endOfDay(at: Date, timeZone: string): Date {
  const { year, month, day } = dayKeyParts(at, timeZone)
  return wallTimeToUtc(year, month, day + 1, 0, 0, timeZone)
}

function dayKeyParts(at: Date, timeZone: string): { year: number; month: number; day: number } {
  const [year, month, day] = dayKey(at, timeZone).split('-').map(Number) as [number, number, number]
  return { year, month, day }
}
