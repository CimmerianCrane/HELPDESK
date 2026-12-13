import { describe, expect, it } from 'vitest'
import { formatLongDate, formatTime } from '@/lib/format'

describe('formatLongDate', () => {
  it('writes the long form in the operating timezone', () => {
    // 2026-11-25T00:30Z is still 25 November in Singapore.
    expect(formatLongDate(new Date('2026-11-24T16:30:00.000Z'), 'Asia/Singapore')).toBe(
      'Wednesday, 25 November 2026',
    )
  })
})

describe('formatTime', () => {
  it('writes the 24-hour clock in the operating timezone', () => {
    expect(formatTime(new Date('2026-03-10T00:00:00.000Z'), 'Asia/Singapore')).toBe('08:00')
  })
})
