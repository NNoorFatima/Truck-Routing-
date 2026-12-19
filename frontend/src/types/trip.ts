// Shapes of the backend's JSON replies. Field names match the API exactly (snake_case),
// so there is no renaming layer to keep in sync.

export type RiskLevel = 'Low' | 'Moderate' | 'High' | 'Severe' | 'No Travel'

// Ordered from safest to worst; a level's position is its score (0 to 4).
export const RISK_LEVELS: readonly RiskLevel[] = ['Low', 'Moderate', 'High', 'Severe', 'No Travel']

export type RiskScore = 0 | 1 | 2 | 3 | 4

export type IntervalMiles = 10 | 25 | 50

export interface Place {
  label: string
  lat: number
  lon: number
}

export interface TripRequest {
  origin: Place
  destination: Place
  departure: string // ISO time with a time zone, e.g. 2026-12-20T08:00:00-06:00
  load_lb: number
  interval_miles: IntervalMiles
}

export interface Weather {
  time: string // the forecast hour used, in UTC
  wind_mph: number
  gust_mph: number
  rain_in_hr: number
  snow_in_hr: number
}

export interface Risk {
  level: RiskLevel
  score: RiskScore
  wind: RiskLevel
  rain: RiskLevel
  snow: RiskLevel
  reasons: string[]
}

export interface Checkpoint {
  mile: number
  lat: number
  lon: number
  eta: string
  covers_from_mile: number
  covers_to_mile: number
  weather: Weather | null // null when the forecast has no data for that hour
  risk: Risk | null
}

export interface Route {
  index: number
  distance_miles: number
  duration_hours: number
  miles_by_level: Record<RiskLevel, number>
  unknown_miles: number
  average_risk: number
  recommended: boolean
  arrival: string
  worst_level: RiskLevel | null
  geometry: [lat: number, lon: number][]
  checkpoints: Checkpoint[]
}

export interface Recommendation {
  best_route_index: number
  ranking: number[] // route indexes, best first
  reasons: string[]
  warnings: string[]
}

export interface PlanResponse {
  trip: TripRequest // the request as the server understood it
  recommendation: Recommendation
  routes: Route[]
}

// Hourly frames are [hour][cell], so the slider swaps a whole hour at once.
export interface HeatmapResponse {
  start: string // hour 0, in UTC
  hours: number
  cell_size_deg: { lat: number; lon: number }
  cells: [lat: number, lon: number][]
  risk: (RiskScore | null)[][]
  wind_mph: (number | null)[][]
  rain_in_hr: (number | null)[][]
  snow_in_hr: (number | null)[][]
}
