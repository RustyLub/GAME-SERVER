import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppSidebar } from '@/components/layout/app-sidebar'
import { PagesPage } from '@/features/pages'
import { Dashboard } from '@/features/dashboard'
import { Users } from '@/features/users'
import { AuditPage } from '@/features/audit'
import { SettingsPage } from '@/features/settings'
import { OrdersPage, PromosPage, ServerPage, VipPage, WipesPage } from '@/features/rustylub'
import { apiFetch } from '@/lib/api'

const mockUseSite = vi.fn(() => ({ activeSiteId: 'site-test', setActiveSiteId: vi.fn() }))
vi.mock('@/context/site-provider', () => ({ useSite: () => mockUseSite() }))
vi.mock('@/lib/firebase', () => ({ auth: { currentUser: { getIdToken: async () => 'firebase-test-token' } } }))
vi.mock('@/lib/api', () => ({
  apiBase: 'https://api.test',
  ApiError: class ApiError extends Error { constructor(message: string, public status: number) { super(message) } },
  apiFetch: vi.fn(),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, onClick, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) =>
    <a href={to} onClick={onClick} {...props}>{children}</a>,
  useRouterState: ({ select }: { select: (state: { location: { pathname: string } }) => unknown }) =>
    select({ location: { pathname: '/' } }),
}))

const api = vi.mocked(apiFetch)
const promoSeed = { code: 'WELCOME', type: 'percent' as const, value: 10, maxUses: 100, usedCount: 1, active: true, expiresAt: null, note: 'launch' }
const wipeSeed = [
  { wipeId: 'current-1', label: 'Текущий вайп', kind: 'global', startedAt: '2026-12-01T00:00:00.000Z', isCurrent: true },
  { wipeId: 'archive-1', label: 'Архивный вайп', kind: 'map', startedAt: '2026-11-15T00:00:00.000Z', isCurrent: false },
]
const userSeed = { uid: 'user-admin', steamId64: '76561198000000001', displayName: 'Admin target', avatarUrl: null, profileUrl: 'https://steamcommunity.com', role: 'admin', createdAt: null, lastIp: null, lastIpAt: null, banned: false, activityPoints: 100, playtimeSeconds: 3600, unrewardedPlaytimeSec: 0, ban: null }

beforeEach(() => {
  window.history.replaceState({}, '', '/admin-v2/?siteId=site-test')
  mockUseSite.mockReturnValue({ activeSiteId: 'site-test', setActiveSiteId: vi.fn() })
  api.mockReset()
  window.confirm = vi.fn(() => true)
})
afterEach(() => cleanup())

