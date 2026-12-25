import 'maplibre-gl/dist/maplibre-gl.css'
import './trip-map.css'

import type { FeatureCollection, Position } from 'geojson'
import * as maplibregl from 'maplibre-gl'
import type { FilterSpecification, GeoJSONSource, Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl'
import { useEffect, useRef, useState } from 'react'
// MapLibre looks for its worker next to its own file, which the build doesn't copy: hand it the URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'

import { TRUCK_SVG } from '../../components/Icon'
import type { HeatmapResponse, Route } from '../../types/trip'
import { cellSquares, frameAt, HEATMAP_MODES, type HeatmapMode } from '../heatmap/heatmapData'
import { boundsOf, checkpointPoints, riskSegments, routeLines } from './mapData'
import { checkpointPopup, routePopup } from './popup'
import { RiskLegend } from './RiskLegend'

maplibregl.setWorkerUrl(workerUrl)

// Free vector map from OpenFreeMap: no key, no usage limit. Light, so risk colours stand out.
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/positron'
// Before a trip: the whole world, since trips can start anywhere.
const WORLD_CENTER: [number, number] = [20, 25]
// Open-Meteo's free data is CC BY 4.0, so it is credited beside the map data (which the style credits).
const WEATHER_CREDIT = 'Weather data by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a>'
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

export interface CheckpointFocus {
  checkpoint: number
  key: number // changes on every click, so clicking the same checkpoint again still flies there
}

export interface HeatmapLayer {
  data: HeatmapResponse
  mode: HeatmapMode
  hour: number
  visible: boolean
}

interface Props {
  routes: Route[] | null
  selected: number | null
  hovered: number | null
  onSelectRoute: (index: number) => void
  onHoverRoute: (index: number | null) => void
  focus: CheckpointFocus | null
  heatmap: HeatmapLayer | null
  truck: Position | null
}

export default function TripMap(props: Props) {
  const { routes, selected, hovered, focus, heatmap, truck } = props
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const popupRef = useRef<maplibregl.Popup | null>(null)
  const hoverRef = useRef<{ popup: maplibregl.Popup; index: number | null } | null>(null)
  const markersRef = useRef<maplibregl.Marker[]>([])
  const truckRef = useRef<maplibregl.Marker | null>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)

  // The map's event handlers are set up once, so they read the latest props from here.
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })

  function openPopup(map: MapLibreMap, route: Route, index: number) {
    const checkpoint = route.checkpoints[index]
    if (!checkpoint) return
    popupRef.current?.remove()
    popupRef.current = new maplibregl.Popup({ maxWidth: '280px', offset: 10 })
      .setLngLat([checkpoint.lon, checkpoint.lat])
      .setDOMContent(checkpointPopup(checkpoint, index === route.checkpoints.length - 1))
      .addTo(map)
  }

  // One popup for route summaries, reused: on each move only its position changes,
  // and its content only when the pointer reaches a different route.
  function showRouteSummary(map: MapLibreMap, event: maplibregl.MapLayerMouseEvent) {
    const index = event.features?.[0]?.properties.index
    const route = latest.current.routes?.find((r) => r.index === Number(index))
    // Over a checkpoint dot the dot's own details matter more.
    const overCheckpoint = map.queryRenderedFeatures(event.point, { layers: ['checkpoints'] }).length > 0
    if (!route || overCheckpoint) {
      hideRouteSummary()
      return
    }
    hoverRef.current ??= {
      popup: new maplibregl.Popup({
        closeButton: false, closeOnClick: false, offset: 14, maxWidth: 'none', className: 'route-hover-popup',
      }),
      index: null,
    }
    const hover = hoverRef.current
    if (hover.index !== route.index) {
      hover.popup.setDOMContent(routePopup(route))
      if (hover.index === null) hover.popup.addTo(map)
      hover.index = route.index
    }
    hover.popup.setLngLat(event.lngLat)
  }

  function hideRouteSummary() {
    if (hoverRef.current?.index == null) return
    hoverRef.current.popup.remove()
    hoverRef.current.index = null
  }

  // Create the map once.
  useEffect(() => {
    if (!container.current) return
    const map = new maplibregl.Map({
      container: container.current,
      style: MAP_STYLE,
      center: WORLD_CENTER,
      zoom: 1.4,
      attributionControl: { customAttribution: WEATHER_CREDIT },
    })
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')

    // A failed tile while panning is normal; only a map that never finished loading has failed.
    let loadedOnce = false
    map.on('load', () => {
      loadedOnce = true
      addLayers(map)
      setReady(true)
    })
    map.on('error', () => {
      if (!loadedOnce) setFailed(true)
    })

    map.on('click', (event: MapMouseEvent) => {
      const { routes: current, selected: chosen, onSelectRoute } = latest.current
      if (!current) return
      const [point] = map.queryRenderedFeatures(event.point, { layers: ['checkpoints'] })
      if (point) {
        const route = current.find((r) => r.index === point.properties.route)
        if (route) openPopup(map, route, Number(point.properties.checkpoint))
        return
      }
      const [line] = map.queryRenderedFeatures(event.point, { layers: ['route-hit'] })
      if (line && line.properties.index !== chosen) onSelectRoute(Number(line.properties.index))
    })

    // Touch screens send a fake mousemove on tap and no mouseleave after, so the summary would stick.
    const canHover = window.matchMedia?.('(hover: hover)').matches ?? true
    map.on('mousemove', 'route-hit', (event: maplibregl.MapLayerMouseEvent) => {
      const index = event.features?.[0]?.properties.index
      if (index !== undefined && index !== latest.current.hovered) latest.current.onHoverRoute(Number(index))
      if (canHover) showRouteSummary(map, event)
    })
    map.on('mouseleave', 'route-hit', () => {
      latest.current.onHoverRoute(null)
      hideRouteSummary()
    })

    for (const layer of ['checkpoints', 'route-hit']) {
      map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer' })
      map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = '' })
    }

    return () => {
      map.remove()
      mapRef.current = null
      hoverRef.current = null
    }
  }, [])

  // Lines, risk colours and checkpoints for the trip and the chosen route.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const chosen = routes?.find((r) => r.index === selected) ?? null
    popupRef.current?.remove() // its checkpoint may not be on the newly chosen route
    source(map, 'routes').setData(routes ? routeLines(routes) : EMPTY)
    source(map, 'segments').setData(chosen ? riskSegments(chosen) : EMPTY)
    source(map, 'checkpoints').setData(chosen ? checkpointPoints(chosen) : EMPTY)
    const isChosen = ['==', ['get', 'index'], selected ?? -1]
    map.setFilter('routes-other', ['!', isChosen] as FilterSpecification)
    map.setFilter('selected-casing', isChosen as FilterSpecification)
  }, [ready, routes, selected])

  // Hovering a route card (or a line) draws that route darker, on top of the grey ones.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const show = hovered !== null && hovered !== selected ? hovered : -1
    map.setFilter('routes-hover', ['==', ['get', 'index'], show] as FilterSpecification)
  }, [ready, hovered, selected])

  // A new trip: zoom to it and put down start and destination markers.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    popupRef.current?.remove()
    hideRouteSummary() // its numbers belong to the old trip
    for (const marker of markersRef.current) marker.remove()
    markersRef.current = []
    const bounds = routes && boundsOf(routes)
    if (!routes || !bounds) return

    map.fitBounds(bounds, { padding: { top: 60, bottom: 200, left: 60, right: 60 }, maxZoom: 10, duration: 700 })
    const line = routes[0].geometry
    const ends: [string, [number, number] | undefined][] = [['start', line[0]], ['end', line[line.length - 1]]]
    for (const [kind, point] of ends) {
      if (!point) continue
      const element = document.createElement('div')
      element.className = `place-marker ${kind}`
      element.setAttribute('aria-label', kind === 'start' ? 'Start' : 'Destination')
      markersRef.current.push(new maplibregl.Marker({ element }).setLngLat([point[1], point[0]]).addTo(map))
    }
  }, [ready, routes])

  // Clicking a checkpoint in the list: fly there and open its details.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !focus) return
    const route = latest.current.routes?.find((r) => r.index === latest.current.selected)
    const checkpoint = route?.checkpoints[focus.checkpoint]
    if (!route || !checkpoint) return
    map.flyTo({ center: [checkpoint.lon, checkpoint.lat], zoom: Math.max(map.getZoom(), 8), duration: 800 })
    openPopup(map, route, focus.checkpoint)
  }, [ready, focus])

  // Heatmap squares: rebuilt only for a new grid.
  const data = heatmap?.data ?? null
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    source(map, 'heat').setData(data ? cellSquares(data) : EMPTY)
  }, [ready, data])

  // Colours for the chosen weather layer.
  const mode = heatmap?.mode ?? 'risk'
  const visible = heatmap?.visible ?? false
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    map.setPaintProperty('heat', 'fill-color', HEATMAP_MODES[mode].color)
    map.setPaintProperty('heat', 'fill-opacity', HEATMAP_MODES[mode].opacity)
    map.setLayoutProperty('heat', 'visibility', visible ? 'visible' : 'none')
  }, [ready, mode, visible])

  // Moving the slider: only each square's value changes, so the GPU redraws without rebuilding shapes.
  const hour = heatmap?.hour ?? 0
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !data || !visible) return
    const values = frameAt(data, mode, hour)
    for (let i = 0; i < values.length; i++) {
      map.setFeatureState({ source: 'heat', id: i }, { value: values[i] ?? -1 })
    }
  }, [ready, data, mode, hour, visible])

  // The truck at the slider's hour.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    if (!truck) {
      truckRef.current?.remove()
      truckRef.current = null
      return
    }
    if (!truckRef.current) {
      const element = document.createElement('div')
      element.className = 'truck-marker'
      element.title = 'Where the truck will be at this time'
      element.innerHTML = TRUCK_SVG // fixed markup, no user text
      truckRef.current = new maplibregl.Marker({ element }).setLngLat(truck as [number, number]).addTo(map)
    } else {
      truckRef.current.setLngLat(truck as [number, number])
    }
  }, [ready, truck])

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

