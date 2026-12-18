import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { apiFetch } from '@/lib/api'
import { SupportChatsPage } from './support-chats'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }))

const conversation = {
  id: 'chat-1',
  conversation_type: 'user',
  user_id: 'user-1',
  order_id: null,
  subject: 'Не могу войти',
  status: 'open',
  last_message_at: '2026-12-18T10:01:00.000Z',
  customer: { id: 'user-1', steam_id64: '76561198000000002', display_name: 'Player' },
}
const messages = [{
  id: 'message-1',
  sender_role: 'customer',
  message: 'Нужна помощь',
  internal_only: false,
  created_at: '2026-12-18T10:01:00.000Z',
}]

describe('SupportChatsPage', () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockImplementation(async (path, init) => {
      if (path === '/cms/support/chats' && init?.method === 'POST') return { conversationId: 'chat-1' } as never
      if (path.startsWith('/cms/support/chats?')) return { conversations: [conversation] } as never
      if (path === '/cms/support/chats/chat-1' && init?.method === 'PATCH') return { conversation } as never
      if (path === '/cms/support/chats/chat-1') return { conversation: { ...conversation, messages, order: null } } as never
      if (path.endsWith('/reply')) return { ok: true } as never
      return {} as never
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('loads user conversations and sends a public reply', async () => {
    render(<SupportChatsPage type='user' role='admin'/>)
    fireEvent.click(await screen.findByText('Не могу войти'))
    expect(await screen.findByText('Нужна помощь')).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('Ответить пользователю…'), { target: { value: 'Проверяю проблему' } })
    fireEvent.click(screen.getByRole('button', { name: 'Отправить' }))
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/cms/support/chats/chat-1/reply', {
      method: 'POST',
      body: { message: 'Проверяю проблему', internalOnly: false },
    }))
  })

  it('stores internal notes separately from public replies', async () => {
    render(<SupportChatsPage type='user' role='owner'/>)
    fireEvent.click(await screen.findByText('Не могу войти'))
    await screen.findByText('Нужна помощь')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.change(screen.getByPlaceholderText('Ответить пользователю…'), { target: { value: 'Проверить Steam ID' } })
    fireEvent.click(screen.getByRole('button', { name: 'Отправить' }))
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/cms/support/chats/chat-1/reply', {
      method: 'POST',
      body: { message: 'Проверить Steam ID', internalOnly: true },
    }))
  })

  it('allows an administrator to create a support conversation', async () => {
    render(<SupportChatsPage type='user' role='admin'/>)
    fireEvent.change(screen.getByPlaceholderText('UUID пользователя из app_users'), { target: { value: 'user-1' } })
    fireEvent.change(screen.getByPlaceholderText('Тема'), { target: { value: 'Вопрос по аккаунту' } })
    fireEvent.change(screen.getByPlaceholderText('Первое сообщение пользователю'), { target: { value: 'Нужна помощь' } })
    fireEvent.click(screen.getByRole('button', { name: 'Создать чат' }))
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/cms/support/chats', {
      method: 'POST',
      body: { userId: 'user-1', subject: 'Вопрос по аккаунту', message: 'Нужна помощь' },
    }))
  })

  it('updates the conversation status through the admin endpoint', async () => {
    render(<SupportChatsPage type='user' role='owner'/>)
    fireEvent.click(await screen.findByText('Не могу войти'))
    await screen.findByText('Нужна помощь')
    fireEvent.change(screen.getByLabelText('Статус обращения'), { target: { value: 'closed' } })
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/cms/support/chats/chat-1', {
      method: 'PATCH',
      body: { status: 'closed' },
    }))
  })

  it('keeps the moderator view read-only', async () => {
    render(<SupportChatsPage type='user' role='moderator'/>)
    fireEvent.click(await screen.findByText('Не могу войти'))
    expect(await screen.findByText('Нужна помощь')).toBeInTheDocument()
    expect(screen.getByText('У вашей роли есть доступ только к просмотру переписки.')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Ответить пользователю…')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Статус обращения')).not.toBeInTheDocument()
    expect(screen.queryByText('Создать обращение')).not.toBeInTheDocument()
  })
})
