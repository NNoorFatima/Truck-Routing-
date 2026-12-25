import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { TripRequest } from '../types/trip'
import { ApiError, fallbackMessage, request } from './client'
import { getHeatmap, planTrip, searchPlaces } from './trips'

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

function reply(status: number, body: unknown) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
}

const TRIP: TripRequest = {
  origin: { label: 'Dallas, Texas, US', lat: 32.78, lon: -96.8 },
  destination: { label: 'Chicago, Illinois, US', lat: 41.88, lon: -87.62 },
  departure: '2026-12-20T08:00:00-06:00',
  load_lb: 42000,
  interval_miles: 25,
}

describe('request', () => {
  it('returns the JSON body on success', async () => {
    fetchMock.mockResolvedValue(reply(200, { status: 'ok' }))
    await expect(request('/api/health/')).resolves.toEqual({ status: 'ok' })
  })

  it("turns a 400 into ApiError with the server's message and field errors", async () => {
    fetchMock.mockResolvedValue(reply(400, {
      error: 'Please check the trip details.',
      fields: { load_lb: ['Load cannot be negative.'], origin: { lat: ['Too far north.'] } },
    }))

    const error = await request('/api/trips/plan/').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    const apiError = error as ApiError
    expect(apiError.status).toBe(400)
    expect(apiError.message).toBe('Please check the trip details.')
    expect(apiError.fieldMessage('load_lb')).toBe('Load cannot be negative.')
    expect(apiError.fieldMessage('origin')).toBe('Too far north.') // nested message found
    expect(apiError.fieldMessage('departure')).toBeUndefined()
  })

  it('keeps the message of a 422 or 502 error', async () => {
    fetchMock.mockResolvedValue(reply(422, { error: 'This trip is too long for the route service.' }))
    await expect(request('/api/trips/plan/')).rejects.toMatchObject({
      status: 422, message: 'This trip is too long for the route service.',
    })
  })

  // The backend answers 503 when an outside service is only busy (its free usage limit).
  it('keeps the message of a busy 503 and offers to try again', async () => {
    fetchMock.mockResolvedValue(reply(503, { error: 'The route service is busy right now. Please try again in a minute.' }))
    const error = await request('/api/trips/plan/').catch((e: unknown) => e)
    expect(error).toMatchObject({ status: 503, message: 'The route service is busy right now. Please try again in a minute.' })
    expect((error as ApiError).retryable).toBe(true)
  })

  it('handles an error page that is not JSON', async () => {
    fetchMock.mockResolvedValue(reply(500, '<html>Internal Server Error</html>'))
    await expect(request('/api/trips/plan/')).rejects.toMatchObject({
      status: 500, message: 'Something went wrong on our side. Please try again.', fields: {},
    })
  })

  // The dev proxy answers 502 with an empty body when Django is not running.
  it('explains a server that is down instead of showing a code', async () => {
    fetchMock.mockResolvedValue(reply(502, ''))
    await expect(request('/api/geocode/?q=Dallas')).rejects.toMatchObject({
      status: 502, message: "The app's server isn't responding. It may be restarting. Please try again in a moment.",
    })
  })

  it.each([
    [429, 'Too many requests right now. Please wait a minute and try again.'],
    [404, 'This part of the app could not be found. Please reload the page.'],
    [400, 'Please check the trip details and try again.'],
    [418, 'Something went wrong (error 418). Please try again.'],
  ])('a bare %i gets a plain message', (status, message) => {
    expect(fallbackMessage(status)).toBe(message)
  })

  it('never shows a raw status code for any error', () => {
    for (let status = 400; status < 600; status++) {
      expect(fallbackMessage(status)).not.toMatch(/Request failed/)
    }
  })

  it('knows which errors are worth trying again', () => {
    expect(new ApiError('', 0).retryable).toBe(true)
    expect(new ApiError('', 429).retryable).toBe(true)
    expect(new ApiError('', 502).retryable).toBe(true)
    expect(new ApiError('', 400).retryable).toBe(false)
    expect(new ApiError('', 422).retryable).toBe(false)
  })

  it('reports an unreachable server as status 0', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(request('/api/health/')).rejects.toMatchObject({
      status: 0, message: "Can't reach the server. Check your connection and try again.",
    })
  })

  it('reports a slow server as a timeout', async () => {
    // Never answers on its own; only gives up when the timeout aborts it.
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    }))
    await expect(request('/api/trips/plan/', { timeoutMs: 20 })).rejects.toMatchObject({
      status: 0, message: 'The server took too long to answer. Please try again.',
    })
  })

  it('passes a cancel from the caller through as an abort, not an ApiError', async () => {
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    const controller = new AbortController()
    const pending = request('/api/geocode/?q=Da', { signal: controller.signal })
    controller.abort()

    const error = await pending.catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(ApiError)
    expect((error as DOMException).name).toBe('AbortError')
  })
})

describe('trip API calls', () => {
  it('searchPlaces encodes the query and returns the results list', async () => {
    const places = [{ label: 'Fort Worth, Texas, US', lat: 32.75, lon: -97.33 }]
    fetchMock.mockResolvedValue(reply(200, { results: places }))

    await expect(searchPlaces('Fort Worth & co')).resolves.toEqual(places)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/geocode/?q=Fort%20Worth%20%26%20co')
  })

  it.each([
    ['planTrip', planTrip, '/api/trips/plan/'],
    ['getHeatmap', getHeatmap, '/api/trips/heatmap/'],
  ] as const)('%s posts the trip as JSON', async (_name, call, url) => {
    fetchMock.mockResolvedValue(reply(200, {}))
    await call(TRIP)

    const [calledUrl, init] = fetchMock.mock.calls[0]
    expect(calledUrl).toBe(url)
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init?.body as string)).toEqual(TRIP)
  })
})
