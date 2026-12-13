import { describe, expect, it } from 'vitest'
import { shouldCompleteOnReport } from '@/server/jobs/status'
import { planVisitSchema } from '@/lib/validation/schedule'

/**
 * The two rules behind "fewer clicks": a planned visit, and a job that finishes itself when the last
 * report lands. Both are pure, so they are tested without a database — the sync path and the office
 * page both call these, and the point is that they cannot disagree.
 */

describe('whether a report completes the job', () => {
  const cranes = ['crane-a', 'crane-b']

  it('waits while a crane is unreported', () => {
    expect(shouldCompleteOnReport('IN_PROGRESS', cranes, ['crane-a'])).toBe(false)
  })

  it('completes when every crane has a report', () => {
    expect(shouldCompleteOnReport('IN_PROGRESS', cranes, cranes)).toBe(true)
  })

  it('treats the crane as the unit, not its type — two cranes of one type both count', () => {
    // The two ids are the same crane type; that must not shorten the wait.
    expect(shouldCompleteOnReport('DISPATCHED', cranes, ['crane-a'])).toBe(false)
    expect(shouldCompleteOnReport('DISPATCHED', cranes, cranes)).toBe(true)
  })

  it('only fires from dispatched or in progress', () => {
    expect(shouldCompleteOnReport('SCHEDULED', cranes, cranes)).toBe(false)
    expect(shouldCompleteOnReport('COMPLETED', cranes, cranes)).toBe(false)
    expect(shouldCompleteOnReport('REVIEWED', cranes, cranes)).toBe(false)
    expect(shouldCompleteOnReport('DISPATCHED', cranes, cranes)).toBe(true)
    expect(shouldCompleteOnReport('IN_PROGRESS', cranes, cranes)).toBe(true)
  })

  it('does nothing for a job with no cranes', () => {
    expect(shouldCompleteOnReport('IN_PROGRESS', [], [])).toBe(false)
  })
})

describe('planning a visit', () => {
  const valid = {
    scheduledStart: '2026-12-01T08:00',
    scheduledEnd: '2026-12-01T10:30',
    technicianId: 'tech-1',
  }

  it('accepts a span and a technician', () => {
    expect(planVisitSchema.safeParse(valid).success).toBe(true)
  })

  it('rejects an end before the start', () => {
    const result = planVisitSchema.safeParse({ ...valid, scheduledEnd: '2026-12-01T07:00' })
    expect(result.success).toBe(false)
  })

  it('rejects a date without a time — the reschedule service reads wall clock', () => {
    const result = planVisitSchema.safeParse({ ...valid, scheduledStart: '2026-12-01' })
    expect(result.success).toBe(false)
  })

  it('requires a technician', () => {
    expect(planVisitSchema.safeParse({ ...valid, technicianId: '' }).success).toBe(false)
  })

  it('requires a reason when an assignment warning is overridden', () => {
    expect(planVisitSchema.safeParse({ ...valid, override: 'on' }).success).toBe(false)
    expect(
      planVisitSchema.safeParse({ ...valid, override: 'on', overrideReason: 'Cover arranged' }).success,
    ).toBe(true)
  })
})
