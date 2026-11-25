import { afterAll, describe, expect, it } from 'vitest'
import type { Role } from '@prisma/client'
import { ForbiddenError } from '@/server/auth/errors'
import type { AuthContext } from '@/server/auth/types'
import { listUpcomingRenewals } from '@/server/contracts/contracts'
import { deleteUsersByEmailPrefix, db, inRolledBackTx, testSuffix, type Tx } from './helpers'

/**
 * The renewal board (slice 30), against the real database: what a contract's renewal date means to
 * the customers list, and who may read it.
 */

const PREFIX = 'renewals-'

afterAll(async () => {
  await deleteUsersByEmailPrefix(PREFIX)
  await db.$disconnect()
})

function contextFor(
  user: { id: string; name: string; email: string; role: Role },
  overrides: Partial<AuthContext> = {},
): AuthContext {
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    technicianId: null,
    ip: '203.0.113.7',
    userAgent: 'vitest',
    ...overrides,
  }
}

async function makeUser(tx: Tx, role: Role) {
  const suffix = testSuffix()
  return tx.user.create({
    data: {
      email: `${PREFIX}${role.toLowerCase()}-${suffix}@example.test`,
      name: `${role} ${suffix}`,
      role,
      passwordHash: 'placeholder-not-a-real-hash',
    },
  })
}

function companyInput(overrides: Record<string, unknown> = {}) {
  return {
    responseP1: '20',
    resolutionP1: '120',
    responseP2: '60',
    resolutionP2: '240',
    responseP3: '240',
    resolutionP3: '1440',
    responseP4: '720',
    resolutionP4: '3600',
    ...overrides,
  }
}

describe('the renewal board', () => {
  async function customerWithRenewal(tx: Tx, renewalDate: string) {
    const suffix = testSuffix()
    const customer = await tx.customer.create({
      data: { legalName: `Renewal ${suffix}`, status: 'ACTIVE' },
    })
    await tx.contract.create({
      data: {
        customerId: customer.id,
        type: 'AMC',
        reference: `REF-${suffix}`,
        renewalDate: new Date(`${renewalDate}T00:00:00.000Z`),
      },
    })
    return customer
  }

  it('lists what renews inside the window or is overdue, soonest first, and drops the rest', async () => {
    const admin = contextFor(await makeUser(db, 'ADMIN'))

    await inRolledBackTx(async (tx) => {
      const now = new Date('2026-10-29T09:30:00.000Z')
      const overdue = await customerWithRenewal(tx, '2026-10-01')
      const soon = await customerWithRenewal(tx, '2026-12-01')
      const distant = await customerWithRenewal(tx, '2027-06-01')

      const rows = (await listUpcomingRenewals(admin, tx, now)).filter(
        (row) =>
          row.customer.id === overdue.id ||
          row.customer.id === soon.id ||
          row.customer.id === distant.id,
      )

      expect(rows.map((row) => row.customer.id)).toEqual([overdue.id, soon.id])
      expect(rows[0]).toMatchObject({ state: 'overdue', daysUntil: -28 })
      expect(rows[1]).toMatchObject({ state: 'due' })
      expect(rows[1]!.daysUntil).toBeGreaterThan(0)
    })
  })

  it('does not show a retired contract', async () => {
    const admin = contextFor(await makeUser(db, 'ADMIN'))

    await inRolledBackTx(async (tx) => {
      const customer = await customerWithRenewal(tx, '2026-11-15')
      await tx.contract.updateMany({
        where: { customerId: customer.id },
        data: { deletedAt: new Date() },
      })

      const rows = await listUpcomingRenewals(admin, tx, new Date('2026-10-29T00:00:00.000Z'))
      expect(rows.some((row) => row.customer.id === customer.id)).toBe(false)
    })
  })

  it('is readable by every role that reads the customer list, and refused to one that does not', async () => {
    for (const role of ['DISPATCHER', 'FINANCE'] as const) {
      // Same gate as `/customers` itself: if a role reaches that page, it reaches this board.
      const context = contextFor(await makeUser(db, role))
      await expect(listUpcomingRenewals(context)).resolves.toBeInstanceOf(Array)
    }

    const technician = contextFor(await makeUser(db, 'TECHNICIAN'))
    await expect(listUpcomingRenewals(technician)).rejects.toBeInstanceOf(ForbiddenError)
  })
})
