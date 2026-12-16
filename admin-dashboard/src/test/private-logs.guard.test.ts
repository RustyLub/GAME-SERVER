import { describe, expect, it, vi } from 'vitest'

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }))
vi.mock('@/lib/api', () => ({ apiFetch }))
vi.mock('@tanstack/react-router', async importOriginal => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: () => (options: unknown) => ({ options }),
    redirect: (options: unknown) => Object.assign(new Error('redirect'), { options }),
  }
})

import { Route } from '@/routes/_authenticated/private-logs/'

const beforeLoad = (Route as unknown as {
  options: { beforeLoad: (args: { context: { me?: { role?: string } } }) => void }
}).options.beforeLoad

describe('private IP logs route guard', () => {
  it.each(['owner', 'admin'])('allows %s', role => {
    expect(() => beforeLoad({ context: { me: { role } } })).not.toThrow()
    expect(apiFetch).not.toHaveBeenCalled()
  })

  it('redirects Moderator before making any private-log request', () => {
    expect(() => beforeLoad({ context: { me: { role: 'moderator' } } })).toThrow('redirect')
    expect(apiFetch).not.toHaveBeenCalled()
  })
})
