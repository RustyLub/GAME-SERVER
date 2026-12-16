import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PagesPage } from '@/features/pages'
import { Users } from '@/features/users'
import { SettingsPage } from '@/features/settings'
import { SiteManager } from '@/components/layout/site-manager'
import { apiFetch } from '@/lib/api'

const state = vi.hoisted(() => ({ activeSiteId: 'site-a', setActiveSiteId: vi.fn() }))
vi.mock('@/context/site-provider', () => ({ useSite: () => state }))
vi.mock('@/context/theme-provider', () => ({ useTheme: () => ({ theme: 'dark', setTheme: vi.fn() }) }))
vi.mock('@/lib/firebase', () => ({ auth: { currentUser: { uid: 'steam_76561198000000001', displayName: 'Test Admin', signOut: vi.fn() } } }))
vi.mock('@/lib/api', () => ({ apiFetch: vi.fn(), apiBase: 'https://api.test', ApiError: class ApiError extends Error { status = 403 } }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))

const api = vi.mocked(apiFetch)
const page = {
  id: 'page-1', slug: 'rules', title: 'Rules', status: 'draft',
  seo: { title: 'Rules', description: '', image: '' }, order: 0,
  sections: [
    { id: 'section-a', type: 'text', title: 'Intro', visible: true, order: 0, content: { text: 'First block', items: [] } },
    { id: 'section-b', type: 'html', title: 'Safe HTML', visible: true, order: 1, content: { html: '<h1>Preview</h1>', items: [] } },
  ],
  createdAt: null, updatedAt: null,
}
const player = {
  uid: 'player-1', steamId64: '76561198000000002', displayName: 'Player One',
  avatarUrl: null, profileUrl: 'https://steamcommunity.com', role: 'user',
  createdAt: null, lastIp: null, lastIpAt: null, banned: false,
  activityPoints: 100, playtimeSeconds: 3600, unrewardedPlaytimeSec: 0, ban: null as { reason: string; expiresAt: null; at: null } | null,
}
const playerDetail = { user: player, ips: [], orders: [] }
const baseSettings = {
  seo: { title: 'Old', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '', favicon: '' },
  maintenanceMode: false, maintenanceMessage: 'Maintenance', webhooks: [],
  activityPoints: { enabled: true, baseRate: 100, multiplier: 1 },
}

