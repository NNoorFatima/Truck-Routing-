// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { route } from '../../test/fixtures'
import type { HeatmapResponse } from '../../types/trip'
import TripMap from './TripMap'

// A stand-in for MapLibre (WebGL does not run in tests). It records what the component asks of it.
const fake = vi.hoisted(() => ({ maps: [] as any[], popups: [] as any[], markers: [] as any[] }))

vi.mock('maplibre-gl', () => {
  class FakeMap {
    handlers: Record<string, ((e?: any) => void)[]> = {}
    sources: Record<string, { setData: ReturnType<typeof vi.fn> }> = {}
    layers: string[] = []
    filters: Record<string, unknown> = {}
    paint: Record<string, unknown> = {}
    layout: Record<string, unknown> = {}
    states = new Map<number, unknown>()
    rendered: Record<string, any[]> = {}
    canvas = { style: { cursor: '' } }
    fitBounds = vi.fn()
    flyTo = vi.fn()
    remove = vi.fn()
    constructor() { fake.maps.push(this) }
    addControl() {}
    on(event: string, layerOrFn: any, fn?: any) {
      const key = fn ? `${event}:${layerOrFn}` : event
      ;(this.handlers[key] ??= []).push(fn ?? layerOrFn)
    }
    emit(event: string, payload?: any) { for (const h of this.handlers[event] ?? []) h(payload) }
    loaded() { return true }
    getZoom() { return 5 }
    addSource(id: string) { this.sources[id] = { setData: vi.fn() } }
    getSource(id: string) { return this.sources[id] }
    addLayer(layer: { id: string }) { this.layers.push(layer.id) }
    setFilter(id: string, filter: unknown) { this.filters[id] = filter }
    setPaintProperty(id: string, name: string, value: unknown) { this.paint[`${id}.${name}`] = value }
    setLayoutProperty(id: string, name: string, value: unknown) { this.layout[`${id}.${name}`] = value }
    setFeatureState(target: { id: number }, state: unknown) { this.states.set(target.id, state) }
    getCanvas() { return this.canvas }
    queryRenderedFeatures(_point: unknown, { layers }: { layers: string[] }) { return this.rendered[layers[0]] ?? [] }
  }
  class FakePopup {
    content: HTMLElement | null = null
    lngLat: unknown = null
    options: Record<string, unknown>
    remove = vi.fn()
    addTo = vi.fn(() => this)
    setDOMContent = vi.fn((node: HTMLElement) => { this.content = node; return this })
    constructor(options: Record<string, unknown> = {}) { this.options = options; fake.popups.push(this) }
    setLngLat(lngLat: unknown) { this.lngLat = lngLat; return this }
  }
  class FakeMarker {
    element: HTMLElement
    lngLat: unknown = null
    remove = vi.fn()
    constructor({ element }: { element: HTMLElement }) { this.element = element; fake.markers.push(this) }
    setLngLat(lngLat: unknown) { this.lngLat = lngLat; return this }
    addTo() { return this }
  }
  return { Map: FakeMap, Popup: FakePopup, Marker: FakeMarker, NavigationControl: class {}, setWorkerUrl: vi.fn() }
})

const routes = [route(0), route(1), route(2)]
const HEAT: HeatmapResponse = {
  start: '2026-12-20T14:00:00Z', hours: 3, cell_size_deg: { lat: 0.5, lon: 0.5 },
  cells: [[40, -100], [40, -99.5]],
  risk: [[0, 1], [2, null], [4, 3]],
  wind_mph: [[5, 10], [30, null], [60, 50]],
  rain_in_hr: [[0, 0], [0, 0], [0, 0]],
  snow_in_hr: [[0, 0], [0, 0], [0, 0]],
}

type Props = ComponentProps<typeof TripMap>
function props(changes: Partial<Props> = {}): Props {
  return {
    routes, selected: 0, hovered: null, onSelectRoute: () => {}, onHoverRoute: () => {},
    focus: null, heatmap: null, truck: null, ...changes,
  }
}

function loadedMap() {
  const map = fake.maps[fake.maps.length - 1]
  act(() => map.emit('load'))
  return map
}

beforeEach(() => {
  fake.maps.length = 0
  fake.popups.length = 0
  fake.markers.length = 0
})

