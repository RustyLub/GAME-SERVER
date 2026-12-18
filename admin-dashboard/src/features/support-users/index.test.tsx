import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { apiFetch } from '@/lib/api'
import { SupportUsersPage } from './index'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }))

const conversation = {
  id: 'chat-1',
  conversation_type: 'user' as const,
  user_id: 'user-1',
  subject: 'Не могу войти',
  status: 'open' as const,
  created_at: '2026-12-18T10:00:00.000Z',
  last_message_at: '2026-12-18T10:01:00.000Z',
  customer: { id: 'user-1', steam_id64: '76561198000000002', display_name: 'Player' },
}
const messages = [{
  id: 'message-1',
  sender_user_id: 'user-1',
  sender_role: 'customer' as const,
  message: 'Нужна помощь',
  internal_only: false,
  created_at: '2026-12-18T10:01:00.000Z',
}]

describe('SupportUsersPage', () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockImplementation(async (path, init) => {
      if (path.startsWith('/cms/support/chats?')) return { conversations: [conversation] } as never
      if (path === '/cms/support/chats/chat-1') return { conversation: { ...conversation, messages: [...messages], order: null } } as never
      if (path.endsWith('/reply')) return { ok: true } as never
      if (path === '/cms/support/chats/chat-1' && init?.method === 'PATCH') return { conversation } as never
      return {} as never
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('loads the user inbox and displays the selected conversation', async () => {
    render(<SupportUsersPage role="admin"/>)
    expect(await screen.findByText('Не могу войти')).toBeInTheDocument()
    expect(await screen.findByText('Нужна помощь')).toBeInTheDocument()
    expect(apiFetch).toHaveBeenCalledWith('/cms/support/chats?type=user&status=all')
    expect(apiFetch).toHaveBeenCalledWith('/cms/support/chats/chat-1')
  })

  it('sends an internal note without exposing it as a customer reply', async () => {
    render(<SupportUsersPage role="owner"/>)
    await screen.findByText('Нужна помощь')
    fireEvent.click(screen.getByRole('checkbox', { name: /Внутренняя заметка/ }))
    fireEvent.change(screen.getByPlaceholderText('Заметка для администрации…'), { target: { value: 'Проверить аккаунт' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заметку' }))
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/cms/support/chats/chat-1/reply', {
      method: 'POST',
      body: { message: 'Проверить аккаунт', internalOnly: true },
    }))
  })

  it('allows a moderator to read messages but not reply or manage the chat', async () => {
    render(<SupportUsersPage role="moderator"/>)
    expect(await screen.findByText('Нужна помощь')).toBeInTheDocument()
    expect(screen.getByText('У вашей роли есть доступ только к просмотру переписки.')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Ответ пользователю…')).not.toBeInTheDocument()
  })
})