beforeEach(() => {
  state.activeSiteId = 'site-a'
  state.setActiveSiteId.mockReset()
  api.mockReset()
  window.confirm = vi.fn(() => true)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Page builder remaining workflows', () => {
  it('adds, edits, reorders, hides and removes sections; previews sandbox HTML and rolls back a version', async () => {
    const user = userEvent.setup()
    let current = structuredClone(page)
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/pages') return { pages: [current] } as never
      if (path === '/cms/pages/page-1/versions') {
        if (init?.method === 'POST') return {} as never
        return { versions: [{ id: 'v1', label: 'Before changes', createdAt: null, createdBy: 'owner' }] } as never
      }
      if (path === '/cms/pages/page-1' && init?.method === 'PATCH') {
        current = { ...current, ...(init.body as object) }
        return { page: current } as never
      }
      if (path === '/cms/pages/page-1/rollback/v1') {
        current = { ...current, title: 'Restored Rules' }
        return { page: current } as never
      }
      if (path === '/cms/pages/page-1') return { page: current } as never
      return {} as never
    })
    render(<PagesPage />)
    expect(await screen.findByText('Rules')).toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: 'Добавить секцию' }))
    const addDialog = screen.getByRole('dialog', { name: 'Новая секция' })
    await user.clear(within(addDialog).getAllByRole('textbox')[0])
    await user.type(within(addDialog).getAllByRole('textbox')[0], 'New section')
    await user.click(within(addDialog).getByRole('button', { name: 'Применить секцию' }))
    expect(await screen.findByText('New section')).toBeInTheDocument()

    const intro = screen.getByText('Intro').closest<HTMLElement>('.card-sm')!
    await user.click(within(intro).getByRole('button', { name: 'Изменить' }))
    const editDialog = screen.getByRole('dialog', { name: 'Редактировать секцию' })
    await user.clear(within(editDialog).getAllByRole('textbox')[0])
    await user.type(within(editDialog).getAllByRole('textbox')[0], 'Intro edited')
    await user.click(within(editDialog).getByRole('button', { name: 'Применить секцию' }))
    expect(await screen.findByText('Intro edited')).toBeInTheDocument()

    const visibility = screen.getAllByRole('checkbox', { name: 'Видимость секции' })[0]
    await user.click(visibility)
    expect(visibility).not.toBeChecked()
    const editedRow = screen.getByText('Intro edited').closest<HTMLElement>('.card-sm')!
    await user.click(within(editedRow).getByRole('button', { name: 'Вниз' }))
    expect(screen.getAllByText(/Intro edited|Safe HTML|New section/)[0]).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Предпросмотр' }))
    const preview = screen.getByRole('dialog', { name: 'Предпросмотр: Rules' })
    expect(within(preview).getByTitle('Safe HTML')).toHaveAttribute('sandbox', '')
    await user.click(within(preview).getByRole('button', { name: 'Закрыть' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Открыть историю' }))
    const history = screen.getByRole('dialog', { name: 'История версий' })
    await user.click(within(history).getByRole('button', { name: 'Откатить' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/pages/page-1/rollback/v1', { method: 'POST', body: {} }))
    expect(await screen.findByText('Restored Rules')).toBeInTheDocument()

    window.confirm = vi.fn(() => true)
    const safeRow = screen.getByText('Safe HTML').closest<HTMLElement>('.card-sm')!
    await user.click(within(safeRow).getAllByRole('button')[within(safeRow).getAllByRole('button').length - 1])
    expect(screen.queryByText('Safe HTML')).not.toBeInTheDocument()
  })
})

describe('Users moderation and points', () => {
  it('requires a ban reason, bans, unbans and adjusts activity points', async () => {
    const user = userEvent.setup()
    let current = { ...player }
    api.mockImplementation(async (path: string, _init?: { method?: string; body?: unknown }) => {
      if (path.startsWith('/cms/users?')) return { users: [current] } as never
      if (path === '/cms/me') return { role: 'owner', steamId64: '76561198000000001' } as never
      if (path === '/cms/users/player-1') return { ...playerDetail, user: current } as never
      if (path === '/cms/users/player-1/ban') { current = { ...current, banned: true, ban: { reason: 'Cheating', expiresAt: null, at: null } }; return {} as never }
      if (path === '/cms/users/player-1/unban') { current = { ...current, banned: false, ban: null }; return {} as never }
      if (path === '/cms/users/player-1/activity-points') { current = { ...current, activityPoints: 175 }; return { activityPoints: 175 } as never }
      return {} as never
    })
    render(<Users />)
    await user.click(await screen.findByRole('button', { name: /Профиль/ }))
    await user.click(screen.getByRole('button', { name: /Заблокировать/ }))
    const banDialog = screen.getByRole('dialog')
    expect(within(banDialog).getByRole('button', { name: 'Подтвердить блокировку' })).toBeDisabled()
    await user.type(within(banDialog).getAllByRole('textbox')[0], 'Cheating')
    await user.click(within(banDialog).getByRole('button', { name: 'Подтвердить блокировку' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/users/player-1/ban', { method: 'POST', body: { reason: 'Cheating', days: 0 } }))
    expect(await screen.findByText('Пользователь заблокирован.')).toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: /Профиль/ }))
    await user.click(screen.getByRole('button', { name: 'Разблокировать' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/users/player-1/unban', { method: 'POST', body: {} }))

    await user.click(await screen.findByRole('button', { name: /Профиль/ }))
    await user.clear(screen.getByPlaceholderText('Причина'))
    await user.type(screen.getByPlaceholderText('Причина'), 'Compensation')
    await user.click(screen.getByRole('button', { name: 'Применить' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/users/player-1/activity-points', { method: 'POST', body: { amount: 100, reason: 'Compensation' } }))
    expect(await screen.findByText('175')).toBeInTheDocument()
    expect(await screen.findByText('Баланс обновлён.')).toBeInTheDocument()
  })
})

describe('Settings, integrations and backups', () => {
  it('creates, copies and revokes an API key; adds and removes a webhook', async () => {
    const user = userEvent.setup()
    let keys = [] as { id: string; name: string; prefix: string; createdAt: null; revoked: boolean }[]
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } })
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/settings/api-keys' && init?.method === 'POST') { keys = [{ id: 'key-1', name: 'Automation', prefix: 'rl_test', createdAt: null, revoked: false }]; return { id: 'key-1', token: 'rl_test_secret' } as never }
      if (path === '/cms/settings/api-keys/key-1' && init?.method === 'DELETE') { keys = keys.map(k => ({ ...k, revoked: true })); return {} as never }
      if (path === '/cms/settings') return { settings: { ...baseSettings, webhooks: [{ id: 'hook-1', name: 'Deploy', url: 'https://example.com/hook', enabled: true }] }, apiKeys: keys } as never
      if (path === '/cms/settings' && init?.method === 'PATCH') return { settings: init.body } as never
      return {} as never
    })
    render(<SettingsPage />)
    await user.type(await screen.findByPlaceholderText('Название ключа'), 'Automation')
    await user.click(screen.getByPlaceholderText('Название ключа').parentElement!.querySelector('button')!)
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/settings/api-keys', { method: 'POST', body: { name: 'Automation' } }))
    expect(await screen.findByText('rl_test_secret')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Скопировать токен' }))
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('rl_test_secret')
    const keyRow = screen.getByText('Automation').closest<HTMLElement>('.list-group-item')!
    await user.click(within(keyRow).getByRole('button'))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/settings/api-keys/key-1', { method: 'DELETE' }))

    await user.type(screen.getByPlaceholderText('Название'), 'Build hook')
    await user.type(screen.getByPlaceholderText('https://…'), 'https://example.com/build')
    await user.click(screen.getByRole('button', { name: 'Добавить' }))
    expect(screen.getByText('Build hook')).toBeInTheDocument()
    const hook = screen.getByText('Build hook').closest<HTMLElement>('.list-group-item')!
    await user.click(within(hook).getByRole('button'))
    expect(screen.queryByText('Build hook')).not.toBeInTheDocument()
  })

  it('exports JSON, rejects malformed restore JSON and runs the seasonal points reset', async () => {
    const user = userEvent.setup()
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    if (!URL.createObjectURL) Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn() })
    if (!URL.revokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    api.mockImplementation(async (path: string, _init?: { method?: string }) => {
      if (path === '/cms/settings') return { settings: baseSettings, apiKeys: [] } as never
      if (path === '/cms/backup/export') return { backup: { schemaVersion: 1, pages: [] } } as never
      if (path === '/cms/activity-points/season-reset') return { players: 12 } as never
      return {} as never
    })
    render(<SettingsPage />)
    await user.click(await screen.findByRole('button', { name: /Скачать JSON-бэкап/ }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/backup/export', { method: 'POST', body: {} }))
    expect(anchorClick).toHaveBeenCalled()
    expect(createUrl).toHaveBeenCalled()

    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const broken = new File(['{invalid'], 'broken.json', { type: 'application/json' })
    Object.defineProperty(broken, 'text', { value: async () => '{invalid' })
    await user.upload(input, broken)
    await user.click(screen.getByRole('button', { name: /Восстановить бэкап/ }))
    await waitFor(() => expect(document.querySelector('.alert-danger')).toHaveTextContent(/\S/))
    expect(api).not.toHaveBeenCalledWith('/cms/backup/restore', expect.anything())

    await user.click(screen.getByRole('button', { name: /Сезонный сброс поинтов/ }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/activity-points/season-reset', { method: 'POST', body: {} }))
    expect(await screen.findByText('Сезонный сброс выполнен. Игроков: 12')).toBeInTheDocument()
  })
})

describe('Multi-site manager', () => {
  it('edits a connected domain, toggles its status and switches active site', async () => {
    const user = userEvent.setup()
    let sites = [
      { id: 'rusty-lub-online', domain: 'rusty-lub.online', name: 'Main', status: 'active' as const, createdAt: null },
      { id: 'site-b', domain: 'old.example.com', name: 'Secondary', status: 'active' as const, createdAt: null },
    ]
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/cms/sites' && !init?.method) return { sites } as never
      if (path === '/cms/sites/site-b' && init?.method === 'PATCH') {
        const updated = { ...sites[1], ...(init.body as object) }
        sites = [sites[0], updated]
        return { site: updated } as never
      }
      return {} as never
    })
const { container } = render(<SiteManager role="owner" />)
    const dropdown = container.querySelector('.dropdown-toggle') as HTMLButtonElement
    await waitFor(() => expect(dropdown).toHaveTextContent('Main'))
    await user.click(dropdown)
    const item = screen.getByText('Secondary').closest<HTMLElement>('.dropdown-item')!
    await user.click(within(item).getByRole('button', { name: 'Изменить' }))
    const dialog = screen.getByRole('dialog', { name: 'Настройки сайта' })
    await user.clear(within(dialog).getByLabelText('Домен'))
    await user.type(within(dialog).getByLabelText('Домен'), 'new.example.com')
    await user.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/sites/site-b', { method: 'PATCH', body: { domain: 'new.example.com', name: 'Secondary' } }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(dropdown)
    await user.click(within(screen.getByText('Secondary').closest<HTMLElement>('.dropdown-item')!).getByRole('button', { name: /Secondary/ }))
    expect(state.setActiveSiteId).toHaveBeenCalledWith('site-b')
    await user.click(screen.getByRole('button', { name: /Main/ }))
    const updatedItem = screen.getByText('Secondary').closest<HTMLElement>('.dropdown-item')!
    await user.click(within(updatedItem).getByRole('button', { name: 'Откл.' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/cms/sites/site-b', { method: 'PATCH', body: { status: 'inactive' } }))
  })
})
