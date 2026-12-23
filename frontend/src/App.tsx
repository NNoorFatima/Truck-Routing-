import { lazy, Suspense, useMemo, useRef, useState } from 'react'

import { ApiError } from './api/client'
import { planTrip } from './api/trips'
import { ErrorBanner } from './components/ErrorBanner'
import { ErrorBoundary } from './components/ErrorBoundary'
import { HeatmapControls } from './features/heatmap/HeatmapControls'
import { startTime, type HeatmapMode } from './features/heatmap/heatmapData'
import { useHeatmap } from './features/heatmap/useHeatmap'
import { truckPosition } from './features/map/mapData'
import type { CheckpointFocus } from './features/map/TripMap'
import { CheckpointList } from './features/routes/CheckpointList'
import { RecommendationPanel } from './features/routes/RecommendationPanel'
import { RouteCards } from './features/routes/RouteCards'
import { TripSummary } from './features/routes/TripSummary'
import './features/routes/routes.css'
import { TripForm } from './features/trip-form/TripForm'
import { bannerError } from './features/trip-form/validation'
import type { PlanResponse, TripRequest } from './types/trip'
import { HOUR_MS } from './utils/time'
import './App.css'

// The map library is large; loading it separately lets the form appear at once.
const TripMap = lazy(() => import('./features/map/TripMap'))

export default function App() {
  const [plan, setPlan] = useState<PlanResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [editing, setEditing] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)
  const [hovered, setHovered] = useState<number | null>(null)
  const [focus, setFocus] = useState<CheckpointFocus | null>(null)
  const [heatVisible, setHeatVisible] = useState(true)
  const [heatMode, setHeatMode] = useState<HeatmapMode>('risk')
  const [hour, setHour] = useState(0)
  const [playing, setPlaying] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const lastTrip = useRef<TripRequest | null>(null) // for "Try again"
  // The heatmap is asked for alongside the routes, not after them, so it is ready sooner.
  const [heatTrip, setHeatTrip] = useState<TripRequest | null>(null)
  const shownTrip = useRef<TripRequest | null>(null) // the trip whose routes are on screen
  const { state: heat, retry: retryHeat } = useHeatmap(heatTrip)

  async function handleSubmit(trip: TripRequest) {
    // A new search replaces any that is still running.
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    lastTrip.current = trip

    setBusy(true)
    setError(null)
    setHeatTrip(trip)
    setHovered(null) // the cards unmount while busy, so their mouse-leave never fires
    setPlaying(false)
    try {
      const result = await planTrip(trip, controller.signal)
      shownTrip.current = trip
      setPlan(result)
      setSelected(result.recommendation.best_route_index)
      setHovered(null)
      setFocus(null)
      setHour(0)
      setPlaying(false)
      setEditing(false)
    } catch (err) {
      if (controller.signal.aborted) return
      setHeatTrip(shownTrip.current) // keep the heatmap matched to the routes still shown
      setError(err instanceof ApiError ? err : new ApiError('Something went wrong. Please try again.', 0))
    } finally {
      if (pending.current === controller) setBusy(false)
    }
  }

  const banner = bannerError(error)
  const chosen = plan?.routes.find((r) => r.index === selected) ?? null
  const heatData = heat.status === 'ready' ? heat.data : null

  // Where the truck is at the slider's hour, and when the chosen route arrives on the slider.
  const truck = useMemo(
    () => (chosen && heatData ? truckPosition(chosen, startTime(heatData) + hour * HOUR_MS) : null),
    [chosen, heatData, hour],
  )
  const arrivalHour = chosen && heatData
    ? Math.ceil((Date.parse(chosen.arrival) - startTime(heatData)) / HOUR_MS)
    : null

  const showForm = !plan || editing

  return (
    <div className="app">
      <aside className="sidebar">
        <header className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <h1>Truck Route Planner</h1>
            <p>Weather-aware routes for your load</p>
          </div>
        </header>

        <div className="sidebar-body">
          {/* Kept mounted while folded, so the driver's entries are still there on Edit. */}
          <section className="panel" hidden={!showForm} aria-label="Trip details">
            <div className="panel-head">
              <h2>{plan ? 'Edit trip' : 'Plan a trip'}</h2>
              {plan && (
                <button type="button" className="link-button" onClick={() => setEditing(false)}>Cancel</button>
              )}
            </div>
            <TripForm onSubmit={handleSubmit} busy={busy} serverError={error} />
          </section>

          {plan && !showForm && <TripSummary trip={plan.trip} onEdit={() => setEditing(true)} />}

          {/* Field problems show under their fields; only other errors need a banner. */}
          {banner && (
            <ErrorBanner
              error={banner}
              onRetry={() => lastTrip.current && handleSubmit(lastTrip.current)}
              onDismiss={() => setError(null)}
            />
          )}

          {busy && (
            <div className="results" aria-busy="true" aria-label="Planning routes">
              <div className="skeleton tall" />
              <div className="skeleton" />
              <div className="skeleton" />
            </div>
          )}

          {plan && !busy && (
            <div className="results">
              <RecommendationPanel plan={plan} />
              <RouteCards
                plan={plan}
                selected={selected}
                hovered={hovered}
                onSelect={setSelected}
                onHover={setHovered}
              />
              {chosen && (
                <CheckpointList
                  key={chosen.index}
                  route={chosen}
                  intervalMiles={plan.trip.interval_miles}
                  onFocus={(checkpoint) => setFocus({ checkpoint, key: Date.now() })}
                />
              )}
            </div>
          )}

          {!plan && !busy && (
            <ol className="how-it-works" aria-label="How it works">
              <li><strong>Enter your trip.</strong> Start, destination, departure time and load.</li>
              <li><strong>We check the weather</strong> along 3 routes, at the time the truck gets to each point.</li>
              <li><strong>Pick the safest route.</strong> Fewest severe and high-risk miles first, then time.</li>
            </ol>
          )}
        </div>
      </aside>

      <main className="map-area">
        <ErrorBoundary area="The map">
        <Suspense fallback={<p className="map-overlay">Loading map…</p>}>
          <TripMap
            routes={plan?.routes ?? null}
            selected={selected}
            hovered={hovered}
            onSelectRoute={setSelected}
            onHoverRoute={setHovered}
            focus={focus}
            heatmap={heatData ? { data: heatData, mode: heatMode, hour, visible: heatVisible } : null}
            truck={truck}
          />
        </Suspense>
        </ErrorBoundary>

        {busy && (
          <div className="map-overlay" role="status">
            <span className="spinner" aria-hidden="true" />
            Finding routes and checking the forecast…
          </div>
        )}

        {!plan && !busy && (
          <div className="map-empty">
            <span className="brand-mark large" aria-hidden="true" />
            <h2>Plan a trip to compare routes</h2>
            <p>3 truck routes, coloured by forecast risk for your load.</p>
          </div>
        )}

        {plan && !busy && (
          <HeatmapControls
            state={heat}
            onRetry={retryHeat}
            visible={heatVisible}
            onVisibleChange={setHeatVisible}
            mode={heatMode}
            onModeChange={setHeatMode}
            hour={hour}
            onHourChange={setHour}
            playing={playing}
            onPlayingChange={setPlaying}
            arrivalHour={arrivalHour}
          />
        )}
      </main>
    </div>
  )
}
