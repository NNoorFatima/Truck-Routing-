import { useEffect, useRef, useState } from 'react'

import { Icon } from '../../components/Icon'
import { LOCALE } from '../../utils/format'
import { toLocalInputValue } from '../../utils/time'
import { MAX_DAYS_AHEAD } from './validation'

// The browser's own date-time popup can't be styled, so this one matches the rest of the form.
// Values use the datetime-local format ("2026-12-20T08:15", local time), which also sorts as text.

const STEP_MINUTES = 15
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

interface Props {
  id: string
  labelId: string // the visible label; with the value it names the button for screen readers
  value: string
  min: string
  max: string
  onChange: (value: string) => void
  onOpen?: () => void // lets the form refresh min/max, so a form left open for hours isn't stale
  invalid?: boolean
  describedBy?: string
}

const dayOf = (value: string) => value.slice(0, 10)
const timeOf = (value: string) => value.slice(11, 16)

function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

const monthOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1)
const addMonths = (month: Date, n: number) => new Date(month.getFullYear(), month.getMonth() + n, 1)

/** The whole month in Monday-first weeks, padded with the days of the months either side. */
function monthDays(month: Date): Date[] {
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0)
  const start = addDays(month, -((month.getDay() + 6) % 7))
  const end = addDays(last, 6 - ((last.getDay() + 6) % 7))
  const days: Date[] = []
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d)
  return days
}

const TIMES = Array.from({ length: (24 * 60) / STEP_MINUTES }, (_, i) => {
  const minutes = i * STEP_MINUTES
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
})

function showTime(time: string): string {
  const [h, m] = time.split(':').map(Number)
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' })
}

function showValue(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Choose a time'
  return date.toLocaleString(LOCALE, {
    weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  })
}


export function DeparturePicker({ id, labelId, value, min, max, onChange, onOpen, invalid, describedBy }: Props) {
  const [open, setOpen] = useState(false)
  const [today, setToday] = useState(() => dayOf(toLocalInputValue(new Date())))
  const [month, setMonth] = useState(() => monthOf(parseDay(dayOf(value) || dayOf(min))))
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const selectedTimeRef = useRef<HTMLButtonElement>(null)
  const timesRef = useRef<HTMLDivElement>(null)

  const selectedDay = dayOf(value)
  const allowed = (candidate: string) => candidate >= min && candidate <= max

  // Close on a tap or click outside (pointerdown also covers touch), or Escape.
  useEffect(() => {
    if (!open) return
    function onPointer(event: PointerEvent) {
      const target = event.target as Node
      // The label is outside the picker but toggles it itself; closing here would make it reopen.
      if (rootRef.current?.contains(target) || document.getElementById(labelId)?.contains(target)) return
      setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      const inside = rootRef.current?.contains(document.activeElement)
      setOpen(false)
      if (inside) triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, labelId])

  // Open with the chosen time in view. Scroll only the list: scrollIntoView would move the whole page too.
  useEffect(() => {
    const list = timesRef.current
    const item = selectedTimeRef.current
    if (open && list && item) list.scrollTop = item.offsetTop - list.offsetTop - list.clientHeight / 2
  }, [open, selectedDay])

  function pickDay(day: string) {
    const sameTime = `${day}T${timeOf(value) || '08:00'}`
    if (allowed(sameTime)) return onChange(sameTime)
    // That time isn't allowed on this day (already past, or beyond the last day): take the nearest that is.
    const first = TIMES.map((t) => `${day}T${t}`).find(allowed)
    const last = [...TIMES].reverse().map((t) => `${day}T${t}`).find(allowed)
    const next = sameTime < min ? first : last
    if (next) onChange(next)
  }

  function pickTime(time: string) {
    onChange(`${selectedDay}T${time}`)
    setOpen(false)
    triggerRef.current?.focus()
  }

  // Months can be browsed only as far as the forecast window reaches.
  const firstMonth = monthOf(parseDay(dayOf(min)))
  const lastMonth = monthOf(parseDay(dayOf(max)))
  const days = monthDays(month)

  function toggle() {
    if (!open) {
      onOpen?.()
      setToday(dayOf(toLocalInputValue(new Date())))
      if (selectedDay) setMonth(monthOf(parseDay(selectedDay))) // reopen on the chosen day's month
    }
    setOpen(!open)
  }

  return (
    <div
      className="departure-picker"
      ref={rootRef}
      onBlur={(event) => {
        // Tabbing out of the panel closes it, so it never hides the field that now has focus.
        if (open && !rootRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false)
      }}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="picker-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${labelId} ${id}-value`}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        onClick={toggle}
      >
        <span id={`${id}-value`}>{showValue(value)}</span>
        <Icon name="calendar" size={18} />
      </button>

      {open && (
        <div className="picker-panel" role="dialog" aria-label="Choose departure date and time">
          <div className="picker-calendar">
            <div className="picker-head">
              <button
                type="button"
                className="picker-nav"
                aria-label="Previous month"
                disabled={month <= firstMonth}
                onClick={() => setMonth(addMonths(month, -1))}
              >
                <Icon name="chevronLeft" size={16} />
              </button>
              <p className="picker-title" aria-live="polite">
                {month.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' })}
              </p>
              <button
                type="button"
                className="picker-nav"
                aria-label="Next month"
                disabled={month >= lastMonth}
                onClick={() => setMonth(addMonths(month, 1))}
              >
                <Icon name="chevronRight" size={16} />
              </button>
            </div>
            <div className="picker-grid" role="group" aria-label="Day">
              {WEEKDAYS.map((w) => <span key={w} className="picker-weekday" aria-hidden="true">{w}</span>)}
              {days.map((date) => {
                const day = toLocalInputValue(date).slice(0, 10)
                const enabled = day >= dayOf(min) && day <= dayOf(max)
                const label = date.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' })
                const why = enabled ? undefined : day < dayOf(min) ? 'In the past' : 'No weather forecast yet'
                const classes = ['picker-day']
                if (day === selectedDay) classes.push('selected')
                if (day === today) classes.push('today')
                if (date.getMonth() !== month.getMonth()) classes.push('other-month')
                return (
                  <button
                    key={day}
                    type="button"
                    className={classes.join(' ')}
                    title={why}
                    disabled={!enabled}
                    aria-pressed={day === selectedDay}
                    aria-current={day === today ? 'date' : undefined}
                    aria-label={why ? `${label} (${why.toLowerCase()})` : label}
                    onClick={() => pickDay(day)}
                  >
                    {date.getDate()}
                  </button>
                )
              })}
            </div>
            <p className="picker-note">Weather forecasts reach {MAX_DAYS_AHEAD} days ahead, so later days are greyed out.</p>
          </div>

          <div className="picker-times" role="group" aria-label="Time" ref={timesRef}>
            {TIMES.map((time) => {
              const candidate = `${selectedDay}T${time}`
              if (!allowed(candidate)) return null
              const selected = candidate === value
              return (
                <button
                  key={time}
                  ref={selected ? selectedTimeRef : undefined}
                  type="button"
                  className={`picker-time${selected ? ' selected' : ''}`}
                  aria-pressed={selected}
                  onClick={() => pickTime(time)}
                >
                  {showTime(time)}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