describe('Admin dashboard role navigation', () => {
  it.each([
    ['owner', ['Мониторинг и IP-логи', 'История вайпов', 'VIP', 'Заказы', 'Сервер Rust', 'Чаты заказов', 'Кланы']],
    ['admin', ['Мониторинг и IP-логи', 'Промокоды', 'Заказы', 'Чаты заказов', 'Кланы']],
    ['moderator', ['Дашборд', 'Игроки', 'Заказы', 'Сервер Rust', 'Чаты пользователей', 'Чаты заказов']],
  ] as const)('shows only permitted navigation for %s', (role, visible) => {
    render(<AppSidebar role={role} />)
    for (const label of visible) expect(screen.getByText(label)).toBeInTheDocument()
    if (role === 'moderator') {
      expect(screen.queryByText('Мониторинг и IP-логи')).not.toBeInTheDocument()
      expect(screen.queryByText('Настройки и SEO')).not.toBeInTheDocument()
      expect(screen.queryByText('История вайпов')).not.toBeInTheDocument()
      expect(screen.queryByText('Промокоды')).not.toBeInTheDocument()
      expect(screen.queryByText('VIP')).not.toBeInTheDocument()
      expect(screen.queryByText('Кланы')).not.toBeInTheDocument()
    }
    if (role === 'admin') {
      expect(screen.queryByText('История вайпов')).not.toBeInTheDocument()
      expect(screen.queryByText('VIP')).not.toBeInTheDocument()
      // The admin role is separate: no pages/sections, SEO/settings or Rust server section.
      for (const label of ['Страницы и секции', 'Настройки и SEO', 'Сервер Rust']) expect(screen.queryByText(label)).not.toBeInTheDocument()
    }
    if (role === 'owner') for (const label of ['Страницы и секции', 'Настройки и SEO']) expect(screen.getByText(label)).toBeInTheDocument()
  })

  it.each(['owner', 'admin', 'moderator'] as const)('opens and closes the mobile navigation for %s', async role => {
    const user = userEvent.setup()
    render(<AppSidebar role={role} />)
    const toggle = screen.getByRole('button', { name: 'Открыть меню' })
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('link', { name: /^Дашборд$/ }))
    expect(screen.getByRole('button', { name: 'Открыть меню' })).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('Dashboard UI', () => {
  it('hides private metrics and disables privileged quick actions for Moderator', async () => {
    api.mockImplementation(async (path: string) => {
      if (path === '/cms/overview') return { counts: {}, recentActivity: [] } as never
      if (path === '/cms/me') return { role: 'moderator' } as never
      return {} as never
    })
    render(<Dashboard />)
    expect(await screen.findByText('Дашборд')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Создать промокод/ })).toBeDisabled()
    expect(screen.queryByText('Посетители, IP и антифрод')).not.toBeInTheDocument()
  })

  it('hides page, maintenance, backup and Rust server controls from the Admin role', async () => {
    api.mockImplementation(async (path: string) => {
      if (path === '/cms/overview') return { counts: {}, recentActivity: [], rust: { available: true, online: 5, slots: 100, fps: 60, status: 'online' } } as never
      if (path === '/cms/me') return { role: 'admin' } as never
      return {} as never
    })
    render(<Dashboard />)
    expect(await screen.findByRole('button', { name: /Создать промокод/ })).toBeEnabled()
    expect(screen.queryByText(/Создать страницу/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Техработы/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Бэкап/)).not.toBeInTheDocument()
    expect(screen.queryByText('Игровой сервер Rust')).not.toBeInTheDocument()
  })

  it('opens and closes the quick promo modal for Owner', async () => {
    const user = userEvent.setup()
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/overview') return { counts: {}, recentActivity: [], activePromos: [] } as never
      if (path === '/cms/me') return { role: 'owner' } as never
      if (path === '/cms/promos' && init?.method === 'POST') return {} as never
      return {} as never
    })
    render(<Dashboard />)
    await user.click(await screen.findByRole('button', { name: /Создать промокод/ }))
    const dialog = screen.getByRole('dialog', { name: 'Создать промокод' })
    expect(dialog).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('Pages UI', () => {
  it('opens and closes the create-page modal and sends the expected payload', async () => {
    const user = userEvent.setup()
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/pages' && init?.method === 'POST') return { page: { id: 'page-1', title: 'Rules', slug: 'rules', status: 'draft', seo: {}, sections: [], updatedAt: null } } as never
      if (path === '/cms/pages') return { pages: [] } as never
      return {} as never
    })
    render(<PagesPage />)
    await user.click(await screen.findByRole('button', { name: /Новая страница/ }))
    const dialog = screen.getByRole('dialog', { name: 'Создать страницу' })
    expect(dialog).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Новая страница/ }))
    await user.type(within(screen.getByRole('dialog')).getByLabelText('Название'), 'Rules')
    await user.type(within(screen.getByRole('dialog')).getByLabelText('Slug'), 'rules')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Создать' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/pages', expect.objectContaining({
      method: 'POST',
      body: expect.objectContaining({ title: 'Rules', slug: 'rules', status: 'draft' }),
    })))
    expect(await screen.findByText('Rules')).toBeInTheDocument()
  })
})

describe('Users and RBAC', () => {
  it('prevents an Admin from changing another Admin role in the UI', async () => {
    const user = userEvent.setup()
    api.mockImplementation(async (path: string) => {
      if (path.startsWith('/cms/users?')) return { users: [userSeed] } as never
      if (path === '/cms/me') return { role: 'admin', steamId64: '76561198000000002' } as never
      if (path === '/cms/users/user-admin') return { user: userSeed, ips: [], orders: [] } as never
      return {} as never
    })
    render(<Users />)
    await user.click(await screen.findByRole('button', { name: /Профиль/ }))
    const roleButton = await screen.findByRole('button', { name: /Роль/ })
    expect(roleButton).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Сохранить роль' })).not.toBeInTheDocument()
    expect(api).not.toHaveBeenCalledWith('/cms/users/user-admin/role', expect.anything())
  })
})

