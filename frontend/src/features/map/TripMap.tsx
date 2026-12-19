import 'maplibre-gl/dist/maplibre-gl.css'
import './trip-map.css'

import type { FeatureCollection } from 'geojson'
import * as maplibregl from 'maplibre-gl'
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl'
import { useEffect, useRef, useState } from 'react'

import type { Route } from '../../types/trip'
import { boundsOf, checkpointPoints, riskSegments, routeLines } from './mapData'
import { checkpointPopup } from './popup'
import { RiskLegend } from './RiskLegend'

// Free vector map from OpenFreeMap: no key, no usage limit. Light, so risk colours stand out.
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/positron'
const US_CENTER: [number, number] = [-98.5, 39.5]

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

interface Props {
  routes: Route[] | null
  selected: number | null
  onSelectRoute: (index: number) => void
}

export default function TripMap({ routes, selected, onSelectRoute }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const popupRef = useRef<maplibregl.Popup | null>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)

  // The click handlers are set up once, so they read the latest props from here.
  const latest = useRef({ routes, selected, onSelectRoute })
  useEffect(() => {
    latest.current = { routes, selected, onSelectRoute }
  })

  // Create the map once.
  useEffect(() => {
    if (!container.current) return
    const map = new maplibregl.Map({
      container: container.current,
      style: MAP_STYLE,
      center: US_CENTER,
      zoom: 3.3,
    })
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')

    map.on('load', () => {
      addLayers(map)
      setReady(true)
    })
    map.on('error', () => {
      if (!map.loaded()) setFailed(true)
    })

    map.on('click', (event: MapMouseEvent) => {
      const [point] = map.queryRenderedFeatures(event.point, { layers: ['checkpoints'] })
      const { routes: current, selected: chosen, onSelectRoute: select } = latest.current
      if (point && current) {
        const route = current.find((r) => r.index === point.properties.route)
        const index = Number(point.properties.checkpoint)
        const checkpoint = route?.checkpoints[index]
        if (route && checkpoint) {
          popupRef.current?.remove()
          popupRef.current = new maplibregl.Popup({ maxWidth: '280px', offset: 10 })
            .setLngLat([checkpoint.lon, checkpoint.lat])
            .setDOMContent(checkpointPopup(checkpoint, index === route.checkpoints.length - 1))
            .addTo(map)
        }
        return
      }
      const [line] = map.queryRenderedFeatures(event.point, { layers: ['route-hit'] })
      if (line && line.properties.index !== chosen) select(Number(line.properties.index))
    })

    for (const layer of ['checkpoints', 'route-hit']) {
      map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer' })
      map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = '' })
    }

    return () => {
      map.remove()
      mapRef.current = null
    }
  }, [])

  // Redraw lines and checkpoints when the trip or the chosen route changes.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const chosen = routes?.find((r) => r.index === selected) ?? null
    source(map, 'routes').setData(routes ? routeLines(routes) : EMPTY)
    source(map, 'segments').setData(chosen ? riskSegments(chosen) : EMPTY)
    source(map, 'checkpoints').setData(chosen ? checkpointPoints(chosen) : EMPTY)
    const highlight = ['==', ['get', 'index'], selected ?? -1]
    map.setFilter('routes-other', ['!', highlight] as maplibregl.FilterSpecification)
    map.setFilter('selected-casing', highlight as maplibregl.FilterSpecification)
  }, [ready, routes, selected])

  // Zoom to a new trip (not when only the chosen route changes, so the view stays put).
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    popupRef.current?.remove()
    const bounds = routes && boundsOf(routes)
    if (bounds) map.fitBounds(bounds, { padding: 60, maxZoom: 10, duration: 700 })
  }, [ready, routes])

  return (
    <div className="trip-map">
      <div ref={container} className="trip-map-canvas" role="region" aria-label="Route map" />
      {failed && <p className="map-message">The map could not load. Check your connection and reload.</p>}
      {routes && <RiskLegend />}
    </div>
  )
}

function source(map: MapLibreMap, id: string): GeoJSONSource {
  return map.getSource(id) as GeoJSONSource
}

// Layers from bottom to top. The heatmap will slot in under 'routes-other'.
function addLayers(map: MapLibreMap) {
  for (const id of ['routes', 'segments', 'checkpoints']) {
    map.addSource(id, { type: 'geojson', data: EMPTY })
  }

  map.addLayer({
    id: 'routes-other',
    type: 'line',
    source: 'routes',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#7b8794', 'line-width': 4, 'line-opacity': 0.75 },
  })
  map.addLayer({
    id: 'selected-casing',
    type: 'line',
    source: 'routes',
    filter: ['==', ['get', 'index'], -1],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 10 },
  })
  map.addLayer({
    id: 'selected-risk',
    type: 'line',
    source: 'segments',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 6 },
  })
  // Wide and invisible: makes the thin lines easy to click.
  map.addLayer({
    id: 'route-hit',
    type: 'line',
    source: 'routes',
    paint: { 'line-color': '#000000', 'line-width': 18, 'line-opacity': 0 },
  })
  map.addLayer({
    id: 'checkpoints',
    type: 'circle',
    source: 'checkpoints',
    paint: {
      'circle-color': ['get', 'color'],
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 4, 9, 7],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  })
}
