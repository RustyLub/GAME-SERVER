import { auth } from './firebase'

export const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || 'https://rustylub-auth.onrender.com').replace(/\/$/, '')

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message === 'invalid_input_characters' ? 'Допустимы только русские и английские буквы, цифры и стандартные знаки препинания' : message)
    this.name = 'ApiError'
  }
}

export async function apiFetch<T>(path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  await auth.authStateReady()
  const user = auth.currentUser
  if (!user) throw new ApiError('unauthorized', 401)

  const token = await user.getIdToken()
  const response = await fetch(apiBase + path, {
    method: init.method || 'GET',
    cache: 'no-store',
    headers: {
      Authorization: 'Bearer ' + token,
      'X-Site-Id': new URLSearchParams(window.location.search).get('siteId') || 'rusty-lub-online',
      ...(typeof window !== 'undefined' && sessionStorage.getItem('rl-visitor-session') ? { 'X-Visitor-Session': sessionStorage.getItem('rl-visitor-session')! } : {}),
      ...(typeof window !== 'undefined' ? { 'X-Visitor-Screen': window.screen.width + 'x' + window.screen.height } : {}),
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    ...(init.timeoutMs ? { signal: AbortSignal.timeout(init.timeoutMs) } : {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new ApiError(typeof data.error === 'string' ? data.error : 'request_failed', response.status)
  return data as T
}
