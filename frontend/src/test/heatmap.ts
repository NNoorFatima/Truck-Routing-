import type { HeatmapResponse } from '../types/trip'

/** 2 cells, 3 hours from 14:00 UTC (8 AM in Chicago, where tests run). */
export const HEAT: HeatmapResponse = {
  start: '2026-12-20T14:00:00Z', hours: 3, cell_size_deg: { lat: 0.5, lon: 1 },
  cells: [[40, -100], [40, -99]],
  risk: [[0, 1], [2, null], [4, 3]],
  wind_mph: [[5, 10], [30, null], [60, 50]],
  rain_in_hr: [[0, 0.2], [0, 0], [0, 0]],
  snow_in_hr: [[0, 0], [0, 0], [1.5, 0]],
}
