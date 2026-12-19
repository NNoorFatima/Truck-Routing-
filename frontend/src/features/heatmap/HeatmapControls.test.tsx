// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HEAT } from '../../test/heatmap'
import { HeatmapControls } from './HeatmapControls'

type Props = ComponentProps<typeof HeatmapControls>

function props(changes: Partial<Props> = {}): Props {
  return {
    state: { status: 'ready', data: HEAT }, onRetry: () => {}, visible: true, onVisibleChange: () => {},
    mode: 'risk', onModeChange: () => {}, hour: 0, onHourChange: () => {}, playing: false,
    onPlayingChange: () => {}, arrivalHour: 2, ...changes,
  }
}

// Holds hour and playing like App does, to test play end to end.
function Player() {
  const [hour, setHour] = useState(0)
  const [playing, setPlaying] = useState(false)
  return <HeatmapControls {...props({ hour, onHourChange: setHour, playing, onPlayingChange: setPlaying })} />
}

afterEach(() => vi.useRealTimers())

describe('HeatmapControls', () => {
  it('shows the time for the slider hour in local time', () => {
    const { rerender } = render(<HeatmapControls {...props()} />)
    expect(screen.getByText('Sun, 8:00 AM CST')).toBeInTheDocument()
    expect(screen.getByText('+0 h')).toBeInTheDocument()

    rerender(<HeatmapControls {...props({ hour: 2 })} />)
    expect(screen.getByText('Sun, 10:00 AM CST')).toBeInTheDocument()
    expect(screen.getByText('+2 h')).toBeInTheDocument()
  })

  it('dragging the slider changes the hour and stops playback', () => {
    const onHourChange = vi.fn()
    const onPlayingChange = vi.fn()
    render(<HeatmapControls {...props({ onHourChange, onPlayingChange, playing: true })} />)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '2' } })
    expect(onHourChange).toHaveBeenCalledWith(2)
    expect(onPlayingChange).toHaveBeenCalledWith(false)
  })

  // Arrow keys on a range input are the browser's own; the test browser does not simulate them.
  it('the slider covers exactly the hours sent and describes itself to screen readers', () => {
    render(<HeatmapControls {...props({ hour: 1 })} />)
    const slider = screen.getByRole('slider')
    expect(slider).toHaveAttribute('min', '0')
    expect(slider).toHaveAttribute('max', '2')
    expect(slider).toHaveAttribute('aria-valuetext', 'Sun, 9:00 AM CST, +1 hours')
  })

  it('play steps through the hours and stops at the end', () => {
    vi.useFakeTimers()
    render(<Player />)
    fireEvent.click(screen.getByRole('button', { name: 'Play the next 48 hours' }))
    act(() => vi.advanceTimersByTime(700))
    expect(screen.getByText('+1 h')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(700))
    expect(screen.getByText('+2 h')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(700))
    expect(screen.getByRole('button', { name: 'Play the next 48 hours' })).toBeInTheDocument() // stopped
  })

  it('reaches the last frame: the server sends hours + 1 frames (0 to 48 inclusive)', () => {
    render(<HeatmapControls {...props({ state: { status: 'ready', data: { ...HEAT, hours: 2 } } })} />)
    expect(screen.getByRole('slider')).toHaveAttribute('max', '2') // 3 frames, not hours - 1
  })

  it('pressing play at the end starts again from departure', () => {
    const onHourChange = vi.fn()
    render(<HeatmapControls {...props({ hour: 2, onHourChange })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Play the next 48 hours' }))
    expect(onHourChange).toHaveBeenCalledWith(0)
  })

  it('choosing a layer type also switches the layer on', async () => {
    const onModeChange = vi.fn()
    const onVisibleChange = vi.fn()
    render(<HeatmapControls {...props({ visible: false, onModeChange, onVisibleChange })} />)
    await userEvent.click(screen.getByRole('radio', { name: 'Wind' }))
    expect(onModeChange).toHaveBeenCalledWith('wind')
    expect(onVisibleChange).toHaveBeenCalledWith(true)
  })

  it('marks when the chosen route arrives', () => {
    render(<HeatmapControls {...props({ arrivalHour: 1 })} />)
    expect(screen.getByText('Arrive')).toHaveStyle({ left: '50%' })
  })

  it('shows the legend for the layer type', () => {
    render(<HeatmapControls {...props({ mode: 'wind' })} />)
    expect(screen.getByLabelText('Wind colours')).toHaveTextContent('mph')
  })

  it('shows loading, then an error with a retry', async () => {
    const onRetry = vi.fn()
    const { rerender } = render(<HeatmapControls {...props({ state: { status: 'loading' } })} />)
    expect(screen.getByText(/Loading 48-hour forecast/)).toBeInTheDocument()
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()

    rerender(<HeatmapControls {...props({ state: { status: 'error', message: 'Weather is busy.' }, onRetry })} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Weather is busy.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalled()
  })
})
