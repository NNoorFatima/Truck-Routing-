// Turns the API's routes into GeoJSON for the map. Pure functions, so they are tested without a browser map.

import type { Feature, FeatureCollection, LineString, Point, Position } from 'geojson'

import type { Checkpoint, RiskLevel, Route } from '../../types/trip'
import { formatDuration, formatMiles } from '../../utils/format'
import { riskColor } from '../../utils/risk'

type LatLon = [lat: number, lon: number]

export interface RouteProps {
  index: number
  recommended: boolean
}

export interface SegmentProps {
  level: RiskLevel | 'Unknown'
  color: string
}

export interface CheckpointProps {
  route: number
  checkpoint: number // position in route.checkpoints, to find it again on click
  color: string
}

const EARTH_RADIUS_MILES = 3958.8

function miles([lat1, lon1]: LatLon, [lat2, lon2]: LatLon): number {
  const toRad = Math.PI / 180
  const dLat = (lat2 - lat1) * toRad
  const dLon = (lon2 - lon1) * toRad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(a))
}

// GeoJSON wants [lon, lat]; the API sends [lat, lon].
const toPosition = ([lat, lon]: LatLon): Position => [lon, lat]

/** Every route as one plain line, for the faint "other options" layer and for clicking. */
export function routeLines(routes: Route[]): FeatureCollection<LineString, RouteProps> {
  return {
    type: 'FeatureCollection',
    features: routes.map((route) => ({
      type: 'Feature',
      properties: { index: route.index, recommended: route.recommended },
      geometry: { type: 'LineString', coordinates: route.geometry.map(toPosition) },
    })),
  }
}

export interface RouteSummary {
  title: string
  stats: string
  risk: string
  color: string
}

/** The words shown when hovering a route line, matching its card in the list. */
export function routeSummary(route: Route): RouteSummary {
  return {
    title: `Route ${route.index + 1}${route.recommended ? ' · Recommended' : ''}`,
    stats: `${formatMiles(route.distance_miles)} · ${formatDuration(route.duration_hours)}`,
    risk: route.worst_level ? `Worst risk: ${route.worst_level}` : 'No forecast',
    color: riskColor(route.worst_level),
  }
}

/**
 * The route cut into pieces, one per checkpoint's stretch, each coloured by that checkpoint's risk.
 * Mile marks are measured along the drawn line and scaled to the route's real length,
 * because the simplified line is slightly shorter than the road.
 */
export function riskSegments(route: Route): FeatureCollection<LineString, SegmentProps> {
  const line = route.geometry
  const along = milesAlong(route)

  const features: Feature<LineString, SegmentProps>[] = []
  for (const checkpoint of route.checkpoints) {
    const coords = slice(line, along, checkpoint.covers_from_mile, checkpoint.covers_to_mile)
    if (coords.length < 2) continue
    const level = checkpoint.risk?.level ?? 'Unknown'
    const previous = features[features.length - 1]
    if (previous && previous.properties.level === level) {
      // Same level as the stretch before: extend it instead of adding a piece.
      previous.geometry.coordinates.push(...coords.slice(1))
    } else {
      features.push({
        type: 'Feature',
        properties: { level, color: riskColor(checkpoint.risk?.level) },
        geometry: { type: 'LineString', coordinates: coords },
      })
    }
  }
  return { type: 'FeatureCollection', features }
}

// Road miles at each point of the drawn line. Cached per route: the truck marker asks on every slider step.
const alongCache = new WeakMap<Route, number[]>()

function milesAlong(route: Route): number[] {
  const cached = alongCache.get(route)
  if (cached) return cached
  const line = route.geometry
  const cum = [0]
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + miles(line[i - 1], line[i]))
  const scale = cum[cum.length - 1] > 0 ? route.distance_miles / cum[cum.length - 1] : 0
  const along = cum.map((m) => m * scale)
  alongCache.set(route, along)
  return along
}

/**
 * Where the truck is at a given time, as [lon, lat], using the checkpoint ETAs.
 * Before departure it waits at the start; after arrival it stays at the destination.
 */
export function truckPosition(route: Route, time: number): Position | null {
  const points = route.checkpoints
  if (route.geometry.length === 0 || points.length === 0) return null
  let mile = points[points.length - 1].mile
  for (let i = 0; i < points.length; i++) {
    const eta = Date.parse(points[i].eta)
    if (time <= eta) {
      if (i === 0) {
        mile = points[0].mile
      } else {
        const before = Date.parse(points[i - 1].eta)
        const t = eta > before ? (time - before) / (eta - before) : 1
        mile = points[i - 1].mile + (points[i].mile - points[i - 1].mile) * t
      }
      break
    }
  }
  return toPosition(pointAt(route.geometry, milesAlong(route), mile))
}

// The part of the line between two mile marks, with exact end points.
function slice(line: LatLon[], along: number[], from: number, to: number): Position[] {
  const out: Position[] = [toPosition(pointAt(line, along, from))]
  for (let i = 0; i < line.length; i++) {
    if (along[i] > from && along[i] < to) out.push(toPosition(line[i]))
  }
  out.push(toPosition(pointAt(line, along, to)))
  return out
}

function pointAt(line: LatLon[], along: number[], mile: number): LatLon {
  if (mile <= 0) return line[0]
  const last = line.length - 1
  if (mile >= along[last]) return line[last]
  // Binary search: lines have about a thousand points.
  let lo = 0
  let hi = last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (along[mid] <= mile) lo = mid
    else hi = mid
  }
  const span = along[hi] - along[lo]
  const t = span > 0 ? (mile - along[lo]) / span : 0
  return [line[lo][0] + (line[hi][0] - line[lo][0]) * t, line[lo][1] + (line[hi][1] - line[lo][1]) * t]
}

export function checkpointPoints(route: Route): FeatureCollection<Point, CheckpointProps> {
  return {
    type: 'FeatureCollection',
    features: route.checkpoints.map((checkpoint: Checkpoint, i) => ({
      type: 'Feature',
      properties: { route: route.index, checkpoint: i, color: riskColor(checkpoint.risk?.level) },
      geometry: { type: 'Point', coordinates: [checkpoint.lon, checkpoint.lat] },
    })),
  }
}

/** [[west, south], [east, north]] around every route. */
export function boundsOf(routes: Route[]): [[number, number], [number, number]] | null {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const route of routes) {
    for (const [lat, lon] of route.geometry) {
      if (lon < west) west = lon
      if (lon > east) east = lon
      if (lat < south) south = lat
      if (lat > north) north = lat
    }
  }
  return Number.isFinite(west) ? [[west, south], [east, north]] : null
}
