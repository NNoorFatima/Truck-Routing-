import type { RiskLevel } from '../types/trip'

// One colour per level, used by the map, route list and heatmap alike.
// Green to purple, so "worse" reads as "darker and hotter" even without colour names.
export const RISK_COLORS: Record<RiskLevel, string> = {
  Low: '#2e9e5b',
  Moderate: '#e3b505',
  High: '#f07c1b',
  Severe: '#d62f2f',
  'No Travel': '#6b1f7a',
}

// Stretches with no forecast for that hour.
export const UNKNOWN_COLOR = '#9aa5b1'

export function riskColor(level: RiskLevel | null | undefined): string {
  return level ? RISK_COLORS[level] : UNKNOWN_COLOR
}
