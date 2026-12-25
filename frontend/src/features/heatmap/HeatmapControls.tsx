import { useEffect, useId, type CSSProperties } from 'react'

import { Icon } from '../../components/Icon'
import { formatTime } from '../../utils/format'
import { HOUR_MS } from '../../utils/time'
import { HEATMAP_MODES, startTime, type HeatmapMode } from './heatmapData'
import type { HeatmapState } from './useHeatmap'
import './heatmap.css'

const PLAY_STEP_MS = 700
const MODES = Object.keys(HEATMAP_MODES) as HeatmapMode[]

interface Props {
  state: HeatmapState
  onRetry: () => void
  visible: boolean
  onVisibleChange: (visible: boolean) => void
  mode: HeatmapMode
  onModeChange: (mode: HeatmapMode) => void
  hour: number
  onHourChange: (hour: number) => void
  playing: boolean
  onPlayingChange: (playing: boolean) => void
  arrivalHour: number | null // where the chosen route arrives, marked on the slider
}

export function HeatmapControls(props: Props) {
  const { state, onRetry, visible, onVisibleChange, mode, onModeChange, hour, onHourChange, playing,
    onPlayingChange, arrivalHour } = props
  const sliderId = useId()
  const data = state.status === 'ready' ? state.data : null
  // The server sends hours + 1 frames (0 to 48 inclusive), so go by the frames themselves.
  const lastHour = data ? Math.max(data.risk.length - 1, 0) : 0

  // Play steps one hour at a time and stops at the end.
  useEffect(() => {
    if (!playing || !data) return
    if (hour >= lastHour) {
      onPlayingChange(false)
      return
    }
    const timer = setTimeout(() => onHourChange(hour + 1), PLAY_STEP_MS)
    return () => clearTimeout(timer)
  }, [playing, data, hour, lastHour, onHourChange, onPlayingChange])

  const info = HEATMAP_MODES[mode]
  const time = data ? formatTime(new Date(startTime(data) + hour * HOUR_MS).toISOString()) : ''

  return (
    <section className="heatmap-bar" aria-label="Weather over time">
      <div className="heatmap-row">
        <label className="switch">
          <input type="checkbox" checked={visible} onChange={(e) => onVisibleChange(e.target.checked)} />
          <span className="switch-track" aria-hidden="true" />
          Weather layer
        </label>

        <div className="mode-tabs" role="radiogroup" aria-label="Weather layer type">
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              className={mode === m ? 'mode-tab selected' : 'mode-tab'}
              onClick={() => {
                onModeChange(m)
                onVisibleChange(true)
              }}
            >
              {HEATMAP_MODES[m].label}
            </button>
          ))}
        </div>
      </div>

      {state.status === 'loading' && (
        <p className="heatmap-status"><span className="spinner small" aria-hidden="true" /> Loading 48-hour forecast…</p>
      )}

      {state.status === 'error' && (
        <p className="heatmap-status error-text" role="alert">
          {state.message}{' '}
          <button type="button" className="link-button" onClick={onRetry}>Try again</button>
        </p>
      )}

      {data && (
        <>
          <div className="heatmap-row timeline">
            <button
              type="button"
              className="play-button"
              aria-label={playing ? 'Pause' : 'Play the next 48 hours'}
              onClick={() => {
                if (!playing && hour >= lastHour) onHourChange(0) // play again from the start
                onPlayingChange(!playing)
              }}
            >
              <Icon name={playing ? 'pause' : 'play'} size={20} />
            </button>

            <div className="slider-wrap">
              <input
                id={sliderId}
                type="range"
                min={0}
                max={lastHour}
                step={1}
                value={hour}
                aria-valuetext={`${time}, +${hour} hours`}
                onChange={(e) => {
                  onPlayingChange(false)
                  onHourChange(Number(e.target.value))
                }}
                style={{ '--progress': `${lastHour ? (hour / lastHour) * 100 : 0}%` } as CSSProperties}
              />
              {arrivalHour !== null && arrivalHour <= lastHour && (
                <span
                  className="arrival-mark"
                  style={{ left: `${(arrivalHour / lastHour) * 100}%` }}
                  title="The chosen route arrives here"
                >
                  Arrive
                </span>
              )}
            </div>

            <label htmlFor={sliderId} className="slider-label">
              <strong>{time}</strong>
              <span>+{hour} h</span>
            </label>
          </div>

          {visible && (
            <div className="heatmap-legend" aria-label={`${info.label} colours`}>
              {info.legend.map((stop) => (
                <span key={stop.label} className="legend-stop">
                  <span className="swatch" style={{ background: stop.color }} />
                  {stop.label}
                </span>
              ))}
              {info.unit && <span className="legend-unit">{info.unit}</span>}
            </div>
          )}
        </>
      )}
    </section>
  )
}
