// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../../api/client'
import { searchPlaces } from '../../api/trips'
import type { Place } from '../../types/trip'
import { PlaceInput } from './PlaceInput'

vi.mock('../../api/trips', () => ({ searchPlaces: vi.fn() }))
const search = vi.mocked(searchPlaces)

const RAWLINS_KS: Place = { label: 'Rawlins, Kansas, US', lat: 39.7, lon: -101.1 }
const RAWLINS_WY: Place = { label: 'Rawlins, Wyoming, US', lat: 41.79, lon: -107.24 }

// Holds the picked place like the real form does, and reports every change.
function Harness({ onChange }: { onChange: (place: Place | null) => void }) {
  const [value, setValue] = useState<Place | null>(null)
  return (
    <PlaceInput
      label="From"
      value={value}
      onChange={(place) => {
        setValue(place)
        onChange(place)
      }}
    />
  )
}

function setup() {
  const onChange = vi.fn()
  render(<Harness onChange={onChange} />)
  return { onChange, user: userEvent.setup(), input: screen.getByRole('combobox', { name: 'From' }) }
}

beforeEach(() => {
  search.mockReset()
  search.mockResolvedValue([RAWLINS_KS, RAWLINS_WY])
})

describe('PlaceInput', () => {
  it('shows suggestions and picks one with a click', async () => {
    const { user, input, onChange } = setup()
    await user.type(input, 'Rawlins')

    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual([RAWLINS_KS.label, RAWLINS_WY.label])

    await user.click(options[1])
    expect(onChange).toHaveBeenLastCalledWith(RAWLINS_WY)
    expect(input).toHaveValue(RAWLINS_WY.label)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('waits for typing to pause before searching once', async () => {
    const { user, input } = setup()
    await user.type(input, 'Rawlins')
    await screen.findAllByRole('option')
    expect(search).toHaveBeenCalledTimes(1)
    expect(search).toHaveBeenCalledWith('Rawlins', expect.any(AbortSignal))
  })

  it('works from the keyboard', async () => {
    const { user, input, onChange } = setup()
    await user.type(input, 'Rawlins')
    await screen.findAllByRole('option')

    // The first suggestion starts highlighted; one press down moves to the second.
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenLastCalledWith(RAWLINS_WY)
  })

  it('never picks a place on its own', async () => {
    const { user, input, onChange } = setup()
    await user.type(input, 'Rawlins')
    await screen.findAllByRole('option')
    await user.tab() // leave the field without choosing
    expect(onChange).not.toHaveBeenCalled()
  })

  it('does not search for one letter', async () => {
    const { user, input } = setup()
    await user.type(input, 'R')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(search).not.toHaveBeenCalled()
  })

  it('editing a picked place un-picks it and keeps the typed text', async () => {
    const { user, input, onChange } = setup()
    await user.type(input, 'Rawlins')
    await user.click((await screen.findAllByRole('option'))[1])

    await user.type(input, 'x')
    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(input).toHaveValue(`${RAWLINS_WY.label}x`)
  })

  it('shows only the newest search when an older one answers late', async () => {
    let answerSlow: (places: Place[]) => void = () => {}
    search
      .mockImplementationOnce(() => new Promise((resolve) => { answerSlow = resolve }))
      .mockResolvedValueOnce([RAWLINS_WY])

    const { user, input } = setup()
    await user.type(input, 'Raw')
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1))
    await user.type(input, 'lins WY')
    // Typing plus the search pause can take over a second in the test browser.
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1), { timeout: 3000 })

    answerSlow([RAWLINS_KS]) // the stale reply arrives after the fresh one
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([RAWLINS_WY.label])
  })

  it('says when nothing matches', async () => {
    search.mockResolvedValue([])
    const { user, input } = setup()
    await user.type(input, 'Nowhereville')
    expect(await screen.findByText(/No places found/)).toBeInTheDocument()
  })

  it('shows a search error from the server', async () => {
    search.mockRejectedValue(new ApiError('Place search is unavailable right now.', 502))
    const { user, input } = setup()
    await user.type(input, 'Rawlins')
    expect(await screen.findByText('Place search is unavailable right now.')).toBeInTheDocument()
  })

  it('links the error message to the input for screen readers', () => {
    render(<PlaceInput label="To" value={null} onChange={() => {}} error="Pick a destination from the list." />)
    const input = screen.getByRole('combobox', { name: 'To' })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('Pick a destination from the list.')
  })
})

describe('PlaceInput errors', () => {
  it('a failed search can be tried again from the list', async () => {
    search.mockRejectedValueOnce(new ApiError("The app's server isn't responding.", 502))
    search.mockResolvedValueOnce([RAWLINS_WY])
    const { user, input } = setup()
    await user.type(input, 'Rawlins')
    expect(await screen.findByText("The app's server isn't responding.")).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('option')).toHaveTextContent(RAWLINS_WY.label)
    expect(search).toHaveBeenCalledTimes(2)
    expect(input).toHaveFocus() // the list stayed open while retrying
  })

  it('suggests how to narrow the search when a place is not found', async () => {
    search.mockResolvedValue([])
    const { user, input } = setup()
    await user.type(input, 'Nowhereville')
    expect(await screen.findByText(/No places found for "Nowhereville"/)).toHaveTextContent('add the region or country')
  })
})
