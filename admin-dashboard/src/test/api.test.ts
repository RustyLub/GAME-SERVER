import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/firebase', () => ({
  auth: {
    authStateReady: vi.fn(async () => undefined),
    currentUser: { getIdToken: vi.fn(async () => 'firebase-test-token') },
  },
}))

import { apiFetch } from '@/lib/api'

afterEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.clear()
  window.history.replaceState({}, '', '/admin-v2/')
})

describe('apiFetch tenant and request contract', () => {
  it('sends the active X-Site-Id, auth token and JSON body', async () => {
    window.history.replaceState({}, '', '/admin-v2/?siteId=site-alpha')
    sessionStorage.setItem('rl-visitor-session', 'visitor-session-1')
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(apiFetch('/cms/promos', {
      method: 'POST',
      body: { code: 'WELCOME', value: 10 },
    })).resolves.toEqual({ ok: true })

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/cms\/promos$/),
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        headers: expect.objectContaining({
          Authorization: 'Bearer firebase-test-token',
          'X-Site-Id': 'site-alpha',
          'X-Visitor-Session': 'visitor-session-1',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ code: 'WELCOME', value: 10 }),
      }),
    )
  })

  it('uses the default tenant when the siteId query parameter is absent', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await apiFetch('/cms/me')
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual(expect.objectContaining({
      'X-Site-Id': 'rusty-lub-online',
    }))
  })

  it('surfaces API errors without treating failed responses as success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 })))
    await expect(apiFetch('/cms/private-logs')).rejects.toMatchObject({
      name: 'ApiError',
      message: 'forbidden',
      status: 403,
    })
  })
})
