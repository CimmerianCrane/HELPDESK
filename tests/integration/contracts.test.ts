import { describe, expect, it } from 'vitest'
import type { Role } from '@prisma/client'
import { ForbiddenError, NotFoundError, ValidationError } from '@/server/auth/errors'
import type { AuthContext } from '@/server/auth/types'
import {
  contractCraneOptions,
  createContract,
  listCustomerContracts,
  retireContract,
  updateContract,
} from '@/server/contracts/contracts'
import { createJob } from '@/server/jobs/jobs'
import { craneFixtures, inRolledBackTx, testSuffix, type Tx } from './helpers'

/**
 * Contracts against the real database, inside a transaction that always rolls back (slice 29).
 *
 * What a screen cannot show: that a job raised while an agreement covers it records the contract,
 * that a contract can only cover this customer's cranes, that retiring keeps the row for the jobs
 * that name it, and who may read and write one.
 */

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
      email: `${role.toLowerCase()}-${suffix}@example.test`,
      name: `${role} ${suffix}`,
      role,
      passwordHash: 'placeholder-not-a-real-hash',
    },
  })
}

function contractInput(overrides: Record<string, unknown> = {}) {
  return {
    type: 'AMC',
    reference: '',
    startDate: '2026-01-01',
    endDate: '',
    renewalDate: '',
    includedVisits: '',
    scopeNotes: '',
    coveredCraneIds: '',
    ...overrides,
  }
}

describe('contracts', () => {
  it('records the contract an agreement covers a job with', async () => {
    await inRolledBackTx(async (tx) => {
      const admin = contextFor(await makeUser(tx, 'ADMIN'))
      const base = await craneFixtures(tx)

      const contract = await createContract(admin, base.customer.id, contractInput(), tx)

      const job = await createJob(
        admin,
        {
          customerId: base.customer.id,
          jobTypeId: base.jobType.id,
          craneIds: [base.crane.id],
          priority: 'P1',
        },
        tx,
      )
      const stored = await tx.job.findUniqueOrThrow({
        where: { id: job.id },
        select: { contractId: true },
      })
      expect(stored.contractId).toBe(contract.id)
    })
  })

  it('applies a contract naming cranes only to jobs on one of them', async () => {
    await inRolledBackTx(async (tx) => {
      const admin = contextFor(await makeUser(tx, 'ADMIN'))
      const base = await craneFixtures(tx)
      const other = await tx.crane.create({
        data: {
          siteId: base.site.id,
          customerId: base.customer.id,
          assetTag: `TAG2-${base.suffix}`,
          qrValue: `QR2-${base.suffix}`,
          type: 'OVERHEAD',
          swlKg: 5000,
        },
      })
      const contract = await createContract(
        admin,
        base.customer.id,
        contractInput({ coveredCraneIds: [base.crane.id] }),
        tx,
      )

      const covered = await createJob(
        admin,
        {
          customerId: base.customer.id,
          jobTypeId: base.jobType.id,
          craneIds: [base.crane.id],
          priority: 'P1',
        },
        tx,
      )
      const uncovered = await createJob(
        admin,
        {
          customerId: base.customer.id,
          jobTypeId: base.jobType.id,
          craneIds: [other.id],
          priority: 'P1',
        },
        tx,
      )

      const contractOf = async (id: string) =>
        (await tx.job.findUniqueOrThrow({ where: { id }, select: { contractId: true } })).contractId
      expect(await contractOf(covered.id)).toBe(contract.id)
      expect(await contractOf(uncovered.id)).toBeNull()
    })
  })

  it('refuses to cover a crane belonging to another customer', async () => {
    await inRolledBackTx(async (tx) => {
      const admin = contextFor(await makeUser(tx, 'ADMIN'))
      const mine = await craneFixtures(tx)
      const theirs = await craneFixtures(tx)

      await expect(
        createContract(
          admin,
          mine.customer.id,
          contractInput({ coveredCraneIds: [theirs.crane.id] }),
          tx,
        ),
      ).rejects.toBeInstanceOf(ValidationError)

      const options = await contractCraneOptions(admin, mine.customer.id, tx)
      expect(options.map((crane) => crane.id)).toEqual([mine.crane.id])
    })
  })

  it('retires rather than deletes, so a job that names it still resolves', async () => {
    await inRolledBackTx(async (tx) => {
      const admin = contextFor(await makeUser(tx, 'ADMIN'))
      const base = await craneFixtures(tx)
      const contract = await createContract(admin, base.customer.id, contractInput(), tx)

      await retireContract(admin, base.customer.id, contract.id, tx)

      expect(await listCustomerContracts(admin, base.customer.id, tx)).toEqual([])
      expect(await tx.contract.findUniqueOrThrow({ where: { id: contract.id } })).toMatchObject({
        deletedAt: expect.any(Date),
      })
      await expect(
        updateContract(admin, base.customer.id, contract.id, contractInput(), tx),
      ).rejects.toBeInstanceOf(NotFoundError)
    })
  })

  it('lets finance read a contract and dispatch write one, but nobody else', async () => {
    await inRolledBackTx(async (tx) => {
      const admin = contextFor(await makeUser(tx, 'ADMIN'))
      const finance = contextFor(await makeUser(tx, 'FINANCE'))
      const base = await craneFixtures(tx)
      await createContract(admin, base.customer.id, contractInput(), tx)

      expect(await listCustomerContracts(finance, base.customer.id, tx)).toHaveLength(1)

      expect(
        await createContract(contextFor(await makeUser(tx, 'DISPATCHER')), base.customer.id, contractInput(), tx),
      ).toBeTruthy()

      for (const role of ['TECHNICIAN', 'STOREKEEPER', 'FINANCE'] as const) {
        const context = contextFor(await makeUser(tx, role))
        await expect(
          createContract(context, base.customer.id, contractInput(), tx),
        ).rejects.toBeInstanceOf(ForbiddenError)
      }
    })
  })
})
