import { useState } from 'react'

import { Icon } from '../../components/Icon'
import type { Route } from '../../types/trip'
import { formatTime } from '../../utils/format'
import { riskColor } from '../../utils/risk'

interface Props {
  route: Route
  intervalMiles: number
  onFocus: (checkpoint: number) => void
}

/** Every weather check along the chosen route. Click one to see it on the map. */
export function CheckpointList({ route, intervalMiles, onFocus }: Props) {
  const [riskyOnly, setRiskyOnly] = useState(false)
  const rows = route.checkpoints
    .map((checkpoint, i) => ({ checkpoint, i }))
    // Hide only checkpoints known to be Low; one with no forecast is not known to be safe.
    .filter(({ checkpoint }) => !riskyOnly || !checkpoint.risk || checkpoint.risk.score >= 1)
  const last = route.checkpoints.length - 1

  return (
    <section className="checkpoints" aria-labelledby="checkpoints-title">
      <div className="section-head">
        <h3 id="checkpoints-title">
          Route {route.index + 1} checkpoints <span className="muted">· every {intervalMiles} mi</span>
        </h3>
        <label className="check-toggle">
          <input type="checkbox" checked={riskyOnly} onChange={(e) => setRiskyOnly(e.target.checked)} />
          Hide Low risk
        </label>
      </div>

      {rows.length === 0 ? (
        <p className="empty-note"><Icon name="check" size={16} className="ok-icon" /> Every checkpoint on this route is Low risk.</p>
      ) : (
        <ol className="checkpoint-list">
          {rows.map(({ checkpoint, i }) => {
            const name = i === 0 ? 'Start' : i === last ? 'Destination' : `Mile ${Math.round(checkpoint.mile)}`
            const w = checkpoint.weather
            return (
              <li key={i}>
                <button type="button" className="checkpoint-row" onClick={() => onFocus(i)}>
                  <span className="risk-dot" style={{ background: riskColor(checkpoint.risk?.level) }} />
                  <span className="checkpoint-name">{name}</span>
                  <span className="checkpoint-eta">{formatTime(checkpoint.eta)}</span>
                  <span className="checkpoint-level">{checkpoint.risk?.level ?? 'No data'}</span>
                  {w && (
                    <span className="checkpoint-weather">
                      {Math.round(w.wind_mph)} mph wind
                      {w.rain_in_hr > 0 && ` · ${w.rain_in_hr.toFixed(2)}" rain`}
                      {w.snow_in_hr > 0 && ` · ${w.snow_in_hr.toFixed(2)}" snow`}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
