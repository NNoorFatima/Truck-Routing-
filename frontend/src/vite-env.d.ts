/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Backend address in production, e.g. https://truck-routing-api.onrender.com. Empty in development. */
  readonly VITE_API_URL?: string
}
