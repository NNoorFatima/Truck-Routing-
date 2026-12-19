import { useId, useState, type FormEvent } from 'react'

import type { ApiError } from '../../api/client'
import type { IntervalMiles, TripRequest } from '../../types/trip'
import { localInputToIso, nextQuarterHour, toLocalInputValue } from '../../utils/time'
import { PlaceInput } from './PlaceInput'
import {
  MAX_DAYS_AHEAD, MAX_LOAD_LB, validateTrip, type TripFormErrors, type TripFormField,
  type TripFormValues,
} from './validation'
import './trip-form.css'

const INTERVALS: IntervalMiles[] = [10, 25, 50]

// Form field name -> API field name, for showing the server's own messages.
const SERVER_FIELDS: Record<TripFormField, string> = {
  origin: 'origin', destination: 'destination', departure: 'departure', load: 'load_lb',
}

interface Props {
  onSubmit: (trip: TripRequest) => void
  busy?: boolean
  serverError?: ApiError | null
}

export function TripForm({ onSubmit, busy = false, serverError = null }: Props) {
  const ids = { departure: useId(), load: useId(), interval: useId() }
  const [values, setValues] = useState<TripFormValues>(() => ({
    origin: null,
    destination: null,
    departure: toLocalInputValue(nextQuarterHour()),
    load: '',
    interval: 25,
  }))
  const [errors, setErrors] = useState<TripFormErrors>({})
  // The date picker's limits, worked out once when the form appears.
  const [limits] = useState(() => {
    const now = Date.now()
    return {
      min: toLocalInputValue(new Date(now - 60 * 60 * 1000)),
      max: toLocalInputValue(new Date(now + MAX_DAYS_AHEAD * 24 * 60 * 60 * 1000)),
    }
  })
  const [touched, setTouched] = useState(false)

  function update<K extends keyof TripFormValues>(key: K, value: TripFormValues[K]) {
    const next = { ...values, [key]: value }
    setValues(next)
    // After the first submit, re-check as the driver fixes things.
    if (touched) setErrors(validateTrip(next))
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    const found = validateTrip(values)
    setErrors(found)
    if (Object.keys(found).length > 0) return

    onSubmit({
      origin: values.origin!,
      destination: values.destination!,
      departure: localInputToIso(values.departure)!,
      load_lb: Number(values.load),
      interval_miles: values.interval,
    })
  }

  // A local message wins; otherwise show what the server said about that field.
  const message = (field: TripFormField) =>
    errors[field] ?? serverError?.fieldMessage(SERVER_FIELDS[field])

  return (
    <form className="trip-form" onSubmit={handleSubmit} noValidate aria-label="Plan a trip">
      <PlaceInput
        label="From"
        placeholder="City or address"
        value={values.origin}
        onChange={(place) => update('origin', place)}
        error={message('origin')}
      />

      <button
        type="button"
        className="swap-button"
        aria-label="Swap origin and destination"
        title="Swap origin and destination"
        onClick={() => {
          const next = { ...values, origin: values.destination, destination: values.origin }
          setValues(next)
          if (touched) setErrors(validateTrip(next))
        }}
      >
        ⇅
      </button>

      <PlaceInput
        label="To"
        placeholder="City or address"
        value={values.destination}
        onChange={(place) => update('destination', place)}
        error={message('destination')}
      />

      <div className="field-row">
        <div className="field">
          <label htmlFor={ids.departure}>Departure</label>
          <input
            id={ids.departure}
            type="datetime-local"
            value={values.departure}
            min={limits.min}
            max={limits.max}
            onChange={(event) => update('departure', event.target.value)}
            aria-invalid={message('departure') ? true : undefined}
            aria-describedby={message('departure') ? `${ids.departure}-error` : undefined}
          />
          {message('departure') && (
            <p id={`${ids.departure}-error`} className="field-error">{message('departure')}</p>
          )}
        </div>

        <div className="field">
          <label htmlFor={ids.load}>Load (lb)</label>
          <input
            id={ids.load}
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_LOAD_LB}
            step={500}
            placeholder="e.g. 42000"
            value={values.load}
            onChange={(event) => update('load', event.target.value)}
            aria-invalid={message('load') ? true : undefined}
            aria-describedby={message('load') ? `${ids.load}-error` : undefined}
          />
          {message('load') && <p id={`${ids.load}-error`} className="field-error">{message('load')}</p>}
        </div>
      </div>

      <fieldset className="field interval-picker">
        <legend id={ids.interval}>Weather check every</legend>
        <div className="segmented" role="radiogroup" aria-labelledby={ids.interval}>
          {INTERVALS.map((miles) => (
            <label key={miles} className={values.interval === miles ? 'segment selected' : 'segment'}>
              <input
                type="radio"
                name="interval"
                value={miles}
                checked={values.interval === miles}
                onChange={() => update('interval', miles)}
              />
              {miles} mi
            </label>
          ))}
        </div>
      </fieldset>

      <button type="submit" className="primary-button" disabled={busy}>
        {busy ? 'Planning routes…' : 'Find safest route'}
      </button>
    </form>
  )
}
