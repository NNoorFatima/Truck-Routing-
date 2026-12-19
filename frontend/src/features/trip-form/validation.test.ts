import { describe, expect, it } from 'vitest'

import type { Place } from '../../types/trip'
import { validateTrip, type TripFormValues } from './validation'

const NOW = new Date('2026-12-20T14:00:00Z') // 08:00 in Chicago, where tests run
const DALLAS: Place = { label: 'Dallas, Texas, US', lat: 32.78, lon: -96.8 }
const CHICAGO: Place = { label: 'Chicago, Illinois, US', lat: 41.88, lon: -87.62 }

function form(changes: Partial<TripFormValues> = {}): TripFormValues {
  return {
    origin: DALLAS, destination: CHICAGO, departure: '2026-12-20T09:00', load: '42000', interval: 25,
    ...changes,
  }
}

describe('validateTrip', () => {
  it('accepts a complete trip', () => {
    expect(validateTrip(form(), NOW)).toEqual({})
  })

  it('needs both places picked from the list', () => {
    expect(validateTrip(form({ origin: null, destination: null }), NOW)).toEqual({
      origin: 'Pick a starting place from the list.',
      destination: 'Pick a destination from the list.',
    })
  })

  it('refuses the same place twice', () => {
    const nearby = { ...DALLAS, label: 'Dallas again', lat: 32.785 }
    expect(validateTrip(form({ destination: nearby }), NOW).destination)
      .toBe('Destination must be at least 1 mile from the origin.')
  })

  it.each([
    ['', 'Choose a departure date and time.'],
    ['2026-12-20T06:30', 'Departure cannot be in the past.'], // 90 minutes ago
    ['2026-12-28T09:00', 'Departure must be within the next 7 days.'],
  ])('departure %j -> %s', (departure, message) => {
    expect(validateTrip(form({ departure }), NOW).departure).toBe(message)
  })

  it.each(['2026-12-20T07:30', '2026-12-27T07:59'])('allows departure %s (window edges)', (departure) => {
    expect(validateTrip(form({ departure }), NOW).departure).toBeUndefined()
  })

  it.each([
    ['', 'Enter the load in pounds.'],
    ['heavy', 'Enter the load in pounds.'],
    ['-1', 'Load cannot be negative.'],
    ['80001', 'Load cannot be more than 80,000 lb (the US truck weight limit).'],
  ])('load %j -> %s', (load, message) => {
    expect(validateTrip(form({ load }), NOW).load).toBe(message)
  })

  it.each(['0', '80000', '42000.5'])('allows load %s', (load) => {
    expect(validateTrip(form({ load }), NOW).load).toBeUndefined()
  })
})
