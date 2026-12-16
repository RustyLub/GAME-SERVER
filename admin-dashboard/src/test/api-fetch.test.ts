import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getIdToken, authStateReady } = vi.hoisted(() => ({
  getIdToken: vi.fn(async () => 'firebase-test-token'),
  authStateReady: vi.fn(async () => undefined),
}))
vi.mock('@/lib/firebase', () => ({
  auth: { authStateReady, currentUser: { getIdToken } },
}))

import { apiFetch } from '@/lib/api'

describe('apiFetch tenant and request contract', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/admin-v2/?siteId=site-42')
    sessionStorage.clear()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })))
  })

  it('sends the selected X-Site-Id, auth token and exact JSON body', async () => {
    const body = { title: 'Updated page', status: 'published' }
    await expect(apiFetch('/cms/pages/page-1', { method: 'PATCH', body })).resolves.toEqual({ ok: true })
    expect(fetch).toHaveBeenCalledWith(
      'https://rustylub-auth.onrender.com/cms/pages/page-1',
      expect.objectContaining({
        method: 'PATCH',
        headers: expect.objectContaining({
          Authorization: 'Bearer firebase-test-token',
          'X-Site-Id': 'site-42',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify(body),
        cache: 'no-store',
      }),
    )
  })
})
