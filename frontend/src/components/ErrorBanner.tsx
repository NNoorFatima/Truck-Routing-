import { ApiError } from '../api/client'
import { Icon } from './Icon'
import './feedback.css'

/** A short heading that says what kind of problem it is, so the message underneath can stay specific. */
function errorTitle(error: ApiError): string {
  if (error.status === 0) return 'Connection problem'
  if (error.status === 422) return 'No route found'
  if (error.status === 429) return 'Too many requests'
  if (error.status === 400) return 'Check the trip details'
  if (error.status >= 500) return 'Service unavailable'
  return "Couldn't plan this trip"
}

interface Props {
  error: ApiError
  onRetry?: () => void // shown only when trying again could help
  onDismiss?: () => void
}

export function ErrorBanner({ error, onRetry, onDismiss }: Props) {
  return (
    <div className="error-banner" role="alert">
      <span className="error-icon" aria-hidden="true">!</span>
      <div className="error-body">
        <strong>{errorTitle(error)}</strong>
        <p>{error.message}</p>
        {onRetry && error.retryable && (
          <button type="button" className="error-retry" onClick={onRetry}>Try again</button>
        )}
      </div>
      {onDismiss && (
        <button type="button" className="error-close" aria-label="Dismiss" onClick={onDismiss}><Icon name="close" size={16} /></button>
      )}
    </div>
  )
}
