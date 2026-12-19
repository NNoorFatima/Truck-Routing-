// Helpers between the browser's <input type="datetime-local"> (no time zone)
// and the ISO times with an offset that the API needs.

const pad = (n: number) => String(n).padStart(2, '0')

export const HOUR_MS = 60 * 60 * 1000

/** A Date as the value a datetime-local input expects: "2026-12-20T08:00" in local time. */
export function toLocalInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * "2026-12-20T08:00" (local time) -> "2026-12-20T08:00:00-06:00".
 * The offset is the one in force on that date, so daylight saving is handled.
 * Returns null for an empty or invalid value.
 */
export function localInputToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const date = new Date(value) // a date-time without a zone is read as local time
  if (Number.isNaN(date.getTime())) return null

  const offset = -date.getTimezoneOffset() // minutes east of UTC
  const sign = offset >= 0 ? '+' : '-'
  const abs = Math.abs(offset)
  // Rebuild the local time from the parsed date: a time that doesn't exist (the hour skipped
  // when clocks go forward) is moved by the browser, and the offset must match that moved time.
  return `${toLocalInputValue(date)}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/** The next quarter hour from `now`, a sensible default departure. */
export function nextQuarterHour(now: Date = new Date()): Date {
  const next = new Date(now)
  next.setSeconds(0, 0)
  next.setMinutes(Math.ceil((now.getMinutes() + 1) / 15) * 15)
  return next
}
