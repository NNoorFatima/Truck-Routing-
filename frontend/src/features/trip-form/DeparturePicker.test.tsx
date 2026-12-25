// @vitest-environment jsdom
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DeparturePicker } from './DeparturePicker'

// 8:00 Chicago time on Sun 20 Dec; departures allowed from 7:00 that day to 8:00 a week later.
const MIN = '2026-12-20T07:00'
const MAX = '2026-12-27T08:00'

function Harness({ start = '2026-12-20T08:15', onChange = vi.fn() }) {
  const [value, setValue] = useState(start)
  return (
    <>
      <label id="dep-label">Departure</label>
      <DeparturePicker id="dep" labelId="dep-label" value={value} min={MIN} max={MAX}
        onChange={(v) => { setValue(v); onChange(v) }} />
      <output data-testid="value">{value}</output>
    </>
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-20T14:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('DeparturePicker', () => {
  it('shows the chosen time and opens a calendar with times', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const trigger = screen.getByLabelText('Departure')
    expect(trigger).toHaveTextContent('8:15')
    // Screen readers hear the value too, not just "Departure".
    expect(trigger).toHaveAccessibleName('Departure Sun, Dec 20, 8:15 AM')

    await user.click(trigger)
    expect(screen.getByRole('dialog', { name: 'Choose departure date and time' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Sunday, December 20/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('only the allowed days can be picked', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByLabelText('Departure'))
    expect(screen.getByRole('button', { name: /Saturday, December 19/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Sunday, December 27/ })).toBeEnabled()
    // The whole month is shown; days past the forecast window are there but can't be picked.
    expect(screen.getByRole('button', { name: /Monday, December 28/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Monday, December 28/ })).toHaveAttribute('title', 'No weather forecast yet')
    expect(screen.getByRole('button', { name: 'Tuesday, December 1 (in the past)' })).toBeDisabled()
  })

  it('can only browse the months the forecast window reaches', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByLabelText('Departure'))
    expect(screen.getByText('December 2026')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled() // the window ends on 27 Dec
  })

  it('picking a day keeps the time, and picking a time closes the picker', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByLabelText('Departure'))
    await user.click(screen.getByRole('button', { name: /Wednesday, December 23/ }))
    expect(screen.getByTestId('value')).toHaveTextContent('2026-12-23T08:15')

    const times = within(screen.getByRole('group', { name: 'Time' }))
    await user.click(times.getByRole('button', { name: '3:00 PM' }))
    expect(screen.getByTestId('value')).toHaveTextContent('2026-12-23T15:00')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('offers no times outside the window', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByLabelText('Departure'))
    const times = within(screen.getByRole('group', { name: 'Time' }))
    expect(times.queryByRole('button', { name: '6:45 AM' })).not.toBeInTheDocument() // before 7:00 today
    expect(times.getByRole('button', { name: '7:00 AM' })).toBeInTheDocument()
  })

  it('moves the time into the window when a day would put it outside', async () => {
    const user = userEvent.setup()
    render(<Harness start="2026-12-23T22:00" />)
    await user.click(screen.getByLabelText('Departure'))
    await user.click(screen.getByRole('button', { name: /Sunday, December 27/ })) // last day ends at 8:00
    expect(screen.getByTestId('value')).toHaveTextContent('2026-12-27T08:00')
  })

  it('closes when focus moves out of it', async () => {
    const user = userEvent.setup()
    render(<><Harness /><button type="button">Next field</button></>)
    await user.click(screen.getByLabelText('Departure'))
    act(() => screen.getByRole('button', { name: 'Next field' }).focus())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks the form for fresh limits each time it opens', async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(<><label id="l">Departure</label>
      <DeparturePicker id="d" labelId="l" value="2026-12-20T08:15" min={MIN} max={MAX} onChange={() => {}} onOpen={onOpen} /></>)
    await user.click(screen.getByLabelText('Departure'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('closes with Escape and returns focus to the field', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const trigger = screen.getByLabelText('Departure')
    await user.click(trigger)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })
})
