// Heatmap grid as map shapes, plus one colour scale per weather layer.
// The squares are built once per trip; moving the slider only changes each square's value.

import type { FeatureCollection, Polygon } from 'geojson'
import type { ExpressionSpecification } from 'maplibre-gl'

import type { HeatmapResponse } from '../../types/trip'
import { RISK_COLORS } from '../../utils/risk'

export type HeatmapMode = 'risk' | 'wind' | 'rain' | 'snow'

export interface LegendStop {
  color: string
  label: string
}

interface ModeInfo {
  label: string
  unit: string
  frames: (data: HeatmapResponse) => (number | null)[][]
  color: ExpressionSpecification
  opacity: ExpressionSpecification
  legend: LegendStop[]
}

// The square's value for the chosen hour, or -1 when there is no forecast.
const VALUE: ExpressionSpecification = ['coalesce', ['feature-state', 'value'], -1]

// Thresholds follow the risk table, so a colour change means a risk band change.
function ramp(stops: [number, string][]): ExpressionSpecification {
  return ['interpolate', ['linear'], VALUE, ...stops.flat()] as unknown as ExpressionSpecification
}

const WIND: [number, string][] = [[0, '#f4f7fb'], [15, '#c7d6ea'], [25, '#7fa3d1'], [35, '#3d6db3'], [45, '#1f4488'], [55, '#0b1a33']]
const RAIN: [number, string][] = [[0, '#eef5fc'], [0.1, '#a9cde9'], [0.25, '#5ca4d6'], [0.5, '#2071b5'], [1, '#08306b']]
const SNOW: [number, string][] = [[0, '#f5f3fa'], [0.5, '#d2cde8'], [1, '#a59bd0'], [2, '#6f5ba7'], [3, '#3f1f7d']]

// Hide squares without data, and dry or calm squares for rain and snow, so the map stays readable.
const hideBelow = (min: number, shown: number): ExpressionSpecification =>
  ['case', ['<', VALUE, 0], 0, ['<=', VALUE, min], 0, shown]

export const HEATMAP_MODES: Record<HeatmapMode, ModeInfo> = {
  risk: {
    label: 'Risk',
    unit: '',
    frames: (data) => data.risk,
    color: ['match', VALUE, 0, RISK_COLORS.Low, 1, RISK_COLORS.Moderate, 2, RISK_COLORS.High,
      3, RISK_COLORS.Severe, 4, RISK_COLORS['No Travel'], 'rgba(0,0,0,0)'],
    opacity: ['case', ['<', VALUE, 0], 0, ['==', VALUE, 0], 0.18, 0.5],
    legend: Object.entries(RISK_COLORS).map(([label, color]) => ({ label, color })),
  },
  wind: {
    label: 'Wind',
    unit: 'mph',
    frames: (data) => data.wind_mph,
    color: ramp(WIND),
    opacity: hideBelow(-1, 0.5),
    legend: WIND.map(([v, color]) => ({ color, label: `${v}` })),
  },
  rain: {
    label: 'Rain',
    unit: 'in/hr',
    frames: (data) => data.rain_in_hr,
    color: ramp(RAIN),
    opacity: hideBelow(0.005, 0.55),
    legend: RAIN.map(([v, color]) => ({ color, label: `${v}` })),
  },
  snow: {
    label: 'Snow',
    unit: 'in/hr',
    frames: (data) => data.snow_in_hr,
    color: ramp(SNOW),
    opacity: hideBelow(0.005, 0.55),
    legend: SNOW.map(([v, color]) => ({ color, label: `${v}` })),
  },
}

/** One square per grid cell, centred on it. Each has a numeric id so its value can be set per hour. */
export function cellSquares(data: HeatmapResponse): FeatureCollection<Polygon> {
  const halfLat = data.cell_size_deg.lat / 2
  const halfLon = data.cell_size_deg.lon / 2
  return {
    type: 'FeatureCollection',
    features: data.cells.map(([lat, lon], i) => ({
      type: 'Feature',
      id: i,
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [lon - halfLon, lat - halfLat], [lon + halfLon, lat - halfLat],
          [lon + halfLon, lat + halfLat], [lon - halfLon, lat + halfLat],
          [lon - halfLon, lat - halfLat],
        ]],
      },
    })),
  }
}

/** The values for one hour, clamped to the hours the server sent. */
export function frameAt(data: HeatmapResponse, mode: HeatmapMode, hour: number): (number | null)[] {
  const frames = HEATMAP_MODES[mode].frames(data)
  if (frames.length === 0) return []
  return frames[Math.min(Math.max(Math.round(hour), 0), frames.length - 1)]
}

/** Hour 0 of the heatmap, in milliseconds. */
export function startTime(data: HeatmapResponse): number {
  return Date.parse(data.start)
}
