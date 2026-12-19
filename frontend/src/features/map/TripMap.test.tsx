// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { route } from '../../test/fixtures'
import TripMap from './TripMap'

// A stand-in for MapLibre (WebGL does not run in tests). It records what the component asks of it.
const fake = vi.hoisted(() => ({
  maps: [] as any[],
  popups: [] as any[],
}))

vi.mock('maplibre-gl', () => {
  class FakeMap {
    handlers: Record<string, ((e?: any) => void)[]> = {}
    sources: Record<string, { setData: ReturnType<typeof vi.fn> }> = {}
    layers: string[] = []
    filters: Record<string, unknown> = {}
    rendered: Record<string, any[]> = {}
    canvas = { style: { cursor: '' } }
    fitBounds = vi.fn()
    remove = vi.fn()
    constructor() { fake.maps.push(this) }
    addControl() {}
    on(event: string, layerOrFn: any, fn?: any) {
      const key = fn ? `${event}:${layerOrFn}` : event
      ;(this.handlers[key] ??= []).push(fn ?? layerOrFn)
    }
    emit(event: string, payload?: any) { for (const h of this.handlers[event] ?? []) h(payload) }
    loaded() { return true }
    addSource(id: string) { this.sources[id] = { setData: vi.fn() } }
    getSource(id: string) { return this.sources[id] }
    addLayer(layer: { id: string }) { this.layers.push(layer.id) }
    setFilter(id: string, filter: unknown) { this.filters[id] = filter }
    getCanvas() { return this.canvas }
    queryRenderedFeatures(_point: unknown, { layers }: { layers: string[] }) { return this.rendered[layers[0]] ?? [] }
  }
  class FakePopup {
    content: HTMLElement | null = null
    remove = vi.fn()
    constructor() { fake.popups.push(this) }
    setLngLat() { return this }
    setDOMContent(node: HTMLElement) { this.content = node; return this }
    addTo() { return this }
  }
  return { Map: FakeMap, Popup: FakePopup, NavigationControl: class {} }
})

function loadedMap() {
  const map = fake.maps[fake.maps.length - 1]
  act(() => map.emit('load'))
  return map
}

beforeEach(() => {
  fake.maps.length = 0
  fake.popups.length = 0
})

describe('TripMap', () => {
  const routes = [route(0), route(1), route(2)]

  it('draws all routes, and the chosen one in risk colours with its checkpoints', () => {
    render(<TripMap routes={routes} selected={1} onSelectRoute={() => {}} />)
    const map = loadedMap()

    expect(map.layers).toEqual(['routes-other', 'selected-casing', 'selected-risk', 'route-hit', 'checkpoints'])
    expect(map.sources.routes.setData.mock.lastCall[0].features).toHaveLength(3)
    expect(map.sources.segments.setData.mock.lastCall[0].features.map((f: any) => f.properties.level))
      .toEqual(['Low', 'High', 'Low'])
    expect(map.sources.checkpoints.setData.mock.lastCall[0].features[0].properties.route).toBe(1)
    expect(map.filters['selected-casing']).toEqual(['==', ['get', 'index'], 1])
  })

  it('zooms to a new trip but not when only the chosen route changes', () => {
    const { rerender } = render(<TripMap routes={routes} selected={0} onSelectRoute={() => {}} />)
    const map = loadedMap()
    expect(map.fitBounds).toHaveBeenCalledTimes(1)

    rerender(<TripMap routes={routes} selected={2} onSelectRoute={() => {}} />)
    expect(map.fitBounds).toHaveBeenCalledTimes(1)

    rerender(<TripMap routes={[route(0)]} selected={0} onSelectRoute={() => {}} />)
    expect(map.fitBounds).toHaveBeenCalledTimes(2)
  })

  it('clicking another route selects it', () => {
    const onSelectRoute = vi.fn()
    render(<TripMap routes={routes} selected={0} onSelectRoute={onSelectRoute} />)
    const map = loadedMap()

    map.rendered['route-hit'] = [{ properties: { index: 2 } }]
    map.emit('click', { point: { x: 1, y: 1 } })
    expect(onSelectRoute).toHaveBeenCalledWith(2)
  })

  it('clicking a checkpoint opens its details', () => {
    render(<TripMap routes={routes} selected={0} onSelectRoute={() => {}} />)
    const map = loadedMap()

    map.rendered.checkpoints = [{ properties: { route: 0, checkpoint: 2 } }]
    map.emit('click', { point: { x: 1, y: 1 } })
    expect(fake.popups).toHaveLength(1)
    expect(fake.popups[0].content.textContent).toContain('High risk')
  })

  it('uses the latest trip in click handlers', () => {
    const onSelectRoute = vi.fn()
    const { rerender } = render(<TripMap routes={routes} selected={0} onSelectRoute={() => {}} />)
    const map = loadedMap()
    rerender(<TripMap routes={routes} selected={1} onSelectRoute={onSelectRoute} />)

    map.rendered['route-hit'] = [{ properties: { index: 1 } }]
    map.emit('click', { point: { x: 1, y: 1 } })
    expect(onSelectRoute).not.toHaveBeenCalled() // already the chosen one

    map.rendered['route-hit'] = [{ properties: { index: 0 } }]
    map.emit('click', { point: { x: 1, y: 1 } })
    expect(onSelectRoute).toHaveBeenCalledWith(0)
  })

  it('shows the legend only once there is a trip', () => {
    const { rerender } = render(<TripMap routes={null} selected={null} onSelectRoute={() => {}} />)
    expect(screen.queryByLabelText('Risk colours')).not.toBeInTheDocument()
    rerender(<TripMap routes={routes} selected={0} onSelectRoute={() => {}} />)
    expect(screen.getByLabelText('Risk colours')).toBeInTheDocument()
  })

  it('removes the map when it leaves the page', () => {
    const { unmount } = render(<TripMap routes={null} selected={null} onSelectRoute={() => {}} />)
    const map = loadedMap()
    unmount()
    expect(map.remove).toHaveBeenCalled()
  })
})
