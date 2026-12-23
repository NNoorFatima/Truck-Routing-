// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import App from './App'
import { ApiError } from './api/client'
import { getHeatmap, planTrip, searchPlaces } from './api/trips'
import { route } from './test/fixtures'
import { HEAT } from './test/heatmap'
import type { PlanResponse } from './types/trip'

vi.mock('./api/trips', () => ({ searchPlaces: vi.fn(), planTrip: vi.fn(), getHeatmap: vi.fn() }))

// The real map needs WebGL; this stand-in shows what App hands it.
const mapProps = vi.hoisted(() => ({ last: null as any }))
vi.mock('./features/map/TripMap', () => ({
  default: (props: any) => {
    mapProps.last = props
    return <div data-testid="map" />
  },
}))

const DALLAS = { label: 'Dallas, Texas, US', lat: 32.78, lon: -96.8 }
const CHICAGO = { label: 'Chicago, Illinois, US', lat: 41.88, lon: -87.62 }

function planFor(): PlanResponse {
  const routes = [route(0), route(1), route(2)]
  routes.forEach((r) => {
    r.recommended = r.index === 1
    r.checkpoints = r.checkpoints.map((c, i) => ({ ...c, eta: new Date(Date.UTC(2026, 11, 20, 14 + i)).toISOString() }))
  })
  return {
    trip: { origin: DALLAS, destination: CHICAGO, departure: '2026-12-20T08:15:00-06:00', load_lb: 42000, interval_miles: 25 },
    recommendation: { best_route_index: 1, ranking: [1, 0, 2], reasons: ['Beats route 1: shorter travel time.'], warnings: [] },
    routes,
  }
}

async function planATrip(user: ReturnType<typeof userEvent.setup>) {
  for (const [label, query] of [['From', 'Dallas'], ['To', 'Chicago']]) {
    await user.type(screen.getByRole('combobox', { name: label }), query)
    await user.click(await screen.findByRole('option'))
  }
  fireEvent.change(screen.getByLabelText('Load (lb)'), { target: { value: '42000' } })
  await user.click(screen.getByRole('button', { name: 'Find safest route' }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-20T14:00:00Z'))
  vi.mocked(searchPlaces).mockImplementation(async (q) => (q.startsWith('Dal') ? [DALLAS] : [CHICAGO]))
  vi.mocked(planTrip).mockResolvedValue(planFor())
  vi.mocked(getHeatmap).mockResolvedValue(HEAT)
  mapProps.last = null
})

describe('App', () => {
  it('starts with the form, steps and an empty-map hint', async () => {
    render(<App />)
    expect(screen.getByRole('heading', { name: 'Truck Route Planner' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Plan a trip' })).toBeInTheDocument()
    expect(screen.getByLabelText('How it works')).toBeInTheDocument()
    expect(screen.getByText('Plan a trip to compare routes')).toBeInTheDocument()
    expect(screen.queryByLabelText('Weather over time')).not.toBeInTheDocument()
  })

  it('plans a trip: loading, then the pick, the cards and the map', async () => {
    let answer: (plan: PlanResponse) => void = () => {}
    vi.mocked(planTrip).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)

    expect(screen.getByText('Finding routes and checking the forecast…')).toBeInTheDocument()
    expect(screen.getByLabelText('Planning routes')).toHaveAttribute('aria-busy', 'true')

    await act(async () => answer(planFor()))
    expect(screen.getByRole('heading', { name: 'Take route 2' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { pressed: true })[0]).toHaveTextContent('Route 2')
    expect(mapProps.last.selected).toBe(1)
    expect(screen.getByLabelText('Planned trip')).toHaveTextContent('Dallas, Texas, US')
    expect(screen.queryByRole('heading', { name: 'Plan a trip' })).not.toBeInTheDocument() // form folded away
  })

  it('cards and map stay in step: hover, select, checkpoint focus', async () => {
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)
    const cards = within(await screen.findByLabelText('Route options, best first')).getAllByRole('button')

    await user.hover(cards[2]) // Route 3
    expect(mapProps.last.hovered).toBe(2)
    await user.click(cards[2])
    expect(mapProps.last.selected).toBe(2)
    expect(screen.getByRole('heading', { name: /Route 3 checkpoints/ })).toBeInTheDocument()

    act(() => mapProps.last.onHoverRoute(0)) // hovering a line on the map lights up its card
    expect(cards[1]).toHaveClass('hovered')

    await user.click(screen.getByRole('button', { name: /Mile 50/ }))
    expect(mapProps.last.focus).toMatchObject({ checkpoint: 2 })
  })

  it('shows the weather layer and moves the truck with the slider', async () => {
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)

    const slider = await screen.findByRole('slider')
    expect(mapProps.last.heatmap).toMatchObject({ mode: 'risk', hour: 0, visible: true })
    const start = mapProps.last.truck

    fireEvent.change(slider, { target: { value: '2' } }) // 10:00 Chicago: 2 hours along
    expect(mapProps.last.heatmap.hour).toBe(2)
    expect(mapProps.last.truck[0]).toBeGreaterThan(start[0])
    expect(screen.getByText('Arrive')).toBeInTheDocument()
  })

  it('asks for the weather layer at the same time as the routes', async () => {
    vi.mocked(planTrip).mockImplementationOnce(() => new Promise(() => {})) // routes never answer
    vi.mocked(getHeatmap).mockClear()
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)
    expect(getHeatmap).toHaveBeenCalledTimes(1)
    expect(vi.mocked(getHeatmap).mock.calls[0][0]).toEqual(vi.mocked(planTrip).mock.lastCall![0])
  })

  it('edit reopens the form with the entries kept', async () => {
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)
    await user.click(await screen.findByRole('button', { name: 'Edit trip' }))
    expect(screen.getByRole('combobox', { name: 'From' })).toHaveValue(DALLAS.label)
    expect(screen.getByLabelText('Load (lb)')).toHaveValue(42000)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByLabelText('Planned trip')).toBeInTheDocument()
  })

  it('shows a server problem in a banner and keeps the form open', async () => {
    vi.mocked(planTrip).mockRejectedValueOnce(new ApiError('No truck route connects these places.', 422))
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('No truck route connects these places.')
    expect(screen.getByRole('heading', { name: 'Plan a trip' })).toBeVisible()
  })
})

