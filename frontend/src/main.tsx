import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { wakeBackend } from './api/trips'
import { ErrorBoundary } from './components/ErrorBoundary'

wakeBackend()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary area="The app">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
