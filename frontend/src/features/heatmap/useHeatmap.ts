import { useCallback, useEffect, useState } from 'react'

import { ApiError } from '../../api/client'
import { getHeatmap } from '../../api/trips'
import type { HeatmapResponse, TripRequest } from '../../types/trip'

export type HeatmapState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: HeatmapResponse }
  | { status: 'error'; message: string }

/**
 * Loads the corridor forecast for a trip, after the routes are already on screen.
 * A new trip cancels the old request, so a stale grid is never shown.
 */
export function useHeatmap(trip: TripRequest | null): { state: HeatmapState; retry: () => void } {
  const [result, setResult] = useState<{ trip: TripRequest; state: HeatmapState } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!trip) return
    const controller = new AbortController()
    getHeatmap(trip, controller.signal)
      .then((data) => {
        // A reply already on its way can still land after the trip changed.
        if (!controller.signal.aborted) setResult({ trip, state: { status: 'ready', data } })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        let message = 'The weather layer could not load.'
        if (err instanceof ApiError) {
          // e.g. a departure now in the past: say that, not just "check the trip details"
          const field = Object.keys(err.fields)[0]
          message = (field && err.fieldMessage(field)) || err.message
        }
        setResult({ trip, state: { status: 'error', message } })
      })
    return () => controller.abort()
  }, [trip, attempt])

  const retry = useCallback(() => {
    setResult(null)
    setAttempt((n) => n + 1)
  }, [])

  // Anything not yet answered for this exact trip is still loading.
  let state: HeatmapState = { status: 'idle' }
  if (trip) state = result?.trip === trip ? result.state : { status: 'loading' }
  return { state, retry }
}
