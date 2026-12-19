// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ApiError } from '../api/client'
import { ErrorBanner } from './ErrorBanner'
import { ErrorBoundary } from './ErrorBoundary'

describe('ErrorBanner', () => {
  it.each([
    [0, 'Connection problem'],
    [422, 'No route found'],
    [429, 'Too many requests'],
    [502, 'Service unavailable'],
    [400, 'Check the trip details'],
  ])('status %i is titled %j', (status, title) => {
    render(<ErrorBanner error={new ApiError('Details here.', status)} />)
    expect(screen.getByRole('alert')).toHaveTextContent(title)
    expect(screen.getByRole('alert')).toHaveTextContent('Details here.')
  })

  it('offers Try again only when trying again could help', async () => {
    const onRetry = vi.fn()
    const { rerender } = render(<ErrorBanner error={new ApiError('Busy.', 502)} onRetry={onRetry} />)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalled()

    rerender(<ErrorBanner error={new ApiError('No truck route connects these places.', 422)} onRetry={onRetry} />)
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('can be dismissed', async () => {
    const onDismiss = vi.fn()
    render(<ErrorBanner error={new ApiError('Busy.', 502)} onDismiss={onDismiss} />)
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onDismiss).toHaveBeenCalled()
  })
})

describe('ErrorBoundary', () => {
  function Broken(): never {
    throw new Error('boom')
  }

  it('shows a message and a reload button instead of a blank page', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}) // React logs the caught error
    render(<ErrorBoundary area="The map"><Broken /></ErrorBoundary>)
    expect(screen.getByRole('alert')).toHaveTextContent('The map stopped working.')
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeInTheDocument()
  })

  it('shows its content when nothing goes wrong', () => {
    render(<ErrorBoundary area="The map"><p>Map here</p></ErrorBoundary>)
    expect(screen.getByText('Map here')).toBeInTheDocument()
  })
})
