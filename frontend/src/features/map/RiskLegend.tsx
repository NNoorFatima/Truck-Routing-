import { RISK_LEVELS } from '../../types/trip'
import { RISK_COLORS, UNKNOWN_COLOR } from '../../utils/risk'

export function RiskLegend() {
  return (
    <ul className="risk-legend" aria-label="Risk colours">
      {RISK_LEVELS.map((level) => (
        <li key={level}>
          <span className="swatch" style={{ background: RISK_COLORS[level] }} />
          {level}
        </li>
      ))}
      <li>
        <span className="swatch" style={{ background: UNKNOWN_COLOR }} />
        No data
      </li>
    </ul>
  )
}
