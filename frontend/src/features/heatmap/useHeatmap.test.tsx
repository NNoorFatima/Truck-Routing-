// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../../api/client'
import { getHeatmap } from '../../api/trips'
import { HEAT } from '../../test/heatmap'
import type { TripRequest } from '../../types/trip'
import { useHeatmap } from './useHeatmap'

vi.mock('../../api/trips', () => ({ getHeatmap: vi.fn() }))
const fetchHeat = vi.mocked(getHeatmap)

// Built once per test, like App keeps one trip object per plan.
const trip = (load: number): TripRequest => ({
  origin: { label: 'A', lat: 1, lon: 1 }, destination: { label: 'B', lat: 2, lon: 2 },
  departure: '2026-12-20T08:00:00-06:00', load_lb: load, interval_miles: 25,
})

beforeEach(() => fetchHeat.mockReset())

describe('useHeatmap', () => {
  it('does nothing without a trip', () => {
    const { result } = renderHook(() => useHeatmap(null))
    expect(result.current.state).toEqual({ status: 'idle' })
    expect(fetchHeat).not.toHaveBeenCalled()
  })

  it('loads the grid for the trip', async () => {
    fetchHeat.mockResolvedValue(HEAT)
    const t = trip(1)
    const { result } = renderHook(() => useHeatmap(t))
    expect(result.current.state.status).toBe('loading')
    await waitFor(() => expect(result.current.state).toEqual({ status: 'ready', data: HEAT }))
  })

  it('a new trip cancels the old request and never shows its grid', async () => {
    let answerOld: (value: typeof HEAT) => void = () => {}
    fetchHeat.mockImplementationOnce(() => new Promise((resolve) => { answerOld = resolve }))
    fetchHeat.mockResolvedValueOnce({ ...HEAT, hours: 1 })
    const { result, rerender } = renderHook(({ t }) => useHeatmap(t), { initialProps: { t: trip(1) } })
    const firstSignal = fetchHeat.mock.calls[0][1]!

    rerender({ t: trip(2) })
    expect(firstSignal.aborted).toBe(true)
    await waitFor(() => expect(result.current.state.status).toBe('ready'))
    answerOld(HEAT) // late answer for the old trip
    await new Promise((r) => setTimeout(r, 10))
    expect(result.current.state).toEqual({ status: 'ready', data: { ...HEAT, hours: 1 } })
  })

  it("shows the server's specific reason, not just 'check the trip details'", async () => {
    fetchHeat.mockRejectedValueOnce(new ApiError('Please check the trip details.', 400, {
      departure: ['Departure cannot be in the past.'],
    }))
    const t = trip(1)
    const { result } = renderHook(() => useHeatmap(t))
    await waitFor(() => expect(result.current.state).toEqual({ status: 'error', message: 'Departure cannot be in the past.' }))
  })

  it('reports an error and can try again', async () => {
    fetchHeat.mockRejectedValueOnce(new ApiError('Weather is busy.', 502)).mockResolvedValueOnce(HEAT)
    const t = trip(1)
    const { result } = renderHook(() => useHeatmap(t))
    await waitFor(() => expect(result.current.state).toEqual({ status: 'error', message: 'Weather is busy.' }))

    result.current.retry()
    await waitFor(() => expect(result.current.state.status).toBe('ready'))
    expect(fetchHeat).toHaveBeenCalledTimes(2)
  })
})