// Outlines are warm dark brown, not the brand teal, so the risk colours stay the only colours on the line.
// Layers from bottom to top: weather squares, other routes, hovered route, chosen route, checkpoints.
function addLayers(map: MapLibreMap) {
  for (const id of ['heat', 'routes', 'segments', 'checkpoints']) {
    map.addSource(id, { type: 'geojson', data: EMPTY })
  }
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const

  map.addLayer({
    id: 'heat',
    type: 'fill',
    source: 'heat',
    layout: { visibility: 'none' },
    paint: { 'fill-color': HEATMAP_MODES.risk.color, 'fill-opacity': HEATMAP_MODES.risk.opacity, 'fill-antialias': false },
  })
  map.addLayer({
    id: 'routes-other',
    type: 'line',
    source: 'routes',
    layout: round,
    paint: { 'line-color': '#958d7d', 'line-width': 4, 'line-opacity': 0.8 },
  })
  map.addLayer({
    id: 'routes-hover',
    type: 'line',
    source: 'routes',
    filter: ['==', ['get', 'index'], -1],
    layout: round,
    paint: { 'line-color': '#3a3226', 'line-width': 6 },
  })
  map.addLayer({
    id: 'selected-casing',
    type: 'line',
    source: 'routes',
    filter: ['==', ['get', 'index'], -1],
    layout: round,
    paint: { 'line-color': '#3a3226', 'line-width': 11 },
  })
  map.addLayer({
    id: 'selected-risk',
    type: 'line',
    source: 'segments',
    layout: round,
    paint: { 'line-color': ['get', 'color'], 'line-width': 6 },
  })
  // Wide and invisible: makes the thin lines easy to hover and click.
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
