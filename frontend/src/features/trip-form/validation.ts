// Checks run in the browser before sending, so mistakes show at once.
// The limits match the backend (routing/serializers.py); the server still checks everything.

import { ApiError } from '../../api/client'
import type { IntervalMiles, Place } from '../../types/trip'
import { localInputToIso } from '../../utils/time'

export const MAX_LOAD_LB = 80_000
export const MAX_DAYS_AHEAD = 7
const PAST_GRACE_MS = 60 * 60 * 1000

export interface TripFormValues {
  origin: Place | null
  destination: Place | null
  departure: string // datetime-local value, e.g. "2026-12-20T08:00"
  load: string // as typed, so a half-typed number isn't lost
  interval: IntervalMiles
}

export type TripFormField = 'origin' | 'destination' | 'departure' | 'load'
export type TripFormErrors = Partial<Record<TripFormField, string>>

// Form field -> API field name, for showing the server's own messages under the fields.
export const SERVER_FIELDS: Record<TripFormField, string> = {
  origin: 'origin', destination: 'destination', departure: 'departure', load: 'load_lb',
}

/**
 * The part of a server error that needs a banner, or null when every problem shows under a field.
 * A field the form has no message spot for (e.g. interval_miles) would otherwise go unseen.
 */
export function bannerError(error: ApiError | null): ApiError | null {
  if (!error) return null
  const fields = Object.keys(error.fields)
  if (fields.length === 0) return error
  const shown = Object.values(SERVER_FIELDS)
  const other = fields.find((field) => !shown.includes(field))
  return other ? new ApiError(error.fieldMessage(other) ?? error.message, error.status) : null
}

export function validateTrip(values: TripFormValues, now: Date = new Date()): TripFormErrors {
  const errors: TripFormErrors = {}

  if (!values.origin) errors.origin = 'Pick a starting place from the list.'
  if (!values.destination) errors.destination = 'Pick a destination from the list.'
  if (values.origin && values.destination && samePlace(values.origin, values.destination)) {
    errors.destination = 'Destination must be at least 1 mile from the origin.'
  }

  const iso = localInputToIso(values.departure)
  if (!iso) {
    errors.departure = 'Choose a departure date and time.'
  } else {
    const time = new Date(iso).getTime()
    if (time < now.getTime() - PAST_GRACE_MS) {
      errors.departure = 'Departure cannot be in the past.'
    } else if (time > now.getTime() + MAX_DAYS_AHEAD * 24 * 60 * 60 * 1000) {
      errors.departure = `Departure must be within the next ${MAX_DAYS_AHEAD} days.`
    }
  }

  const load = values.load.trim() === '' ? NaN : Number(values.load)
  if (Number.isNaN(load)) {
    errors.load = 'Enter the load in pounds.'
  } else if (load < 0) {
    errors.load = 'Load cannot be negative.'
  } else if (load > MAX_LOAD_LB) {
    errors.load = `Load cannot be more than ${MAX_LOAD_LB.toLocaleString('en-US')} lb (the US truck weight limit).`
  }

  return errors
}

// About 1 mile: a degree of latitude is ~69 miles.
function samePlace(a: Place, b: Place): boolean {
  const milesPerDegLon = 69 * Math.cos((a.lat * Math.PI) / 180)
  const dy = (a.lat - b.lat) * 69
  const dx = (a.lon - b.lon) * milesPerDegLon
  return Math.hypot(dx, dy) < 1
}
