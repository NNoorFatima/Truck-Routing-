import { afterEach, describe, expect, it } from 'vitest'

import { localInputToIso, nextQuarterHour, toLocalInputValue } from './time'

// Tests run in America/Chicago (see vite.config.ts): UTC-6 in winter, UTC-5 in summer.

describe('localInputToIso', () => {
  it('adds the winter offset', () => {
    expect(localInputToIso('2026-12-20T08:00')).toBe('2026-12-20T08:00:00-06:00')
  })

  it('adds the summer (daylight saving) offset for a summer date', () => {
    expect(localInputToIso('2026-07-01T08:00')).toBe('2026-07-01T08:00:00-05:00')
  })

  it('in the hour skipped when clocks go forward, sends the time the browser moved it to', () => {
    // 2:30 AM on 8 March 2026 does not exist in Chicago; the browser reads it as 3:30 AM CDT.
    const iso = localInputToIso('2026-03-08T02:30')!
    expect(iso).toBe('2026-03-08T03:30:00-05:00')
    expect(new Date(iso).getTime()).toBe(new Date('2026-03-08T02:30').getTime())
  })

  it('names the same moment as the local time', () => {
    const iso = localInputToIso('2026-12-20T08:00')!
    expect(new Date(iso).toISOString()).toBe('2026-12-20T14:00:00.000Z')
  })

  it.each(['', '2026-12-20', 'tomorrow', '2026-13-45T99:99'])('rejects %j', (value) => {
    expect(localInputToIso(value)).toBeNull()
  })

  describe('in a half-hour time zone', () => {
    const original = process.env.TZ
    afterEach(() => {
      process.env.TZ = original
    })

    it('keeps the minutes of the offset (Newfoundland, UTC-3:30)', () => {
      process.env.TZ = 'America/St_Johns'
      expect(localInputToIso('2026-12-20T08:00')).toBe('2026-12-20T08:00:00-03:30')
    })
  })
})

describe('toLocalInputValue', () => {
  it('formats in local time with leading zeros', () => {
    expect(toLocalInputValue(new Date('2026-03-05T14:07:00Z'))).toBe('2026-03-05T08:07')
  })

  it('round-trips with localInputToIso', () => {
    const date = new Date('2026-12-20T14:00:00Z')
    expect(new Date(localInputToIso(toLocalInputValue(date))!)).toEqual(date)
  })
})

describe('nextQuarterHour', () => {
  it.each([
    ['08:00:00', '08:15'],
    ['08:01:30', '08:15'],
    ['08:14:59', '08:15'],
    ['08:15:00', '08:30'],
    ['08:50:00', '09:00'],
    ['23:50:00', '00:00'], // rolls over to the next day
  ])('%s -> %s', (time, expected) => {
    const next = nextQuarterHour(new Date(`2026-12-20T${time}`))
    expect(toLocalInputValue(next).slice(11)).toBe(expected)
  })
})
