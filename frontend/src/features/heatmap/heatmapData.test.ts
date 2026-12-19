import { describe, expect, it } from 'vitest'

import { HEAT } from '../../test/heatmap'
import { cellSquares, frameAt, HEATMAP_MODES, startTime } from './heatmapData'

describe('cellSquares', () => {
  it('makes one closed square per cell, centred on it, with a numeric id', () => {
    const { features } = cellSquares(HEAT)
    expect(features).toHaveLength(2)
    expect(features[1].id).toBe(1)
    expect(features[0].geometry.coordinates[0]).toEqual([
      [-100.5, 39.75], [-99.5, 39.75], [-99.5, 40.25], [-100.5, 40.25], [-100.5, 39.75],
    ])
  })

  it('neighbouring squares touch, with no gap or overlap', () => {
    const [a, b] = cellSquares(HEAT).features
    expect(a.geometry.coordinates[0][1][0]).toBe(b.geometry.coordinates[0][0][0])
  })
})

describe('frameAt', () => {
  it('gives the values of the chosen layer for that hour', () => {
    expect(frameAt(HEAT, 'risk', 1)).toEqual([2, null])
    expect(frameAt(HEAT, 'wind', 2)).toEqual([60, 50])
    expect(frameAt(HEAT, 'rain', 0)).toEqual([0, 0.2])
    expect(frameAt(HEAT, 'snow', 2)).toEqual([1.5, 0])
  })

  it('stays inside the hours the server sent', () => {
    expect(frameAt(HEAT, 'risk', -3)).toEqual([0, 1])
    expect(frameAt(HEAT, 'risk', 99)).toEqual([4, 3])
  })
})

describe('HEATMAP_MODES', () => {
  it('has a label and legend for every layer', () => {
    for (const mode of Object.values(HEATMAP_MODES)) {
      expect(mode.label).toBeTruthy()
      expect(mode.legend.length).toBeGreaterThan(1)
    }
  })

  it('risk colours match the five risk levels', () => {
    expect(HEATMAP_MODES.risk.legend.map((s) => s.label)).toEqual(['Low', 'Moderate', 'High', 'Severe', 'No Travel'])
  })
})

it('startTime reads hour 0', () => {
  expect(startTime(HEAT)).toBe(Date.UTC(2026, 11, 20, 14))
})
