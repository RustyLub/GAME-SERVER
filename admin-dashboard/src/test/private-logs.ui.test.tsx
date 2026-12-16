import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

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

import { PrivateLogsPage } from '@/routes/_authenticated/private-logs/'

const online = { visitors: [], total: 0 }
const logEntry = {
  id: 'log-1', ip: '203.0.113.10', country: 'FI', nickname: 'Player One',
  steamId64: '76561198000000001', path: '/admin-v2/private-logs',
  device: 'Desktop', os: 'Windows', browser: 'Firefox', lastSeenAt: null,
  restrictedAttempt: true, statusCode: 403, ipMatchCount: 1,
}
const logs = { entries: [logEntry], total: 1, page: 1, limit: 100, hasMore: false }

function mountPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(<QueryClientProvider client={client}><PrivateLogsPage /></QueryClientProvider>)
}

beforeEach(() => {
  apiFetch.mockReset()
  window.confirm = vi.fn(() => true)
})
afterEach(() => cleanup())

describe('Private IP logs UI', () => {
  it('renders live and historical visitor data and applies the HTTP status filter', async () => {
    const user = userEvent.setup()
    apiFetch.mockImplementation(async (path: string) => {
      if (path === '/cms/private-logs/online') return online
      if (path.startsWith('/cms/private-logs?')) return logs
      return {}
    })
    mountPage()
    expect(await screen.findByText('203.0.113.10')).toBeInTheDocument()
    expect(screen.getByText('HTTP 403')).toBeInTheDocument()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Фильтр HTTP-статуса' }), '403')
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith(expect.stringContaining('statusCode=403')))
  })

  it('unblocks an IP and refreshes the visitor data', async () => {
    const user = userEvent.setup()
    apiFetch.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path === '/cms/private-logs/online') return online
      if (path.startsWith('/cms/private-logs?')) return logs
      if (path === '/cms/security/block-ip/203.0.113.10' && init?.method === 'DELETE') return {}
      return {}
    })
    mountPage()
    const field = await screen.findByPlaceholderText('IPv4 или IPv6')
    await user.type(field, '203.0.113.10')
    await user.click(screen.getByRole('button', { name: 'Разблокировать' }))
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/cms/security/block-ip/203.0.113.10', { method: 'DELETE' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Блокировка IP снята.')
    await waitFor(() => expect(apiFetch.mock.calls.filter(([path]) => path === '/cms/private-logs/online').length).toBeGreaterThan(1))
  })

  it('blocks an IP, disables the action while pending and refreshes the logs', async () => {
    const user = userEvent.setup()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    apiFetch.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/private-logs/online') return online
      if (path.startsWith('/cms/private-logs?')) return logs
      if (path === '/cms/security/block-ip' && init?.method === 'POST') {
        await gate
        return {}
      }
      return {}
    })
    mountPage()
    const blockButton = await screen.findByRole('button', { name: 'Заблокировать IP' })
    await user.click(blockButton)
    expect(window.confirm).toHaveBeenCalledWith('Заблокировать IP 203.0.113.10?')
    await waitFor(() => expect(blockButton).toBeDisabled())
    release()
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/cms/security/block-ip', {
      method: 'POST',
      body: { ip: '203.0.113.10', reason: 'Blocked from visitor monitoring' },
    }))
    expect(await screen.findByRole('status')).toHaveTextContent('IP-адрес заблокирован.')
    await waitFor(() => expect(apiFetch.mock.calls.filter(([path]) => path === '/cms/private-logs/online').length).toBeGreaterThan(1))
  })
})
