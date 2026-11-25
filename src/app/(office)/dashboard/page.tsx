import type { Metadata } from 'next'
import Link from 'next/link'
import { TodayBoard } from '@/components/office/today-board'
import { cardClass } from '@/components/office/ui'
import { formatLongDate } from '@/lib/format'
import { requireAuth } from '@/server/auth/context'
import { can } from '@/server/auth/permissions'
import { dashboardSummary, type TodayBoard as TodayBoardData } from '@/server/dashboard/dashboard'
import { getSettings } from '@/server/settings/settings'
import { ROLE_DESCRIPTIONS, ROLE_LABELS } from '@/server/users/labels'

export const metadata: Metadata = { title: 'Today’s jobs — Cimmerian Crane Services' }
export const dynamic = 'force-dynamic'

/**
 * The office board (brief §8; UI-REVIEW §5b). Harbour Blue: the day board is the page — today's
 * jobs grouped by site, with the crew and a derived travel state — and nothing else. Exceptions
 * (P1s, SLA breaches, late visits, invoicing, the next 30 days) live on the screens that own them,
 * so this page never repeats a count that can be read in full elsewhere.
 */
export default async function DashboardPage() {
  const context = await requireAuth()
  if (!can(context.role, 'dashboard.office')) return <FieldBoard />

  const [today, settings] = await Promise.all([dashboardSummary(context), getSettings()])
  const maySchedule = can(context.role, 'job.schedule')
  const mayCreate = can(context.role, 'job.create')
  const mayAssign = can(context.role, 'job.assign')

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs text-muted">{formatLongDate(new Date(), settings.timezone)}</p>
          <h1 className="mt-0.5 max-w-3xl font-display text-title leading-tight font-semibold text-ink">
            Today’s jobs
          </h1>
          <p className="mt-1 text-sm text-muted">{summaryLine(today)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={maySchedule ? '/schedule' : '/jobs'}
            className="min-h-11 rounded-md border border-line bg-field px-3 py-1.5 text-sm font-medium text-ink hover:border-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            {maySchedule ? 'Open schedule' : 'All jobs'}
          </Link>
          {mayCreate ? (
            <Link
              href="/jobs/new"
              className="min-h-11 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              New job
            </Link>
          ) : null}
        </div>
      </header>

      <TodayBoard
        board={today.board}
        unassigned={today.unassigned}
        onCall={today.onCall}
        timezone={settings.timezone}
        mayAssign={mayAssign}
      />
    </div>
  )
}

/**
 * "6 jobs · 5 sites · 6 technicians out · 1 not yet assigned", with a zero part dropped. A day with
 * no work says so instead of showing four zeroes.
 */
function summaryLine(today: TodayBoardData): string {
  const { jobs, sites, techniciansOut, unassigned } = today.summary
  if (jobs === 0) return 'Nothing booked today'

  const parts = [`${jobs} job${jobs === 1 ? '' : 's'}`]
  if (sites > 0) parts.push(`${sites} site${sites === 1 ? '' : 's'}`)
  if (techniciansOut > 0) {
    parts.push(`${techniciansOut} technician${techniciansOut === 1 ? '' : 's'} out`)
  }
  if (unassigned > 0) parts.push(`${unassigned} not yet assigned`)
  return parts.join(' · ')
}

/**
 * A technician lands on the same page and gets their own answer: the phone app, not a company-wide
 * board they may not read.
 */
async function FieldBoard() {
  const context = await requireAuth()
  const firstName = context.name.split(' ')[0]

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-title font-semibold text-ink">
          {firstName ? `Hello, ${firstName}` : 'Hello'}
        </h1>
        <p className="mt-1 text-muted">
          Signed in as <strong className="font-medium text-ink">{ROLE_LABELS[context.role]}</strong>.{' '}
          {ROLE_DESCRIPTIONS[context.role]}
        </p>
      </div>
      <section className={cardClass}>
        <h2 className="font-semibold text-ink">Your work</h2>
        <p className="mt-1 text-sm text-muted">
          The company board is for the office. Your jobs are on the phone app, which works without a
          signal once it has synced.
        </p>
        <Link
          href="/m/jobs"
          className="mt-4 inline-block min-h-11 rounded-md bg-accent px-4 py-2 font-medium text-accent-fg hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          Open my jobs
        </Link>
      </section>
    </div>
  )
}
