import type { Checkpoint, Risk, RiskLevel, Route } from '../types/trip'

export function risk(level: RiskLevel, reasons: string[] = []): Risk {
  const score = (['Low', 'Moderate', 'High', 'Severe', 'No Travel'] as const).indexOf(level) as Risk['score']
  return { level, score, wind: level, rain: 'Low', snow: 'Low', reasons }
}

export function checkpoint(mile: number, from: number, to: number, level: RiskLevel | null): Checkpoint {
  return {
    mile, lat: 40, lon: -100 + mile / 50, eta: '2026-12-20T14:00:00Z',
    covers_from_mile: from, covers_to_mile: to,
    weather: level ? { time: '2026-12-20T14:00:00Z', wind_mph: 12, gust_mph: 20, rain_in_hr: 0, snow_in_hr: 0 } : null,
    risk: level ? risk(level) : null,
  }
}

/** A straight 100-mile route along latitude 40, with checkpoints at 0, 25, 50, 75 and 100. */
export function route(index = 0, levels: (RiskLevel | null)[] = ['Low', 'Low', 'High', 'Low', 'Low']): Route {
  // 0.01886 degrees of longitude is about 1 mile at latitude 40.
  const geometry: [number, number][] = Array.from({ length: 101 }, (_, i) => [40, -100 + i * 0.018856])
  const miles = [0, 25, 50, 75, 100]
  const checkpoints = miles.map((mile, i) =>
    checkpoint(mile, i === 0 ? 0 : mile - 12.5, i === miles.length - 1 ? 100 : mile + 12.5, levels[i]))
  return {
    index, distance_miles: 100, duration_hours: 1.6,
    miles_by_level: { Low: 75, Moderate: 0, High: 25, Severe: 0, 'No Travel': 0 },
    unknown_miles: 0, average_risk: 0.5, recommended: index === 0, arrival: '2026-12-20T15:36:00Z',
    worst_level: 'High', geometry, checkpoints,
  }
}
