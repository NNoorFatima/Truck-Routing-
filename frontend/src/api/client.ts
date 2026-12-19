// Small fetch wrapper: one place for the base URL, timeouts and turning errors into ApiError.

// Empty in development: Vite forwards /api to Django (see vite.config.ts).
const BASE_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')

// A first, uncached trip can take several seconds (routes + weather for every checkpoint).
const DEFAULT_TIMEOUT_MS = 60_000

// Django sends field problems nested like the request: { origin: { lat: ['...'] }, load_lb: ['...'] }
export type FieldErrors = { [field: string]: string[] | FieldErrors }

export class ApiError extends Error {
  readonly status: number // 0 when the server could not be reached
  readonly fields: FieldErrors

  constructor(message: string, status: number, fields: FieldErrors = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.fields = fields
  }

  /** Worth trying again as is: no connection, a timeout, or a busy or failing server. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500
  }

  /** The first message for a form field, e.g. fieldMessage('load_lb'), or undefined. */
  fieldMessage(field: string): string | undefined {
    return firstMessage(this.fields[field])
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST'
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal, timeoutMs = DEFAULT_TIMEOUT_MS } = options
  const timeout = AbortSignal.timeout(timeoutMs)

  let response: Response
  try {
    response = await fetch(BASE_URL + path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
  } catch (error) {
    // The caller cancelled (e.g. the user typed again): pass that through untouched.
    if (signal?.aborted) throw error
    if (timeout.aborted) {
      throw new ApiError('The server took too long to answer. Please try again.', 0)
    }
    throw new ApiError("Can't reach the server. Check your connection and try again.", 0)
  }

  const data = await readJson(response)
  if (!response.ok) {
    // The backend always explains itself; anything else (a proxy, a crashed server) gets a plain message.
    const message = typeof data?.error === 'string' ? data.error : fallbackMessage(response.status)
    throw new ApiError(message, response.status, isFieldErrors(data?.fields) ? data.fields : {})
  }
  return data as T
}

export function fallbackMessage(status: number): string {
  if (status === 502 || status === 503 || status === 504) {
    return "The app's server isn't responding. It may be restarting. Please try again in a moment."
  }
  if (status === 429) return 'Too many requests right now. Please wait a minute and try again.'
  if (status >= 500) return 'Something went wrong on our side. Please try again.'
  if (status === 404) return 'This part of the app could not be found. Please reload the page.'
  if (status === 400) return 'Please check the trip details and try again.'
  return `Something went wrong (error ${status}). Please try again.`
}

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  try {
    return (await response.json()) as Record<string, unknown>
  } catch {
    return null // e.g. an HTML error page from a proxy
  }
}

function isFieldErrors(value: unknown): value is FieldErrors {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function firstMessage(value: string[] | FieldErrors | undefined): string | undefined {
  if (value === undefined) return undefined
  if (Array.isArray(value)) return value[0]
  for (const nested of Object.values(value)) {
    const message = firstMessage(nested)
    if (message) return message
  }
  return undefined
}