describe('Audit UI', () => {
  it('filters audit events for the selected site and renders the refreshed result', async () => {
    const user = userEvent.setup()
    api.mockImplementation(async (path: string) => {
      if (path.startsWith('/cms/audit?')) return { entries: [{ id: 'event-1', at: null, action: 'role_change', target: 'player-1', role: 'owner', actor: 'admin-1', siteId: 'site-test', details: { role: 'moderator' } }] } as never
      return {} as never
    })
    render(<AuditPage />)
    expect(await screen.findByText('role_change')).toBeInTheDocument()
    const action = screen.getByPlaceholderText('например, page_update')
    await user.clear(action)
    await user.type(action, 'role_change{Enter}')
    await waitFor(() => expect(api).toHaveBeenLastCalledWith(expect.stringContaining('/cms/audit?siteId=site-test&action=role_change')))
    expect(screen.getByText('admin-1')).toBeInTheDocument()
  })
})

describe('Settings UI', () => {
  it('saves changed settings and reports success', async () => {
    const user = userEvent.setup()
    const settings = {
      seo: { title: 'Old title', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '', favicon: '' },
      maintenanceMode: false, maintenanceMessage: 'Maintenance', webhooks: [],
      activityPoints: { enabled: true, baseRate: 100, multiplier: 1 },
    }
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/settings' && init?.method === 'PATCH') return { settings: init.body } as never
      if (path === '/cms/settings') return { settings, apiKeys: [] } as never
      return {} as never
    })
    render(<SettingsPage />)
    const title = await screen.findByDisplayValue('Old title')
    await user.clear(title)
    await user.type(title, 'Rusty.Lub rules')
    await user.click(screen.getAllByRole('button', { name: /Сохранить настройки/ })[0])
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/settings', expect.objectContaining({
      method: 'PATCH',
      body: expect.objectContaining({ seo: expect.objectContaining({ title: 'Rusty.Lub rules' }) }),
    })))
    expect(await screen.findByText('Настройки сохранены.')).toBeInTheDocument()
  })
})

describe('Rust server WebRCON monitor', () => {
  const rustMonitor = {
    server: {
      online: true, hostname: 'Rusty.Lub EU Medium', fps: 120, players: 37, maxPlayers: 200,
      queued: 2, joining: 1, map: 'Procedural Map', worldSize: 4000, worldSeed: 12345,
      saveCreatedTime: '2026-12-16T00:00:00.000Z', entityCount: 79575,
    },
    players: [{
      steamId64: '76561198000000002', displayName: 'Alice', ping: 42,
      connectedSeconds: 3661, address: '203.0.113.12',
    }],
    capabilities: { canViewIp: true, canModerate: true, canMuteTemporary: true },
    updatedAt: '2026-12-16T12:00:00.000Z',
  }

  it('renders the four Rust metrics and searchable online player table', async () => {
    api.mockImplementation(async (path: string) => {
      if (path === '/cms/rust/monitor') return rustMonitor as never
      return {} as never
    })
    render(<ServerPage />)
    expect(await screen.findByText('В сети')).toBeInTheDocument()
    expect(screen.getByText('120')).toBeInTheDocument()
    expect(screen.getByText('37 / 200')).toBeInTheDocument()
    expect(screen.getByText('Procedural Map')).toBeInTheDocument()
    expect(screen.getByText(/79\s?575/)).toBeInTheDocument()
    expect(screen.getByText('Alice')).toBeInTheDocument()
    expect(screen.getByText('42 мс')).toBeInTheDocument()
    expect(screen.getByText('01:01')).toBeInTheDocument()
    expect(api).toHaveBeenCalledWith('/cms/rust/monitor')
    const search = screen.getByRole('textbox', { name: 'Поиск игроков' })
    await userEvent.setup().type(search, 'not-a-player')
    expect(screen.queryByText('Alice')).not.toBeInTheDocument()
    expect(screen.getByText('Игроки не найдены.')).toBeInTheDocument()
  })

  it('sends a kick reason to WebRCON and refreshes the player table', async () => {
    const user = userEvent.setup()
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/rust/monitor') return rustMonitor as never
      if (path === '/cms/rust/players/76561198000000002/kick' && init?.method === 'POST') return { ok: true } as never
      return {} as never
    })
    render(<ServerPage />)
    await user.click(await screen.findByRole('button', { name: 'Кик' }))
    const dialog = screen.getByRole('dialog', { name: 'Кик игрока' })
    await user.type(within(dialog).getByLabelText('Причина'), 'Flood')
    await user.click(within(dialog).getByRole('button', { name: 'Подтвердить' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/rust/players/76561198000000002/kick', expect.objectContaining({
      method: 'POST', body: { nickname: 'Alice', reason: 'Flood' },
    })))
    expect(await screen.findByText('Alice')).toBeInTheDocument()
  })

  it('shows an explicit error when the WebRCON monitor endpoint fails', async () => {
    api.mockRejectedValue(new Error('status unavailable'))
    render(<ServerPage />)
    expect(await screen.findAllByText('status unavailable')).not.toHaveLength(0)
  })
})

