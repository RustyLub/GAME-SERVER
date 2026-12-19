import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LiveSyncProvider, diffSnapshots, useLive, type LiveSnapshot } from '@/lib/live-sync'
import { apiFetch } from '@/lib/api'

vi.mock('@/context/site-provider', () => ({ useSite: () => ({ activeSiteId: 'site-test', setActiveSiteId: vi.fn() }) }))
vi.mock('@/lib/firebase', () => ({ auth: { currentUser: { getIdToken: async () => 'token' } } }))
vi.mock('@/lib/api', () => ({ apiBase: 'https://api.test', ApiError: class extends Error {}, apiFetch: vi.fn() }))
const toastSpy = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastSpy }))

const base = (): LiveSnapshot => ({
  serverTime: '2026-12-19T06:00:00.000Z', siteId: 'site-test', degraded: [],
  counters: { supportOpenUser: 0, supportOpenOrder: 0, ordersPending: 0, reportsNew: 0, pagesTotal: 1, pagesPublished: 1 },
  orders: [{ id: 'o1', status: 'pending', amount: 350, currency: 'RUB', product: 'VIP 10д', at: '2026-12-19T05:00:00Z', updatedAt: '2026-12-19T05:00:00Z' }],
  support: [], messages: [], pages: [{ id: 'p1', slug: 'rules', title: 'Правила', status: 'published', at: '2026-12-18T00:00:00Z', updatedAt: '2026-12-18T00:00:00Z' }], users: [], reports: [],
})

describe('diffSnapshots', () => {
  it('reports new orders, status changes, chats, messages, pages, players and reports', () => {
    const before = base()
    const after: LiveSnapshot = {
      ...base(), serverTime: '2026-12-19T06:00:15.000Z',
      orders: [{ ...before.orders[0], status: 'paid', updatedAt: '2026-12-19T06:00:10Z' }, { id: 'o2', status: 'paid', amount: 700, currency: 'RUB', product: 'VIP 30д', at: '2026-12-19T06:00:12Z', updatedAt: null }],
      support: [{ id: 'c1', type: 'user', subject: 'Не пришёл VIP', status: 'open', orderId: null, at: '2026-12-19T06:00:11Z', lastMessageAt: '2026-12-19T06:00:11Z' }],
      messages: [{ id: 'm1', conversationId: 'c1', preview: 'Помогите', at: '2026-12-19T06:00:11Z' }],
      pages: [...before.pages, { id: 'p2', slug: 'faq', title: 'FAQ', status: 'draft', at: '2026-12-19T06:00:05Z', updatedAt: '2026-12-19T06:00:05Z' }],
      users: [{ id: 'u1', name: 'Rust Fan', steamId64: null, at: '2026-12-19T06:00:01Z' }],
      reports: [{ id: 'r1', status: 'new', steamId64: '76561199180387602', at: '2026-12-19T06:00:02Z' }],
    }
    const { events, changed } = diffSnapshots(before, after)
    const titles = events.map(event => event.title)
    expect(titles).toEqual(expect.arrayContaining(['Новый заказ', 'Заказ оплачен', 'Новое обращение', 'Новое сообщение от игрока', 'Новая страница на сайте', 'Новый игрок на сайте', 'Новый F7-репорт']))
    expect([...changed].sort()).toEqual(['messages', 'orders', 'pages', 'reports', 'support', 'users'])
    expect(events[0].at >= events[events.length - 1].at).toBe(true)
  })

  it('returns nothing when the site did not change', () => {
    const { events, changed } = diffSnapshots(base(), { ...base(), serverTime: '2026-12-19T06:00:15.000Z' })
    expect(events).toHaveLength(0)
    expect(changed.size).toBe(0)
  })

  it('detects a page publish and a reopened chat', () => {
    const before = { ...base(), support: [{ id: 'c1', type: 'order' as const, subject: 'Заказ', status: 'closed', orderId: 'o1', at: 'a', lastMessageAt: '2026-12-19T05:00:00Z' }], pages: [{ ...base().pages[0], status: 'draft' }] }
    const after = { ...before, support: [{ ...before.support[0], status: 'open', lastMessageAt: '2026-12-19T06:00:00Z' }], pages: [{ ...before.pages[0], status: 'published', updatedAt: '2026-12-19T06:00:00Z' }] }
    const titles = diffSnapshots(before, after).events.map(event => event.title)
    expect(titles).toEqual(expect.arrayContaining(['Обращение снова открыто', 'Страница опубликована']))
  })
})

function Probe() {
  const live = useLive()
  return <div><span data-testid="unread">{live.unread}</span><span data-testid="orders-version">{live.versions.orders}</span><span data-testid="status">{live.status}</span></div>
}

describe('LiveSyncProvider', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks() })

  it('polls /cms/live every 15 seconds and surfaces a new order without a page reload', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const api = vi.mocked(apiFetch)
    const first = base()
    const second: LiveSnapshot = { ...base(), serverTime: '2026-12-19T06:00:15.000Z', orders: [{ id: 'o9', status: 'paid', amount: 500, currency: 'RUB', product: 'VIP', at: '2026-12-19T06:00:10Z', updatedAt: null }, ...first.orders] }
    api.mockResolvedValueOnce(first as never).mockResolvedValue(second as never)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><LiveSyncProvider><Probe /></LiveSyncProvider></QueryClientProvider>)
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    expect(screen.getByTestId('status').textContent).toBe('ok')
    expect(screen.getByTestId('unread').textContent).toBe('0') // baseline snapshot is not "news"
    expect(api).toHaveBeenCalledWith('/cms/live', expect.anything())
    await act(async () => { await vi.advanceTimersByTimeAsync(15_100) })
    expect(api.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(screen.getByTestId('unread').textContent).toBe('1')
    expect(screen.getByTestId('orders-version').textContent).toBe('1')
    expect(toastSpy.success).toHaveBeenCalledWith('Новый заказ', expect.objectContaining({ description: expect.stringContaining('VIP') }))
  })
})
