// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../../api/client'
import { searchPlaces } from '../../api/trips'
import type { Place } from '../../types/trip'
import { TripForm } from './TripForm'

vi.mock('../../api/trips', () => ({ searchPlaces: vi.fn() }))
const search = vi.mocked(searchPlaces)

const DALLAS: Place = { label: 'Dallas, Texas, US', lat: 32.78, lon: -96.8 }
const CHICAGO: Place = { label: 'Chicago, Illinois, US', lat: 41.88, lon: -87.62 }

beforeEach(() => {
  // Only the clock is faked (8:00 Chicago time), so typing and debounce still run normally.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-20T14:00:00Z'))
  search.mockImplementation(async (query) => (query.startsWith('Dal') ? [DALLAS] : [CHICAGO]))
})

afterEach(() => {
  vi.useRealTimers()
})

async function pickPlace(user: ReturnType<typeof userEvent.setup>, label: string, query: string) {
  await user.type(screen.getByRole('combobox', { name: label }), query)
  await user.click(await screen.findByRole('option'))
}

function setLoad(value: string) {
  fireEvent.change(screen.getByLabelText('Load (lb)'), { target: { value } })
}

describe('TripForm', () => {
  it('starts with sensible defaults', () => {
    render(<TripForm onSubmit={() => {}} />)
    expect(screen.getByLabelText('Departure')).toHaveTextContent('Sun, Dec 20, 8:15 AM') // next quarter hour
    expect(screen.getByRole('radio', { name: '25 mi' })).toBeChecked()
  })

  it('sends a complete trip in the shape the API expects', async () => {
    const onSubmit = vi.fn()
    const user = userEvent.setup()
    render(<TripForm onSubmit={onSubmit} />)

    await pickPlace(user, 'From', 'Dallas')
    await pickPlace(user, 'To', 'Chicago')
    setLoad('42000')
    await user.click(screen.getByRole('radio', { name: '10 mi' }))
    await user.click(screen.getByRole('button', { name: 'Find safest route' }))

    expect(onSubmit).toHaveBeenCalledWith({
      origin: DALLAS,
      destination: CHICAGO,
      departure: '2026-12-20T08:15:00-06:00',
      load_lb: 42000,
      interval_miles: 10,
    })
  })

  it('shows what is missing and does not send', async () => {
    const onSubmit = vi.fn()
    const user = userEvent.setup()
    render(<TripForm onSubmit={onSubmit} />)

    await user.click(screen.getByRole('button', { name: 'Find safest route' }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText('Pick a starting place from the list.')).toBeInTheDocument()
    expect(screen.getByText('Pick a destination from the list.')).toBeInTheDocument()
    expect(screen.getByText('Enter the load in pounds.')).toBeInTheDocument()
  })

  it('clears a message as soon as the field is fixed', async () => {
    const user = userEvent.setup()
    render(<TripForm onSubmit={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Find safest route' }))

    setLoad('30000')
    expect(screen.queryByText('Enter the load in pounds.')).not.toBeInTheDocument()
  })

  it('Enter in a place box picks the suggestion instead of submitting', async () => {
    const onSubmit = vi.fn()
    const user = userEvent.setup()
    render(<TripForm onSubmit={onSubmit} />)

    await user.type(screen.getByRole('combobox', { name: 'From' }), 'Dallas')
    await screen.findByRole('option')
    await user.keyboard('{Enter}')

    expect(screen.getByRole('combobox', { name: 'From' })).toHaveValue(DALLAS.label)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('swaps origin and destination', async () => {
    const user = userEvent.setup()
    render(<TripForm onSubmit={() => {}} />)
    await pickPlace(user, 'From', 'Dallas')
    await pickPlace(user, 'To', 'Chicago')

    await user.click(screen.getByRole('button', { name: 'Swap origin and destination' }))

    expect(screen.getByRole('combobox', { name: 'From' })).toHaveValue(CHICAGO.label)
    expect(screen.getByRole('combobox', { name: 'To' })).toHaveValue(DALLAS.label)
  })

  it("shows the server's message under the right field", () => {
    const serverError = new ApiError('Please check the trip details.', 400, {
      load_lb: ['Load cannot be more than 80,000 lb (the US truck weight limit).'],
    })
    render(<TripForm onSubmit={() => {}} serverError={serverError} />)
    expect(screen.getByLabelText('Load (lb)'))
      .toHaveAccessibleDescription('Load cannot be more than 80,000 lb (the US truck weight limit).')
  })

  it('disables the button while planning', () => {
    render(<TripForm onSubmit={() => {}} busy />)
    expect(screen.getByRole('button', { name: 'Planning routes…' })).toBeDisabled()
  })
})
