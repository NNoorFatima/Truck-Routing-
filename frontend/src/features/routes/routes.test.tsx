// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { route } from '../../test/fixtures'
import type { PlanResponse } from '../../types/trip'
import { CheckpointList } from './CheckpointList'
import { RecommendationPanel } from './RecommendationPanel'
import { RiskBar } from './RiskBar'
import { RouteCards } from './RouteCards'
import { TripSummary } from './TripSummary'

function plan(): PlanResponse {
  const routes = [route(0), route(1), route(2)]
  routes[0].recommended = false
  routes[2].recommended = true
  routes[1].miles_by_level = { Low: 100, Moderate: 0, High: 0, Severe: 0, 'No Travel': 0 }
  return {
    trip: {
      origin: { label: 'Dallas, Texas, US', lat: 32.8, lon: -96.8 },
      destination: { label: 'Chicago, Illinois, US', lat: 41.9, lon: -87.6 },
      departure: '2026-12-20T08:00:00-06:00', load_lb: 42000, interval_miles: 25,
    },
    recommendation: {
      best_route_index: 2, ranking: [2, 0, 1],
      reasons: ['Beats route 1: fewer severe miles (0 mi vs 20 mi).'],
      warnings: ['Only 2 routes were found.'],
    },
    routes,
  }
}

describe('RecommendationPanel', () => {
  it('leads with the pick, then why, then warnings', () => {
    render(<RecommendationPanel plan={plan()} />)
    expect(screen.getByRole('heading', { name: 'Take route 3' })).toBeInTheDocument()
    expect(screen.getByText('Beats route 1: fewer severe miles (0 mi vs 20 mi).')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Only 2 routes were found.')
  })
})

describe('RouteCards', () => {
  const setup = (selected = 2, hovered: number | null = null) => {
    const onSelect = vi.fn()
    const onHover = vi.fn()
    render(<RouteCards plan={plan()} selected={selected} hovered={hovered} onSelect={onSelect} onHover={onHover} />)
    return { onSelect, onHover, cards: screen.getAllByRole('button') }
  }

  it('lists routes best first, with the recommended one marked', () => {
    const { cards } = setup()
    expect(cards.map((c) => within(c).getByText(/^Route \d$/).textContent)).toEqual(['Route 3', 'Route 1', 'Route 2'])
    expect(cards[0]).toHaveTextContent('★ Recommended')
    expect(cards[1]).toHaveTextContent('#2')
  })

  it('shows time, distance, arrival and risky miles', () => {
    const { cards } = setup()
    expect(cards[0]).toHaveTextContent('1 h 36 min')
    expect(cards[0]).toHaveTextContent('100 mi')
    expect(cards[0]).toHaveTextContent('Arrive Sun, 9:36 AM CST')
    expect(cards[0]).toHaveTextContent('25 mi at High or worse')
    expect(cards[2]).toHaveTextContent('No High-risk miles')
  })

  it('marks the chosen card and the hovered card', () => {
    const { cards } = setup(0, 1)
    expect(cards[1]).toHaveAttribute('aria-pressed', 'true')
    expect(cards[1]).toHaveClass('selected')
    expect(cards[2]).toHaveClass('hovered')
  })

  it('click selects; hover and keyboard focus light the route up', async () => {
    const user = userEvent.setup()
    const { cards, onSelect, onHover } = setup()
    await user.tab() // keyboard focus on the first card (Route 3)
    expect(onHover).toHaveBeenLastCalledWith(2)
    await user.hover(cards[1])
    expect(onHover).toHaveBeenLastCalledWith(0)
    await user.unhover(cards[1])
    expect(onHover).toHaveBeenLastCalledWith(null)
    await user.click(cards[2])
    expect(onSelect).toHaveBeenCalledWith(1)
  })
})

describe('RiskBar', () => {
  it('splits by miles at each level and describes itself', () => {
    render(<RiskBar route={route()} />)
    const bar = screen.getByRole('img')
    expect(bar).toHaveAccessibleName('Miles by risk: 75 mi Low, 25 mi High')
    expect([...bar.children].map((c) => (c as HTMLElement).style.width)).toEqual(['75%', '25%'])
  })
})

describe('CheckpointList', () => {
  it('lists every checkpoint with start and destination named', () => {
    render(<CheckpointList route={route()} intervalMiles={25} onFocus={() => {}} />)
    const rows = screen.getAllByRole('button')
    expect(rows).toHaveLength(5)
    expect(rows[0]).toHaveTextContent('Start')
    expect(rows[2]).toHaveTextContent('Mile 50')
    expect(rows[2]).toHaveTextContent('High')
    expect(rows[4]).toHaveTextContent('Destination')
  })

  it('clicking a row asks the map to show it', async () => {
    const onFocus = vi.fn()
    render(<CheckpointList route={route()} intervalMiles={25} onFocus={onFocus} />)
    await userEvent.click(screen.getByRole('button', { name: /Mile 50/ }))
    expect(onFocus).toHaveBeenCalledWith(2)
  })

  it('can hide the Low-risk checkpoints', async () => {
    render(<CheckpointList route={route()} intervalMiles={25} onFocus={() => {}} />)
    await userEvent.click(screen.getByLabelText('Hide Low risk'))
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('keeps checkpoints without a forecast visible: they are not known to be safe', async () => {
    render(<CheckpointList route={route(0, ['Low', null, null, 'Low', 'Low'])} intervalMiles={25} onFocus={() => {}} />)
    await userEvent.click(screen.getByLabelText('Hide Low risk'))
    const rows = screen.getAllByRole('button')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('No data')
  })

  it('says so when nothing is risky', async () => {
    render(<CheckpointList route={route(0, ['Low', 'Low', 'Low', 'Low', 'Low'])} intervalMiles={25} onFocus={() => {}} />)
    await userEvent.click(screen.getByLabelText('Hide Low risk'))
    expect(screen.getByText(/Every checkpoint on this route is Low risk/)).toBeInTheDocument()
  })
})

describe('TripSummary', () => {
  it('folds the trip into one line with an edit button', async () => {
    const onEdit = vi.fn()
    render(<TripSummary trip={plan().trip} onEdit={onEdit} />)
    expect(screen.getByText('Dallas, Texas, US')).toBeInTheDocument()
    expect(screen.getByText(/Leaves Sun, 8:00 AM CST · 42,000 lb · checks every 25 mi/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Edit trip' }))
    expect(onEdit).toHaveBeenCalled()
  })
})
