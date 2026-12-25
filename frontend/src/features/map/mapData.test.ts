import { describe, expect, it } from 'vitest'

import { route } from '../../test/fixtures'
import { RISK_COLORS, UNKNOWN_COLOR } from '../../utils/risk'
import { boundsOf, checkpointPoints, riskSegments, routeLines, routeSummary, truckPosition } from './mapData'

describe('routeLines', () => {
  it('turns [lat, lon] into GeoJSON [lon, lat]', () => {
    const lines = routeLines([route(0), route(1)])
    expect(lines.features).toHaveLength(2)
    expect(lines.features[1].properties).toEqual({ index: 1, recommended: false })
    expect(lines.features[0].geometry.coordinates[0]).toEqual([-100, 40])
  })
})

describe('routeSummary', () => {
  it('names the route, its length, time and worst risk', () => {
    expect(routeSummary(route(0))).toEqual({
      title: 'Route 1 · Recommended', stats: '100 mi · 1 h 36 min', risk: 'Worst risk: High', color: RISK_COLORS.High,
    })
    expect(routeSummary(route(2)).title).toBe('Route 3')
  })

  it('says when there is no forecast', () => {
    const summary = routeSummary({ ...route(1), worst_level: null })
    expect(summary.risk).toBe('No forecast')
    expect(summary.color).toBe(UNKNOWN_COLOR)
  })
})

describe('riskSegments', () => {
  it('colours each stretch by its checkpoint and merges neighbours with the same level', () => {
    const { features } = riskSegments(route())
    expect(features.map((f) => f.properties.level)).toEqual(['Low', 'High', 'Low'])
    expect(features[1].properties.color).toBe(RISK_COLORS.High)
  })

  it('puts the High stretch between miles 37.5 and 62.5', () => {
    const high = riskSegments(route()).features[1].geometry.coordinates
    const startMile = (high[0][0] + 100) / 0.018856
    const endMile = (high[high.length - 1][0] + 100) / 0.018856
    expect(startMile).toBeCloseTo(37.5, 0)
    expect(endMile).toBeCloseTo(62.5, 0)
  })

  it('pieces join up end to end, with no gaps', () => {
    const { features } = riskSegments(route())
    for (let i = 1; i < features.length; i++) {
      const previous = features[i - 1].geometry.coordinates
      expect(features[i].geometry.coordinates[0]).toEqual(previous[previous.length - 1])
    }
  })

  it('shows stretches without a forecast in grey', () => {
    const { features } = riskSegments(route(0, ['Low', null, null, 'Low', 'Low']))
    expect(features.map((f) => f.properties.level)).toEqual(['Low', 'Unknown', 'Low'])
    expect(features[1].properties.color).toBe(UNKNOWN_COLOR)
  })

  it('scales mile marks when the drawn line is shorter than the road', () => {
    // Same line, but the road is 200 miles: the High stretch moves to the same place on the line.
    const long = { ...route(), distance_miles: 200 }
    long.checkpoints = long.checkpoints.map((c) => ({
      ...c, mile: c.mile * 2, covers_from_mile: c.covers_from_mile * 2, covers_to_mile: c.covers_to_mile * 2,
    }))
    const high = riskSegments(long).features[1].geometry.coordinates
    expect((high[0][0] + 100) / 0.018856).toBeCloseTo(37.5, 0)
  })
})

describe('checkpointPoints', () => {
  it('keeps the route and position so a click can find the checkpoint', () => {
    const points = checkpointPoints(route(2))
    expect(points.features).toHaveLength(5)
    expect(points.features[2].properties).toEqual({ route: 2, checkpoint: 2, color: RISK_COLORS.High })
  })
})

describe('boundsOf', () => {
  it('covers every route', () => {
    const north = { ...route(1), geometry: [[45, -90], [46, -89]] as [number, number][] }
    expect(boundsOf([route(0), north])).toEqual([[-100, 40], [-89, 46]])
  })

  it('is null with nothing to show', () => {
    expect(boundsOf([])).toBeNull()
  })
})

describe('truckPosition', () => {
  // Checkpoints every 25 miles, one hour apart, from 14:00 UTC.
  const timed = route()
  timed.checkpoints = timed.checkpoints.map((c, i) => ({ ...c, eta: new Date(Date.UTC(2026, 11, 20, 14 + i)).toISOString() }))
  const at = (h: number, m = 0) => Date.UTC(2026, 11, 20, h, m)
  const mileOf = (p: number[] | null) => (p![0] + 100) / 0.018856

  it('waits at the start before departure', () => {
    expect(mileOf(truckPosition(timed, at(12)))).toBeCloseTo(0, 1)
  })

  it('is between checkpoints part way through an hour', () => {
    expect(mileOf(truckPosition(timed, at(15, 30)))).toBeCloseTo(37.5, 0)
  })

  it('is on a checkpoint exactly at its ETA', () => {
    expect(mileOf(truckPosition(timed, at(16)))).toBeCloseTo(50, 0)
  })

  it('stays at the destination after arrival', () => {
    expect(mileOf(truckPosition(timed, at(23)))).toBeCloseTo(100, 0)
  })

  it('returns [lon, lat]', () => {
    expect(truckPosition(timed, at(14))![1]).toBe(40)
  })
})
