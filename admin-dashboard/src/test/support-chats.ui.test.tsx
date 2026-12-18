import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SupportChatsPage } from '@/features/rustylub/support-chats'
import { apiFetch } from '@/lib/api'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const api = vi.mocked(apiFetch)

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(resolvePromise => { resolve = resolvePromise })
  return { promise, resolve }
}

const chatA = {
  id: 'chat-a', conversation_type: 'user', user_id: 'user-a', order_id: null,
  subject: 'Chat A', status: 'open', last_message_at: '2026-12-18T12:00:00.000Z',
  customer: { id: 'user-a', steam_id64: '76561198000000001', display_name: 'Player A' },
}
const chatB = {
  id: 'chat-b', conversation_type: 'user', user_id: 'user-b', order_id: null,
  subject: 'Chat B', status: 'open', last_message_at: '2026-12-18T12:01:00.000Z',
  customer: { id: 'user-b', steam_id64: '76561198000000002', display_name: 'Player B' },
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('admin private support inbox', () => {
  it('does not let a slow response for the previous chat replace the newly selected chat', async () => {
    const user = userEvent.setup()
    const firstChat = deferred<{ conversation: typeof chatA & { messages: Array<{ id: string; sender_role: string; message: string; internal_only: boolean; created_at: string }> } }>()
    const detailA = { ...chatA, messages: [{ id: 'a-message', sender_role: 'customer', message: 'Сообщение из чата A', internal_only: false, created_at: '2026-12-18T12:00:00.000Z' }] }
    const detailB = { ...chatB, messages: [{ id: 'b-message', sender_role: 'customer', message: 'Сообщение из чата B', internal_only: false, created_at: '2026-12-18T12:01:00.000Z' }] }
    api.mockImplementation(async (path: string) => {
      if (path === '/cms/support/chats?type=user&status=all') return { conversations: [chatA, chatB] } as never
      if (path === '/cms/support/chats/chat-a') return firstChat.promise as never
      if (path === '/cms/support/chats/chat-b') return { conversation: detailB } as never
      return {} as never
    })

    render(<SupportChatsPage type="user" role="admin" />)
    const rowA = await screen.findByRole('button', { name: /Chat A/ })
    const rowB = screen.getByRole('button', { name: /Chat B/ })
    await user.click(rowA)
    await user.click(rowB)

    expect(await screen.findByText('Сообщение из чата B')).toBeInTheDocument()
    await act(async () => {
      firstChat.resolve({ conversation: detailA })
      await firstChat.promise
    })
    await waitFor(() => expect(screen.getByText('Сообщение из чата B')).toBeInTheDocument())
    expect(screen.queryByText('Сообщение из чата A')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Chat B' })).toBeInTheDocument()
  })

  it('keeps moderator access read-only in the user support inbox', async () => {
    const user = userEvent.setup()
    const detail = {
      ...chatA,
      messages: [{ id: 'a-message', sender_role: 'customer', message: 'Вопрос пользователя', internal_only: false, created_at: '2026-12-18T12:00:00.000Z' }],
    }
    api.mockImplementation(async (path: string) => {
      if (path === '/cms/support/chats?type=user&status=all') return { conversations: [chatA] } as never
      if (path === '/cms/support/chats/chat-a') return { conversation: detail } as never
      return {} as never
    })

    render(<SupportChatsPage type="user" role="moderator" />)
    await user.click(await screen.findByRole('button', { name: /Chat A/ }))
    expect(await screen.findByText('Вопрос пользователя')).toBeInTheDocument()
    expect(screen.getByText('У вашей роли есть доступ только к просмотру переписки.')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Ответить пользователю…')).not.toBeInTheDocument()
    expect(screen.queryByText('Создать обращение')).not.toBeInTheDocument()
  })

  it('does not let an older status-filter response overwrite the current inbox list', async () => {
    const user = userEvent.setup()
    const oldList = deferred<{ conversations: Array<typeof chatA> }>()
    api.mockImplementation(async (path: string) => {
      if (path === '/cms/support/chats?type=user&status=all') return oldList.promise as never
      if (path === '/cms/support/chats?type=user&status=open') return { conversations: [chatB] } as never
      return {} as never
    })

    render(<SupportChatsPage type="user" role="admin" />)
    const filter = await screen.findByRole('combobox')
    await user.selectOptions(filter, 'open')
    expect(await screen.findByRole('button', { name: /Chat B/ })).toBeInTheDocument()

    await act(async () => {
      oldList.resolve({ conversations: [chatA] })
      await oldList.promise
    })
    expect(screen.getByRole('button', { name: /Chat B/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Chat A/ })).not.toBeInTheDocument()
  })
})
