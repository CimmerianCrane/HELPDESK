import { describe, expect, it } from 'vitest'
import type { Role } from '@prisma/client'
import type { AuthContext } from '@/server/auth/types'
import { dashboardSummary } from '@/server/dashboard/dashboard'
import { jobFixtures, testSuffix, type Tx } from './helpers'

/**
 * The day board: today's jobs grouped by site, the crew on them, the derived travel state, and who
 * holds the phone tonight.
 *
 * These are integration tests because the answers come from different tables — `Job.scheduledStart`,
 * `JobTechnician`, `JobStatusHistory` and `OnCallShift` — and the questions worth asking are whether
 * they agree with the operating clock.
 */

function contextFor(userId: string, role: Role = 'DISPATCHER'): AuthContext {
  return {
    userId,
    name: 'Board tester',
    email: `board-${testSuffix()}@example.test`,
    role,
    technicianId: null,
    ip: '203.0.113.9',
    userAgent: 'vitest',
  }
}

async function dispatcher(tx: Tx) {
  const suffix = testSuffix()
  const user = await tx.user.create({
    data: {
      email: `board-${suffix}@example.test`,
      name: 'Board tester',
      role: 'DISPATCHER',
      passwordHash: 'placeholder-not-a-real-hash',
    },
  })
  return contextFor(user.id)
}

