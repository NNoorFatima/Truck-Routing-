import { RISK_LEVELS, type Route } from '../../types/trip'
import { formatMiles } from '../../utils/format'
import { RISK_COLORS, UNKNOWN_COLOR } from '../../utils/risk'

/** One bar per route: each risk level's share of the miles, safest on the left. */
export function RiskBar({ route }: { route: Route }) {
  const parts = [
    ...RISK_LEVELS.map((level) => ({ label: level, miles: route.miles_by_level[level], color: RISK_COLORS[level] })),
    { label: 'No data', miles: route.unknown_miles, color: UNKNOWN_COLOR },
  ].filter((part) => part.miles > 0)
  const total = parts.reduce((sum, part) => sum + part.miles, 0) || 1
  const description = parts.map((part) => `${formatMiles(part.miles)} ${part.label}`).join(', ')

  return (
    <div className="risk-bar" role="img" aria-label={`Miles by risk: ${description}`} title={description}>
      {parts.map((part) => (
        <span key={part.label} style={{ width: `${(part.miles / total) * 100}%`, background: part.color }} />
      ))}
    </div>
  )
}