describe('App errors', () => {
  it('a failed plan can be tried again with the same trip', async () => {
    vi.mocked(planTrip)
      .mockRejectedValueOnce(new ApiError("The app's server isn't responding.", 502))
      .mockResolvedValueOnce(planFor())
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('Service unavailable')
    await user.click(within(banner).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Take route 2' })).toBeInTheDocument()
    expect(vi.mocked(planTrip).mock.calls[1][0]).toEqual(vi.mocked(planTrip).mock.calls[0][0])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a new search clears the hover, even if it then fails', async () => {
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)
    await screen.findByLabelText('Route options, best first')
    // Hovering a line on the map: no card mouse-leave will ever clear it.
    act(() => mapProps.last.onHoverRoute(2))
    expect(mapProps.last.hovered).toBe(2)

    vi.mocked(planTrip).mockRejectedValueOnce(new ApiError('Busy.', 502))
    await user.click(screen.getByRole('button', { name: 'Edit trip' }))
    await user.click(screen.getByRole('button', { name: 'Find safest route' }))
    await screen.findByRole('alert')
    expect(mapProps.last.hovered).toBeNull()
  })

  it('after a failed search the weather layer goes back to the trip still shown', async () => {
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)
    await screen.findByRole('slider')
    const shown = vi.mocked(getHeatmap).mock.lastCall![0]

    vi.mocked(planTrip).mockRejectedValueOnce(new ApiError('Busy.', 502))
    await user.click(screen.getByRole('button', { name: 'Edit trip' }))
    fireEvent.change(screen.getByLabelText('Load (lb)'), { target: { value: '10000' } })
    await user.click(screen.getByRole('button', { name: 'Find safest route' }))
    await screen.findByRole('alert')
    expect(vi.mocked(getHeatmap).mock.lastCall![0]).toBe(shown)
    expect(await screen.findByRole('slider')).toBeInTheDocument()
  })

  it('an error can be dismissed', async () => {
    vi.mocked(planTrip).mockRejectedValueOnce(new ApiError('No truck route connects these places.', 422))
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)
    await user.click(within(await screen.findByRole('alert')).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a field problem from the server shows under the field, not in a banner', async () => {
    vi.mocked(planTrip).mockRejectedValueOnce(new ApiError('Please check the trip details.', 400, {
      departure: ['Departure must be within the next 7 days.'],
    }))
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)
    expect(await screen.findByText('Departure must be within the next 7 days.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a server problem with a field the form has no spot for shows in the banner', async () => {
    vi.mocked(planTrip).mockRejectedValueOnce(new ApiError('Please check the trip details.', 400, {
      interval_miles: ['Choose a checkpoint interval of 10, 25 or 50 miles.'],
    }))
    const user = userEvent.setup()
    render(<App />)
    await planATrip(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a checkpoint interval of 10, 25 or 50 miles.')
  })
})
