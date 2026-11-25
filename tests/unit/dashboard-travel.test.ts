import { describe, expect, it } from 'vitest'
import type { JobStatus } from '@prisma/client'
import { initials, siteTravel, type TravelInput } from '@/server/dashboard/travel'

const START = new Date('2026-03-10T03:00:00.000Z')

function job(overrides: Partial<TravelInput> & { status: JobStatus }): TravelInput {
  return {
    scheduledStart: START,
    onSiteAt: null,
    completedAt: null,
    dispatchedAt: null,
    ...overrides,
  }
}

describe('siteTravel', () => {
  it('reads an in-progress job as on site, at the earliest arrival', () => {
    const at = new Date('2026-03-10T03:10:00.000Z')
    const travel = siteTravel([
      job({ status: 'IN_PROGRESS', onSiteAt: at }),
      job({ status: 'DISPATCHED', dispatchedAt: new Date('2026-03-10T02:00:00.000Z') }),
    ])

    expect(travel.kind).toBe('on-site')
    expect(travel.at).toEqual(at)
  })

  it('reads a dispatched job as left, even beside a finished one', () => {
    const leftAt = new Date('2026-03-10T02:45:00.000Z')
    const travel = siteTravel([
      job({ status: 'DISPATCHED', dispatchedAt: leftAt }),
      job({ status: 'COMPLETED', completedAt: new Date('2026-03-10T02:00:00.000Z') }),
    ])

    expect(travel.kind).toBe('left')
    expect(travel.at).toEqual(leftAt)
  })

  it('reads a site whose jobs are all finished as finished, at the latest completion', () => {
    const early = new Date('2026-03-10T05:00:00.000Z')
    const late = new Date('2026-03-10T06:00:00.000Z')
    const travel = siteTravel([
      job({ status: 'COMPLETED', completedAt: early }),
      job({ status: 'REVIEWED', completedAt: late }),
    ])

    expect(travel.kind).toBe('finished')
    expect(travel.at).toEqual(late)
  })

  it('falls back to due at the earliest scheduled start', () => {
    const travel = siteTravel([
      job({ status: 'SCHEDULED' }),
      job({ status: 'ON_HOLD', scheduledStart: new Date('2026-03-10T04:00:00.000Z') }),
    ])

    expect(travel.kind).toBe('due')
    expect(travel.at).toEqual(START)
  })

  it('does not call a site finished when one job is still scheduled', () => {
    const travel = siteTravel([
      job({ status: 'COMPLETED', completedAt: new Date('2026-03-10T05:00:00.000Z') }),
      job({ status: 'SCHEDULED' }),
    ])

    expect(travel.kind).toBe('due')
  })
})

describe('initials', () => {
  it('takes two initials from a name', () => {
    expect(initials('Ahmad Rahman')).toBe('AR')
    expect(initials('Lim Wei Hong')).toBe('LW')
    expect(initials('Sunil')).toBe('S')
  })
})