describe('dashboardSummary', () => {
  it('puts a visit scheduled today on today’s board and one tomorrow off it', async () => {
    await inRolledBack(async (tx) => {
      const context = await dispatcher(tx)
      const { customer, site, jobType } = await jobFixtures(tx)

      // 10:00 and 11:00 Singapore today. The date is built from the zone, not from the server's clock.
      const now = new Date('2026-03-10T02:00:00.000Z') // 10:00 SGT
      const todayAt = new Date('2026-03-10T03:00:00.000Z') // 11:00 SGT
      const tomorrowAt = new Date('2026-03-11T03:00:00.000Z')

      for (const [number, scheduledStart] of [
        ['BOARD-TODAY', todayAt],
        ['BOARD-TOMORROW', tomorrowAt],
      ] as const) {
        await tx.job.create({
          data: {
            number,
            jobTypeId: jobType.id,
            customerId: customer.id,
            siteId: site.id,
            status: 'SCHEDULED',
            priority: 'P3',
            scheduledStart,
          },
        })
      }

      const board = await dashboardSummary(context, tx, now)
      const numbers = [
        ...board.board.flatMap((site) => site.jobs.map((job) => job.number)),
        ...board.unassigned.map((job) => job.number),
      ]

      expect(numbers).toContain('BOARD-TODAY')
      expect(numbers).not.toContain('BOARD-TOMORROW')
    })
  })

  it('names who holds the phone tonight, and only them', async () => {
    await inRolledBack(async (tx) => {
      const context = await dispatcher(tx)
      const suffix = testSuffix()
      // 10:00 SGT: tonight is 18:00 today to 08:00 tomorrow.
      const now = new Date('2026-03-10T02:00:00.000Z')

      async function technician(name: string) {
        const user = await tx.user.create({
          data: {
            email: `${name}-${suffix}@example.test`,
            name,
            role: 'TECHNICIAN',
            passwordHash: 'placeholder-not-a-real-hash',
          },
        })
        return tx.technician.create({ data: { userId: user.id, employeeNo: `${name}-${suffix}` } })
      }

      const onCall = await technician('Oncall')
      const daytime = await technician('Daytime')

      await tx.onCallShift.create({
        data: {
          technicianId: onCall.id,
          startAt: new Date('2026-03-10T10:00:00.000Z'), // 18:00 SGT
          endAt: new Date('2026-03-11T00:00:00.000Z'), // 08:00 SGT next day
        },
      })
      await tx.onCallShift.create({
        data: {
          technicianId: daytime.id,
          startAt: new Date('2026-03-10T00:00:00.000Z'), // 08:00 SGT
          endAt: new Date('2026-03-10T08:00:00.000Z'), // 16:00 SGT — before tonight
        },
      })

      const board = await dashboardSummary(context, tx, now)
      const names = board.onCall.map((shift) => shift.technicianName)

      expect(names).toContain('Oncall')
      expect(names).not.toContain('Daytime')
    })
  })

  it('groups the day by site, dedupes the crew, and derives travel from job state', async () => {
    await inRolledBack(async (tx) => {
      const context = await dispatcher(tx)
      const { customer, site, jobType } = await jobFixtures(tx)
      const suffix = testSuffix()
      const now = new Date('2026-03-10T02:00:00.000Z') // 10:00 SGT
      const at = new Date('2026-03-10T03:00:00.000Z') // 11:00 SGT
      const dispatchedAt = new Date(now.getTime() + 15 * 60_000)
      const onSiteAt = new Date(now.getTime() + 30 * 60_000)

      const techUser = await tx.user.create({
        data: {
          email: `crew-${suffix}@example.test`,
          name: 'Ahmad Rahman',
          role: 'TECHNICIAN',
          passwordHash: 'placeholder-not-a-real-hash',
        },
      })
      const tech = await tx.technician.create({
        data: { userId: techUser.id, employeeNo: `crew-${suffix}` },
      })

      await tx.job.create({
        data: {
          number: `BOARD-LEFT-${suffix}`,
          jobTypeId: jobType.id,
          customerId: customer.id,
          siteId: site.id,
          status: 'DISPATCHED',
          priority: 'P3',
          scheduledStart: at,
          technicians: { create: { technicianId: tech.id, isLead: true } },
          statusHistory: {
            create: { fromStatus: 'SCHEDULED', toStatus: 'DISPATCHED', changedAt: dispatchedAt },
          },
        },
      })
      await tx.job.create({
        data: {
          number: `BOARD-SAME-SITE-${suffix}`,
          jobTypeId: jobType.id,
          customerId: customer.id,
          siteId: site.id,
          status: 'SCHEDULED',
          priority: 'P3',
          scheduledStart: new Date(at.getTime() + 3_600_000),
          technicians: { create: { technicianId: tech.id } },
        },
      })

      const secondSite = await tx.site.create({
        data: { customerId: customer.id, name: `Board second ${suffix}` },
      })
      await tx.job.create({
        data: {
          number: `BOARD-ONSITE-${suffix}`,
          jobTypeId: jobType.id,
          customerId: customer.id,
          siteId: secondSite.id,
          status: 'IN_PROGRESS',
          priority: 'P3',
          scheduledStart: at,
          onSiteAt,
          technicians: { create: { technicianId: tech.id } },
        },
      })

      const board = await dashboardSummary(context, tx, now)
      const here = board.board.find((entry) => entry.siteId === site.id)
      expect(here?.jobs.map((job) => job.number)).toEqual(
        expect.arrayContaining([`BOARD-LEFT-${suffix}`, `BOARD-SAME-SITE-${suffix}`]),
      )
      // One technician on two jobs is one avatar.
      expect(here?.crew).toHaveLength(1)
      expect(here?.crew[0]).toEqual(
        expect.objectContaining({ name: 'Ahmad Rahman', initials: 'AR', isLead: true }),
      )
      // Dispatched beats scheduled: the crew has left.
      expect(here?.travel.kind).toBe('left')
      expect(here?.travel.at.getTime()).toBe(dispatchedAt.getTime())

      const there = board.board.find((entry) => entry.siteId === secondSite.id)
      expect(there?.travel.kind).toBe('on-site')
      expect(there?.travel.at.getTime()).toBe(onSiteAt.getTime())
    })
  })

  it('puts a job nobody is assigned to in the rail, not on a site card', async () => {
    await inRolledBack(async (tx) => {
      const context = await dispatcher(tx)
      const { customer, site, jobType } = await jobFixtures(tx)
      const suffix = testSuffix()
      const now = new Date('2026-03-10T02:00:00.000Z')
      const at = new Date('2026-03-10T03:00:00.000Z')

      const number = `BOARD-NOBODY-${suffix}`
      await tx.job.create({
        data: {
          number,
          jobTypeId: jobType.id,
          customerId: customer.id,
          siteId: site.id,
          status: 'SCHEDULED',
          priority: 'P3',
          scheduledStart: at,
        },
      })

      const board = await dashboardSummary(context, tx, now)
      expect(board.unassigned.map((job) => job.number)).toContain(number)
      expect(board.board.find((entry) => entry.siteId === site.id)).toBeUndefined()
      expect(board.summary.unassigned).toBeGreaterThanOrEqual(1)
    })
  })

  it('refuses a caller with no office board', async () => {
    await inRolledBack(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: `board-tech-${testSuffix()}@example.test`,
          name: 'Phone only',
          role: 'TECHNICIAN',
          passwordHash: 'placeholder-not-a-real-hash',
        },
      })

      await expect(dashboardSummary(contextFor(user.id, 'TECHNICIAN'), tx)).rejects.toThrow(
        /forbidden|permission/i,
      )
    })
  })
})

/** The file's own wrapper, so each test is one read against a rolled-back transaction. */
async function inRolledBack<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const { inRolledBackTx } = await import('./helpers')
  return inRolledBackTx(fn)
}