describe('Orders and VIP UI', () => {
  const order = {
    id: 'order-1', steamId64: '76561198000000001', displayName: 'Player One', product: 'VIP 30 days',
    amount: 100, currency: 'RUB', status: 'paid', fulfillmentStatus: null, paymentMode: 'manual',
    isTest: false, paymentMethod: 'card', createdAt: null, paidAt: null, vipStatus: null,
    vipExpiresAt: null, vipPermanent: false,
  }
  const detail = {
    order: {
      ...order,
      customer: { uid: null, displayName: 'Player One', avatarUrl: null, steamId64: order.steamId64, profileUrl: null, adminUrl: null },
      payment: { provider: 'test', method: 'card', methodId: null, transactionId: null, mode: 'test' },
      entitlement: null,
    },
    messages: [], technicalLogs: [],
    permissions: { canReply: true, canManage: true, role: 'owner' },
  }

  it('opens an order modal, changes its status and refreshes the list', async () => {
    const user = userEvent.setup()
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/orders' && !init?.method) return { orders: [order] } as never
      if (path === '/cms/orders/order-1') return detail as never
      if (path === '/cms/orders/order-1' && init?.method === 'PATCH') return {} as never
      return {} as never
    })
    render(<OrdersPage />)
    await user.click(await screen.findByRole('button', { name: 'Подробнее' }))
    const dialog = screen.getByRole('dialog', { name: 'Заказ order-1' })
    expect(dialog).toBeInTheDocument()
    await user.selectOptions(within(dialog).getAllByRole('combobox')[1], 'cancelled')
    await user.click(within(dialog).getByRole('button', { name: 'Сохранить статус' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/orders/order-1', expect.objectContaining({
      method: 'PATCH', body: { status: 'cancelled' },
    })))
    await user.click(within(dialog).getAllByRole('button', { name: 'Закрыть' })[0])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('sends a manual VIP issue request from the order modal', async () => {
    const user = userEvent.setup()
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/orders' && !init?.method) return { orders: [order] } as never
      if (path === '/cms/orders/order-1') return detail as never
      return {} as never
    })
    render(<OrdersPage />)
    await user.click(await screen.findByRole('button', { name: 'Подробнее' }))
    const dialog = screen.getByRole('dialog', { name: 'Заказ order-1' })
    await user.click(within(dialog).getByRole('button', { name: 'Выдан вручную' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/orders/order-1', expect.objectContaining({
      method: 'PATCH', body: { fulfillmentStatus: 'issued_manual' },
    })))
  })

  it('grants VIP through the authenticated Carbon bridge request', async () => {
    const user = userEvent.setup()
    const vipUser = { steamId64: '76561198000000001', nickname: 'Player One', registeredAt: null, lastAuthorizedAt: null, vipStatus: null, vipExpiresAt: null }
    window.prompt = vi.fn(() => 'Manual grant reason')
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return new Response(JSON.stringify({ ok: true }), { status: 200 })
      return new Response(JSON.stringify({ users: [vipUser], nextCursor: null }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<VipPage />)
    await user.click(await screen.findByRole('button', { name: '14 дней' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      'https://api.test/admin/users/76561198000000001/vip-grant',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer firebase-test-token', 'Content-Type': 'application/json' }),
        body: JSON.stringify({ duration: '14d', reason: 'Manual grant reason' }),
      }),
    ))
  })
})

