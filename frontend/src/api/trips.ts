import type { HeatmapResponse, Place, PlanResponse, TripRequest } from '../types/trip'
import { request } from './client'

/** The free backend host sleeps when idle; a ping on page load wakes it while the form is filled in. */
export function wakeBackend(): void {
  request('/api/health/').catch(() => {})
}

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<Place[]> {
  const data = await request<{ results: Place[] }>(
    `/api/geocode/?q=${encodeURIComponent(query)}`,
    { signal },
  )
  return data.results
}

export function planTrip(trip: TripRequest, signal?: AbortSignal): Promise<PlanResponse> {
  return request<PlanResponse>('/api/trips/plan/', { method: 'POST', body: trip, signal })
}

export function getHeatmap(trip: TripRequest, signal?: AbortSignal): Promise<HeatmapResponse> {
  return request<HeatmapResponse>('/api/trips/heatmap/', { method: 'POST', body: trip, signal })
}
