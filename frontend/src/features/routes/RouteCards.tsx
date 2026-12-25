import { Icon } from '../../components/Icon'
import type { PlanResponse, RiskLevel, Route } from '../../types/trip'
import { formatDuration, formatMiles, formatTime } from '../../utils/format'
import { riskColor } from '../../utils/risk'
import { RiskBar } from './RiskBar'

interface Props {
  plan: PlanResponse
  selected: number | null
  hovered: number | null
  onSelect: (index: number) => void
  onHover: (index: number | null) => void
}

// Miles at High or worse: the number a dispatcher cares about most.
function riskyMiles(route: Route): number {
  const levels: RiskLevel[] = ['High', 'Severe', 'No Travel']
  return levels.reduce((sum, level) => sum + route.miles_by_level[level], 0)
}

/** The routes, best first. Hover lights a route up on the map; click shows its checkpoints. */
export function RouteCards({ plan, selected, hovered, onSelect, onHover }: Props) {
  const byIndex = new Map(plan.routes.map((route) => [route.index, route]))
  const ranked = plan.recommendation.ranking.map((i) => byIndex.get(i)).filter((r): r is Route => !!r)

  return (
    <ul className="route-cards" aria-label="Route options, best first">
      {ranked.map((route, rank) => {
        const risky = riskyMiles(route)
        const classes = ['route-card']
        if (route.index === selected) classes.push('selected')
        if (route.index === hovered) classes.push('hovered')
        if (route.recommended) classes.push('recommended')
        return (
          <li key={route.index}>
            <button
              type="button"
              className={classes.join(' ')}
              aria-pressed={route.index === selected}
              onClick={() => onSelect(route.index)}
              onMouseEnter={() => onHover(route.index)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(route.index)}
              onBlur={() => onHover(null)}
            >
              <span className="route-card-head">
                <span className="route-name">Route {route.index + 1}</span>
                {route.recommended ? (
                  <span className="badge recommended-badge"><Icon name="star" size={13} /> Recommended</span>
                ) : (
                  <span className="badge rank-badge">#{rank + 1}</span>
                )}
              </span>

              <span className="route-stats">
                <span className="stat-main">{formatDuration(route.duration_hours)}</span>
                <span>{formatMiles(route.distance_miles)}</span>
                <span>Arrive {formatTime(route.arrival)}</span>
              </span>

              <RiskBar route={route} />

              <span className="route-risk-line">
                <span className="risk-dot" style={{ background: riskColor(route.worst_level) }} />
                {route.worst_level ? `Worst: ${route.worst_level}` : 'No forecast'}
                <span className="route-risk-miles">
                  {risky > 0 ? `${formatMiles(risky)} at High or worse` : 'No High-risk miles'}
                </span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
