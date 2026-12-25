// Display helpers. US formats throughout: the app uses miles, mph and pounds.

export const LOCALE = 'en-US'

const timeFormat = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})

/** "Sun, 8:15 AM CST", in the viewer's own time zone. */
export function formatTime(iso: string): string {
  return timeFormat.format(new Date(iso))
}

/** 8.17 -> "8 h 10 min"; under an hour -> "45 min". */
export function formatDuration(hours: number): string {
  const total = Math.round(hours * 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

/** 1234.56 -> "1,235 mi"; short distances keep one decimal. */
export function formatMiles(miles: number): string {
  const digits = miles < 10 ? 1 : 0
  return `${miles.toLocaleString(LOCALE, { maximumFractionDigits: digits })} mi`
}
