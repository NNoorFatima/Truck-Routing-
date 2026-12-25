import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

import { ApiError } from '../../api/client'
import { searchPlaces } from '../../api/trips'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import type { Place } from '../../types/trip'
import { FieldError } from './FieldError'

const MIN_CHARS = 2
const DEBOUNCE_MS = 300

interface Props {
  label: string
  value: Place | null
  onChange: (place: Place | null) => void
  error?: string
  placeholder?: string
}

// The last answer, and which text it was for. Anything else is worked out from it.
type Answer =
  | { query: string; results: Place[] }
  | { query: string; error: string }

/**
 * Text box with place suggestions. A place only counts once picked from the list,
 * so an ambiguous name ("Rawlins") never silently becomes the wrong town.
 */
export function PlaceInput({ label, value, onChange, error, placeholder }: Props) {
  const id = useId()
  const listId = `${id}-list`
  const [text, setText] = useState(value?.label ?? '')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [attempt, setAttempt] = useState(0) // bumped by "Try again" to search the same text once more
  const query = useDebouncedValue(text.trim(), DEBOUNCE_MS)
  const wantsSearch = query.length >= MIN_CHARS && query !== value?.label
  // True while the value change came from typing here, so the effect below leaves the text alone.
  const changedHere = useRef(false)

  // Keep the text in step when the parent changes the value (e.g. the swap button).
  useEffect(() => {
    if (changedHere.current) {
      changedHere.current = false
      return
    }
    setText(value?.label ?? '')
  }, [value])

  useEffect(() => {
    if (!wantsSearch) return
    // A newer search cancels this one, so late replies can't overwrite fresh ones.
    const controller = new AbortController()
    searchPlaces(query, controller.signal)
      .then((results) => {
        // A reply already on its way can still land after a newer search started.
        if (controller.signal.aborted) return
        setAnswer({ query, results })
        setActive(results.length ? 0 : -1)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        const error = err instanceof ApiError ? err.message : 'Place search failed.'
        setAnswer({ query, error })
      })
    return () => controller.abort()
  }, [query, wantsSearch, attempt])

  // Still waiting while the last answer is for older text (or the user is mid-typing).
  const current = wantsSearch && answer?.query === query && text.trim() === query ? answer : null
  const loading = wantsSearch && !current
  const results = current && 'results' in current ? current.results : []
  const searchError = current && 'error' in current ? current.error : null
  const showList = open && wantsSearch

  function pick(place: Place) {
    onChange(place)
    setText(place.label)
    setOpen(false)
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' && results.length) {
      event.preventDefault()
      setOpen(true)
      setActive((i) => (i + 1) % results.length)
    } else if (event.key === 'ArrowUp' && results.length) {
      event.preventDefault()
      setActive((i) => (i <= 0 ? results.length - 1 : i - 1))
    } else if (event.key === 'Enter' && showList && results[active]) {
      event.preventDefault() // pick the place instead of submitting the form
      pick(results[active])
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className="field place-input">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        placeholder={placeholder}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setOpen(true)
          if (value) {
            changedHere.current = true
            onChange(null) // editing the text un-picks the place
          }
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />

      {showList && (
        <ul id={listId} role="listbox" className="suggestions" aria-label={`${label} suggestions`}>
          {loading && <li className="suggestion-note">Searching…</li>}
          {searchError && (
            <li className="suggestion-note error-text">
              {searchError}{' '}
              <button
                type="button"
                className="link-button"
                // mousedown, so the click lands before the input's blur closes the list
                onMouseDown={(event) => {
                  event.preventDefault()
                  setAnswer(null)
                  setAttempt((n) => n + 1)
                }}
              >
                Try again
              </button>
            </li>
          )}
          {current && !searchError && results.length === 0 && (
            <li className="suggestion-note">
              No places found for "{query}". Check the spelling, or add the region or country,
              e.g. "Rawlins WY" or "Lahore Pakistan".
            </li>
          )}
          {results.map((place, i) => (
            <li
              key={`${place.lat},${place.lon}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'suggestion active' : 'suggestion'}
              // mousedown, not click: it fires before the input's blur closes the list
              onMouseDown={(event) => {
                event.preventDefault()
                pick(place)
              }}
              onMouseEnter={() => setActive(i)}
            >
              {place.label}
            </li>
          ))}
        </ul>
      )}

      <FieldError id={`${id}-error`} message={error} />
    </div>
  )
}
