import { useRef, useState } from 'react'

import { ApiError } from './api/client'
import { planTrip } from './api/trips'
import { TripForm } from './features/trip-form/TripForm'
import type { PlanResponse, TripRequest } from './types/trip'
import './App.css'

export default function App() {
  const [plan, setPlan] = useState<PlanResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const pending = useRef<AbortController | null>(null)

  async function handleSubmit(trip: TripRequest) {
    // A new search replaces any that is still running.
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller

    setBusy(true)
    setError(null)
    try {
      setPlan(await planTrip(trip, controller.signal))
    } catch (err) {
      if (controller.signal.aborted) return
      setPlan(null)
      setError(err instanceof ApiError ? err : new ApiError('Something went wrong. Please try again.', 0))
    } finally {
      if (pending.current === controller) setBusy(false)
    }
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <header className="app-header">
          <h1>Truck Route Planner</h1>
          <p>Compares 3 routes by weather risk for your load, then travel time.</p>
        </header>

        <TripForm onSubmit={handleSubmit} busy={busy} serverError={error} />

        {/* Field problems show under their fields; only other errors need a banner. */}
        {error && Object.keys(error.fields).length === 0 && (
          <p className="banner error" role="alert">{error.message}</p>
        )}

        {plan && (
          <p className="result-summary" role="status">
            {plan.routes.length} routes found. Recommended: route {plan.recommendation.best_route_index + 1}.
          </p>
        )}
      </aside>

      <main className="map-area">
        <p>The map appears here (next module).</p>
      </main>
    </div>
  )
}
