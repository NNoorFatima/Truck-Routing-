import { Component, type ReactNode } from 'react'
import './feedback.css'

interface Props {
  children: ReactNode
  /** Where it failed, e.g. "The map", used in the message. */
  area: string
}

/**
 * Catches a crash inside one part of the page (or a part that failed to download)
 * and shows a message with a reload button, instead of a blank screen.
 */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error(error) // keep the details for whoever opens the browser console
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="crash-panel" role="alert">
        <strong>{this.props.area} stopped working.</strong>
        <p>This can happen after a lost connection or an app update.</p>
        <button type="button" className="error-retry" onClick={() => window.location.reload()}>
          Reload the page
        </button>
      </div>
    )
  }
}
