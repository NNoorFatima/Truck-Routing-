import { describe, expect, it } from 'vitest'

import { formatDuration, formatMiles, formatTime } from './format'

describe('formatTime', () => {
  it('shows the time in the viewer zone (tests run in Chicago)', () => {
    expect(formatTime('2026-12-20T14:15:00Z')).toBe('Sun, 8:15 AM CST')
  })
})

describe('formatDuration', () => {
  it.each([
    [8.1667, '8 h 10 min'],
    [0.75, '45 min'],
    [2, '2 h'],
    [1.999, '2 h'], // rounds to the minute without showing "1 h 60 min"
  ])('%s h -> %s', (hours, text) => {
    expect(formatDuration(hours)).toBe(text)
  })
})

describe('formatMiles', () => {
  it.each([
    [1234.56, '1,235 mi'],
    [4.26, '4.3 mi'],
    [0, '0 mi'],
  ])('%s -> %s', (miles, text) => {
    expect(formatMiles(miles)).toBe(text)
  })
})