describe('TripMap', () => {
  it('draws all routes, and the chosen one in risk colours with its checkpoints', () => {
    render(<TripMap {...props({ selected: 1 })} />)
    const map = loadedMap()

    expect(map.layers).toEqual(
      ['heat', 'routes-other', 'routes-hover', 'selected-casing', 'selected-risk', 'route-hit', 'checkpoints'])
    expect(map.sources.routes.setData.mock.lastCall[0].features).toHaveLength(3)
    expect(map.sources.segments.setData.mock.lastCall[0].features.map((f: any) => f.properties.level))
      .toEqual(['Low', 'High', 'Low'])
    expect(map.sources.checkpoints.setData.mock.lastCall[0].features[0].properties.route).toBe(1)
    expect(map.filters['selected-casing']).toEqual(['==', ['get', 'index'], 1])
  })

  it('zooms to a new trip and pins start and destination, but not when only the chosen route changes', () => {
    const { rerender } = render(<TripMap {...props()} />)
    const map = loadedMap()
    expect(map.fitBounds).toHaveBeenCalledTimes(1)
    expect(fake.markers.map((m) => m.element.className)).toEqual(['place-marker start', 'place-marker end'])

    rerender(<TripMap {...props({ selected: 2 })} />)
    expect(map.fitBounds).toHaveBeenCalledTimes(1)

    rerender(<TripMap {...props({ routes: [route(0)] })} />)
    expect(map.fitBounds).toHaveBeenCalledTimes(2)
    expect(fake.markers[0].remove).toHaveBeenCalled() // old pins cleared
  })

  it('clicking another route selects it', () => {
    const onSelectRoute = vi.fn()
    render(<TripMap {...props({ onSelectRoute })} />)
    const map = loadedMap()

    map.rendered['route-hit'] = [{ properties: { index: 2 } }]
    map.emit('click', { point: { x: 1, y: 1 } })
    expect(onSelectRoute).toHaveBeenCalledWith(2)
  })

  it('a hovered route is drawn on top, and hovering a line reports it', () => {
    const onHoverRoute = vi.fn()
    const { rerender } = render(<TripMap {...props({ onHoverRoute })} />)
    const map = loadedMap()

    rerender(<TripMap {...props({ onHoverRoute, hovered: 2 })} />)
    expect(map.filters['routes-hover']).toEqual(['==', ['get', 'index'], 2])

    rerender(<TripMap {...props({ onHoverRoute, hovered: 0 })} />) // the chosen one is already on top
    expect(map.filters['routes-hover']).toEqual(['==', ['get', 'index'], -1])

    map.emit('mousemove:route-hit', { features: [{ properties: { index: 1 } }] })
    expect(onHoverRoute).toHaveBeenLastCalledWith(1)
    map.emit('mouseleave:route-hit')
    expect(onHoverRoute).toHaveBeenLastCalledWith(null)
  })

  it('hovering any route line shows its summary in one reused popup', () => {
    render(<TripMap {...props()} />)
    const map = loadedMap()
    const move = (index: number, lng: number) => map.emit('mousemove:route-hit',
      { point: { x: 1, y: 1 }, lngLat: { lng, lat: 40 }, features: [{ properties: { index } }] })

    move(1, -99.5)
    expect(fake.popups).toHaveLength(1)
    const popup = fake.popups[0]
    expect(popup.content.textContent).toContain('Route 2')
    expect(popup.content.textContent).toContain('100 mi · 1 h 36 min')
    expect(popup.content.textContent).toContain('Worst risk: High')
    expect(popup.lngLat).toEqual({ lng: -99.5, lat: 40 })

    move(1, -99.4) // same route: only moves
    expect(popup.lngLat).toEqual({ lng: -99.4, lat: 40 })
    expect(popup.setDOMContent).toHaveBeenCalledTimes(1)

    move(0, -99.3) // the chosen route counts too
    expect(popup.content.textContent).toContain('Route 1 · Recommended')
    expect(popup.addTo).toHaveBeenCalledTimes(1)
    expect(fake.popups).toHaveLength(1)

    map.emit('mouseleave:route-hit')
    expect(popup.remove).toHaveBeenCalledTimes(1)
  })

  it('hides the route summary over a checkpoint dot', () => {
    render(<TripMap {...props()} />)
    const map = loadedMap()
    const event = { point: { x: 1, y: 1 }, lngLat: { lng: -99, lat: 40 }, features: [{ properties: { index: 0 } }] }
    map.emit('mousemove:route-hit', event)
    const popup = fake.popups[0]

    map.rendered.checkpoints = [{ properties: { route: 0, checkpoint: 2 } }]
    map.emit('mousemove:route-hit', event)
    expect(popup.remove).toHaveBeenCalledTimes(1)
  })

  it('clicking a checkpoint on the map opens its details', () => {
    render(<TripMap {...props()} />)
    const map = loadedMap()

    map.rendered.checkpoints = [{ properties: { route: 0, checkpoint: 2 } }]
    map.emit('click', { point: { x: 1, y: 1 } })
    expect(fake.popups).toHaveLength(1)
    expect(fake.popups[0].content.textContent).toContain('High risk')
  })

  it('a checkpoint chosen in the list flies the map there, every time it is clicked', () => {
    const { rerender } = render(<TripMap {...props()} />)
    const map = loadedMap()

    rerender(<TripMap {...props({ focus: { checkpoint: 2, key: 1 } })} />)
    expect(map.flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: [-99, 40], zoom: 8 }))
    expect(fake.popups[0].content.textContent).toContain('Mile 50')

    rerender(<TripMap {...props({ focus: { checkpoint: 2, key: 2 } })} />)
    expect(map.flyTo).toHaveBeenCalledTimes(2)
  })

  it('uses the latest trip in click handlers', () => {
    const onSelectRoute = vi.fn()
    const { rerender } = render(<TripMap {...props()} />)
    const map = loadedMap()
    rerender(<TripMap {...props({ selected: 1, onSelectRoute })} />)

    map.rendered['route-hit'] = [{ properties: { index: 1 } }]
    map.emit('click', { point: { x: 1, y: 1 } })
    expect(onSelectRoute).not.toHaveBeenCalled() // already the chosen one

    map.rendered['route-hit'] = [{ properties: { index: 0 } }]
    map.emit('click', { point: { x: 1, y: 1 } })
    expect(onSelectRoute).toHaveBeenCalledWith(0)
  })

  describe('heatmap', () => {
    it('builds the squares once and sets each square value for the hour', () => {
      const heat = { data: HEAT, mode: 'risk' as const, hour: 0, visible: true }
      const { rerender } = render(<TripMap {...props({ heatmap: heat })} />)
      const map = loadedMap()

      expect(map.sources.heat.setData.mock.lastCall[0].features).toHaveLength(2)
      expect(map.layout['heat.visibility']).toBe('visible')
      expect(map.states.get(0)).toEqual({ value: 0 })
      expect(map.states.get(1)).toEqual({ value: 1 })

      rerender(<TripMap {...props({ heatmap: { ...heat, hour: 1 } })} />)
      expect(map.states.get(0)).toEqual({ value: 2 })
      expect(map.states.get(1)).toEqual({ value: -1 }) // no forecast
      expect(map.sources.heat.setData).toHaveBeenCalledTimes(1) // the grid once, not once per hour
    })

    it('switches the colour scale and values with the layer type', () => {
      const heat = { data: HEAT, mode: 'risk' as const, hour: 2, visible: true }
      const { rerender } = render(<TripMap {...props({ heatmap: heat })} />)
      const map = loadedMap()
      const riskColors = map.paint['heat.fill-color']

      rerender(<TripMap {...props({ heatmap: { ...heat, mode: 'wind' } })} />)
      expect(map.paint['heat.fill-color']).not.toEqual(riskColors)
      expect(map.states.get(0)).toEqual({ value: 60 })
    })

    it('hides the layer when switched off', () => {
      render(<TripMap {...props({ heatmap: { data: HEAT, mode: 'risk', hour: 0, visible: false } })} />)
      const map = loadedMap()
      expect(map.layout['heat.visibility']).toBe('none')
      expect(map.states.size).toBe(0) // no work while hidden
    })
  })

  it('shows the truck where it is at the slider hour, and removes it with no trip', () => {
    const { rerender } = render(<TripMap {...props({ truck: [-99.5, 40] })} />)
    loadedMap()
    const truck = fake.markers.find((m) => m.element.className === 'truck-marker')
    expect(truck.lngLat).toEqual([-99.5, 40])

    rerender(<TripMap {...props({ truck: [-99, 40] })} />)
    expect(truck.lngLat).toEqual([-99, 40]) // moved, not recreated
    expect(fake.markers.filter((m) => m.element.className === 'truck-marker')).toHaveLength(1)

    rerender(<TripMap {...props({ truck: null })} />)
    expect(truck.remove).toHaveBeenCalled()
  })

  it('shows the legend only once there is a trip', () => {
    const { rerender } = render(<TripMap {...props({ routes: null, selected: null })} />)
    expect(screen.queryByLabelText('Risk colours')).not.toBeInTheDocument()
    rerender(<TripMap {...props()} />)
    expect(screen.getByLabelText('Risk colours')).toBeInTheDocument()
  })

  it('a tile failing after the map loaded does not claim the whole map failed', () => {
    render(<TripMap {...props()} />)
    const map = loadedMap()
    act(() => map.emit('error'))
    expect(screen.queryByText(/The map could not load/)).not.toBeInTheDocument()
  })

  it('a map that never loads says so', () => {
    render(<TripMap {...props()} />)
    const map = fake.maps[fake.maps.length - 1]
    act(() => map.emit('error'))
    expect(screen.getByText(/The map could not load/)).toBeInTheDocument()
  })

  it('switching routes closes a checkpoint popup from the old route', () => {
    const { rerender } = render(<TripMap {...props()} />)
    const map = loadedMap()
    map.rendered.checkpoints = [{ properties: { route: 0, checkpoint: 2 } }]
    map.emit('click', { point: { x: 1, y: 1 } })
    const popup = fake.popups[0]

    rerender(<TripMap {...props({ selected: 1 })} />)
    expect(popup.remove).toHaveBeenCalled()
  })

  it('removes the map when it leaves the page', () => {
    const { unmount } = render(<TripMap {...props({ routes: null, selected: null })} />)
    const map = loadedMap()
    unmount()
    expect(map.remove).toHaveBeenCalled()
  })
})
