import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { apiFetch } from '@/lib/api'
import { ClansAdminPage } from './index'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }))

const clan = {
  id: 'clan-1',
  name: 'Rust Wolves',
  tag: 'WOLF',
  description: 'Community clan',
  owner_user_id: 'owner-user-id',
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-02T10:00:00.000Z',
  logoUrl: null,
  memberCount: 2,
}
const members = [
  { userId: 'owner-user-id', role: 'owner', joinedAt: '2026-12-01T10:00:00.000Z', displayName: 'Leader', avatarUrl: null, steamId64: '76561198000000001', publicId: 'RL-123456' },
  { userId: 'member-user-id', role: 'member', joinedAt: '2026-12-02T10:00:00.000Z', displayName: 'Player', avatarUrl: null, steamId64: '76561198000000002', publicId: null },
]

describe('ClansAdminPage', () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockImplementation(async path => {
      if (path === '/clans') return { clans: [clan] } as never
      if (path === '/clans/clan-1') return { clan, members } as never
      return {} as never
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('loads the live clan directory and opens the selected roster', async () => {
    render(<ClansAdminPage/>)
    expect(await screen.findByText('Rust Wolves')).toBeInTheDocument()
    expect(screen.getByText('Участников').parentElement).toHaveTextContent('2')
    fireEvent.click(screen.getByRole('button', { name: /Rust Wolves/ }))
    expect(await screen.findByText('Player')).toBeInTheDocument()
    expect(apiFetch).toHaveBeenCalledWith('/clans')
    expect(apiFetch).toHaveBeenCalledWith('/clans/clan-1')
  })

  it('filters the directory by clan tag', async () => {
    render(<ClansAdminPage/>)
    await screen.findByText('Rust Wolves')
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск кланов' }), { target: { value: 'wolf' } })
    expect(screen.getByRole('button', { name: /Rust Wolves/ })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск кланов' }), { target: { value: 'missing' } })
    expect(screen.queryByRole('button', { name: /Rust Wolves/ })).not.toBeInTheDocument()
  })
})
