import { describe, expect, it } from 'vitest'
import type { Role } from '@prisma/client'
import { RuleError } from '@/server/auth/errors'
import type { AuthContext } from '@/server/auth/types'
import {
  acknowledgeReregistration,
  getCrane,
  updateCrane,
} from '@/server/cranes/cranes'
import { updateCustomer } from '@/server/customers/customers'
import { rulesForCraneType } from '@/server/compliance/rules'
import { createSchedule } from '@/server/schedules/schedules'
import { craneFixtures, inRolledBackTx, testSuffix, type Tx } from './helpers'

/**
 * Compliance rules against the real database, inside a transaction that always rolls back (slice 14).
 *
 * The cases that matter are the ones no screen shows: that a dispatcher is offered the in-force
 * rules for a crane type and no others, that a schedule takes its kind and interval from the rule it
 * adopts, and that the changes the brief says may re-register a crane actually raise the prompt.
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

/**
 * Rules are configuration with no write screen, so the test inserts one the way the seed does.
 * `reviewedAt` is the date somebody last checked it against the circular it cites.
 */
function makeRule(tx: Tx, overrides: Partial<Parameters<Tx['complianceRule']['create']>[0]['data']> = {}) {
  return tx.complianceRule.create({
    data: {
      craneType: 'OVERHEAD',
      scheduleType: 'ANNUAL_EXAMINATION',
      intervalMonths: 12,
      requiresAE: true,
      isActive: true,
      sourceReference: `Test rule ${testSuffix()}`,
      reviewedAt: new Date('2026-10-01T00:00:00.000Z'),
      ...overrides,
    },
  })
}

describe('the rule picker', () => {
  it('offers a dispatcher only the rules in force for that kind of crane', async () => {
    await inRolledBackTx(async (tx) => {
      const dispatcher = contextFor(await makeUser(tx, 'DISPATCHER'))
      const live = await makeRule(tx)
      const stopped = await makeRule(tx, { scheduleType: 'LOAD_TEST', isActive: false })
      const otherType = await makeRule(tx, { craneType: 'TOWER' })

      const offered = await rulesForCraneType(dispatcher, 'OVERHEAD', tx)
      const ids = offered.map((row) => row.id)
      expect(ids).toContain(live.id)
      expect(ids).not.toContain(stopped.id)
      expect(ids).not.toContain(otherType.id)
    })
  })
})

describe('a schedule adopting a rule', () => {
  it('takes the kind and interval from the rule and records the citation', async () => {
    await inRolledBackTx(async (tx) => {
      const dispatcher = contextFor(await makeUser(tx, 'DISPATCHER'))
      const { crane } = await craneFixtures(tx)
      const rule = await makeRule(tx)

      // The form's own kind and interval are deliberately wrong: the rule decides both.
      const schedule = await createSchedule(
        dispatcher,
        {
          craneId: crane.id,
          ruleId: rule.id,
          scheduleType: 'MONTHLY_SERVICE',
          intervalMonths: '1',
          lastDoneDate: '2026-01-01',
        },
        tx,
      )

      expect(schedule.scheduleType).toBe('ANNUAL_EXAMINATION')
      expect(schedule.intervalMonths).toBe(12)
      expect(schedule.source).toBe('RULE')
      expect(schedule.ruleId).toBe(rule.id)
      expect(schedule.ruleReference).toBe(rule.sourceReference)
      expect(schedule.requiresAE).toBe(true)
    })
  })

  it('refuses a rule written for a different kind of crane', async () => {
    await inRolledBackTx(async (tx) => {
      const admin = contextFor(await makeUser(tx, 'ADMIN'))
      const { crane } = await craneFixtures(tx) // an OVERHEAD crane
      const rule = await makeRule(tx, { craneType: 'TOWER' })

      await expect(
        createSchedule(
          admin,
          { craneId: crane.id, ruleId: rule.id, scheduleType: 'ANNUAL_EXAMINATION' },
          tx,
        ),
      ).rejects.toThrow(RuleError)
    })
  })

  it('refuses a rule that is no longer in force', async () => {
    await inRolledBackTx(async (tx) => {
      const admin = contextFor(await makeUser(tx, 'ADMIN'))
      const { crane } = await craneFixtures(tx)
      const rule = await makeRule(tx, { effectiveTo: new Date('2025-01-31T00:00:00.000Z') })

      await expect(
        createSchedule(
          admin,
          { craneId: crane.id, ruleId: rule.id, scheduleType: 'ANNUAL_EXAMINATION' },
          tx,
        ),
      ).rejects.toThrow(RuleError)
    })
  })
})

describe('the re-registration prompt', () => {
  it('is raised when the owner or the site changes, and cleared when somebody checks', async () => {
    await inRolledBackTx(async (tx) => {
      const admin = await makeUser(tx, 'ADMIN')
      const context = contextFor(admin)
      const { crane } = await craneFixtures(tx)

      const edit = {
        customerId: crane.customerId,
        siteId: crane.siteId,
        type: crane.type,
        swlKg: '5000',
        assetTag: crane.assetTag,
      }

      // Recording an owner for the first time is itself a change of owner of record.
      const first = { ...edit, ownerEntity: 'Crane Owner Pte Ltd' }
      await updateCrane(context, crane.id, first, tx)
      expect((await getCrane(context, crane.id, tx)).reregistrationRequiredAt).not.toBeNull()

      await acknowledgeReregistration(context, crane.id, tx)

      // ... and the change of owner is what the prompt is for.
      await updateCrane(context, crane.id, { ...first, ownerEntity: 'New Owner Pte Ltd' }, tx)
      const flagged = await getCrane(context, crane.id, tx)
      expect(flagged.reregistrationRequiredAt).not.toBeNull()
      expect(flagged.reregistrationReason).toContain('New Owner Pte Ltd')

      await acknowledgeReregistration(context, crane.id, tx)
      expect((await getCrane(context, crane.id, tx)).reregistrationRequiredAt).toBeNull()

      // A move to another site is the "re-assembled elsewhere" case in brief §7.3.
      const otherSite = await tx.site.create({
        data: { customerId: crane.customerId, name: `Test Site 2 ${testSuffix()}` },
      })
      await updateCrane(
        context,
        crane.id,
        { ...first, ownerEntity: 'New Owner Pte Ltd', siteId: otherSite.id },
        tx,
      )
      const moved = await getCrane(context, crane.id, tx)
      expect(moved.reregistrationReason).toContain('Moved from site')

      await acknowledgeReregistration(context, crane.id, tx)
      const cleared = await getCrane(context, crane.id, tx)
      expect(cleared.reregistrationRequiredAt).toBeNull()
      expect(cleared.reregistrationReason).toBeNull()

      const entry = await tx.auditLog.findFirst({
        where: { entity: 'Crane', entityId: crane.id, action: 'UPDATE', userId: admin.id },
        orderBy: { createdAt: 'desc' },
      })
      expect(entry?.after).toMatchObject({ note: 'Checked for re-registration.' })
    })
  })

  it('is raised on every crane of a customer whose UEN changes', async () => {
    await inRolledBackTx(async (tx) => {
      const admin = contextFor(await makeUser(tx, 'ADMIN'))
      const { crane, customer } = await craneFixtures(tx)

      await updateCustomer(
        admin,
        customer.id,
        { legalName: customer.legalName, uen: '202612345A' },
        tx,
      )

      const flagged = await tx.crane.findUniqueOrThrow({ where: { id: crane.id } })
      expect(flagged.reregistrationRequiredAt).not.toBeNull()
      expect(flagged.reregistrationReason).toContain('202612345A')
    })
  })
})