describe('Rusty.Lub operations', () => {
  it('edits a promo in a modal, blocks duplicate submission, updates the list and shows success', async () => {
    const user = userEvent.setup()
    let currentPromo = { ...promoSeed }
    let releasePatch!: () => void
    const patchGate = new Promise<void>(resolve => { releasePatch = resolve })
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/promos' && !init?.method) return { promos: [currentPromo] } as never
      if (path === '/cms/promos/WELCOME' && init?.method === 'PATCH') {
        await patchGate
        currentPromo = { ...currentPromo, ...(init.body as object), code: 'WELCOME2', value: 25, maxUses: 200 }
        return {} as never
      }
      return {} as never
    })
    render(<PromosPage />)
    await user.click(await screen.findByRole('button', { name: 'Изменить' }))
    const dialog = screen.getByRole('dialog', { name: 'Редактирование промокода' })
    await user.clear(within(dialog).getByLabelText('Код'))
    await user.type(within(dialog).getByLabelText('Код'), 'WELCOME2')
    await user.clear(within(dialog).getByLabelText('Размер скидки / цена'))
    await user.type(within(dialog).getByLabelText('Размер скидки / цена'), '25')
    await user.clear(within(dialog).getByLabelText('Лимит активаций'))
    await user.type(within(dialog).getByLabelText('Лимит активаций'), '200')
    const save = within(dialog).getByRole('button', { name: 'Сохранить изменения' })
    await user.click(save)
    expect(save).toBeDisabled()
    releasePatch()
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/promos/WELCOME', expect.objectContaining({
      method: 'PATCH',
      body: expect.objectContaining({ code: 'WELCOME2', value: 25, maxUses: 200 }),
    })))
    expect(await screen.findByRole('status')).toHaveTextContent('Промокод обновлён.')
    expect(await screen.findByText('WELCOME2')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('creates a wipe, edits an archived wipe and keeps current wipe undeletable', async () => {
    const user = userEvent.setup()
    let rows = [...wipeSeed]
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/wipes' && init?.method === 'POST') {
        rows = [{ wipeId: 'new-1', label: (init.body as {label:string}).label, kind: 'map', startedAt: '2026-12-16T00:00:00.000Z', isCurrent: true }, ...rows.map(row => ({ ...row, isCurrent: false }))]
        return {} as never
      }
      if (path === '/cms/wipes/archive-1' && init?.method === 'PATCH') {
        rows = rows.map(row => row.wipeId === 'archive-1' ? { ...row, ...(init.body as object), label: 'Edited archive' } : row)
        return {} as never
      }
      if (path === '/cms/wipes') return { wipes: rows } as never
      return {} as never
    })
    render(<WipesPage />)
    await screen.findByText('Текущий вайп')
    await user.type(screen.getByLabelText('Название вайпа'), 'Январская карта')
    await user.selectOptions(screen.getByLabelText('Тип вайпа'), 'map')
    await user.click(screen.getByRole('button', { name: /Создать вайп/ }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/wipes', expect.objectContaining({
      method: 'POST', body: { label: 'Январская карта', kind: 'map' },
    })))
    expect(await screen.findByText('Январская карта')).toBeInTheDocument()
    const archiveRow = screen.getByText('Архивный вайп').closest('tr')!
    await user.click(within(archiveRow).getByRole('button', { name: 'Изменить' }))
    const dialog = screen.getByRole('dialog', { name: 'Изменить запись вайпа' })
    await user.clear(within(dialog).getByLabelText('Название'))
    await user.type(within(dialog).getByLabelText('Название'), 'Edited archive')
    await user.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/wipes/archive-1', expect.objectContaining({
      method: 'PATCH', body: expect.objectContaining({ label: 'Edited archive' }),
    })))
    expect(await screen.findByText('Edited archive')).toBeInTheDocument()
    const currentRow = screen.getByText('Январская карта').closest('tr')
    expect(within(currentRow!).getByRole('button', { name: 'Изменить' })).toBeEnabled()
    expect(within(currentRow!).getByRole('button', { name: 'Удалить вайп Январская карта' })).toBeDisabled()
  })
})
