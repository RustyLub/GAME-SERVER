import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SupportChatWidget } from '../../../src/components/SupportChatWidget'
const redesignCss = readFileSync(new URL('../../../src/redesign.css', import.meta.url), 'utf8')

const authState = vi.hoisted(() => ({ listener: null as ((user: unknown) => void) | null }))
vi.mock('../../../src/lib/auth', () => ({
  auth: {},
  onAuthStateChanged: (_auth: unknown, listener: (user: unknown) => void) => {
    authState.listener = listener
    return () => {
      if (authState.listener === listener) authState.listener = null
    }
  },
}))

function response(data: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data } as Response
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function steamUser(uid: string, token: string) {
  return { uid, displayName: null, photoURL: null, getIdToken: async () => token }
}

const conversation = {
  id: 'chat-a',
  subject: 'Website support',
  status: 'open',
  last_message_at: '2026-12-18T12:00:00.000Z',
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  authState.listener = null
})

describe('private support chat widget', () => {
  it('keeps the composer dark after the global light-form rules', () => {
    const lightRule = redesignCss.lastIndexOf('input,textarea,select')
    const widgetOverride = redesignCss.indexOf('.rl-support-widget .rl-support-compose textarea', lightRule)
    expect(widgetOverride).toBeGreaterThan(lightRule)
    const textareaRule = redesignCss.slice(widgetOverride, redesignCss.indexOf('}', widgetOverride))
    expect(textareaRule).toContain('background:#0e0d0c !important')
    expect(textareaRule).toContain('color:#f0ece6 !important')
    const placeholderStart = redesignCss.indexOf('.rl-support-widget .rl-support-compose textarea::placeholder', widgetOverride)
    const placeholderRule = redesignCss.slice(placeholderStart, redesignCss.indexOf('}', placeholderStart))
    expect(placeholderRule).toContain('color:#817970 !important')
  })
  it('does not send a message until the existing conversation has finished loading', async () => {
    const user = userEvent.setup()
    const list = deferred<Response>()
    const calls: Array<{ url: string; method: string }> = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method || 'GET'
      calls.push({ url, method })
      if (url.includes('/me/support/chats?type=user')) return list.promise
      if (url.endsWith('/me/support/chats/chat-a')) {
        return response({ conversation, messages: [] })
      }
      if (url.endsWith('/me/support/chats/chat-a/messages') && method === 'POST') {
        return response({ message: { id: 'message-2' } }, 201)
      }
      throw new Error('Unexpected support request: ' + method + ' ' + url)
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<SupportChatWidget />)
    act(() => authState.listener?.(steamUser('steam-user-a', 'token-a')))
    await user.click(screen.getByRole('button', { name: 'Открыть поддержку' }))
    const composer = screen.getByRole('textbox', { name: 'Сообщение' })
    await user.type(composer, 'Нужна помощь')
    const send = screen.getByRole('button', { name: 'Отправить' })
    expect(send).toBeDisabled()

    await act(async () => {
      list.resolve(response({ conversations: [conversation] }))
      await list.promise
    })
    await waitFor(() => expect(send).toBeEnabled())
    await user.click(send)

    await waitFor(() => expect(calls.some(call =>
      call.method === 'POST' && call.url.endsWith('/me/support/chats/chat-a/messages')
    )).toBe(true))
    expect(calls.some(call =>
      call.method === 'POST' && new URL(call.url).pathname === '/me/support/chats'
    )).toBe(false)
  })

  it('clears the previous Steam user conversation immediately when the account changes', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const headers = init?.headers as Record<string, string> | undefined
      if (url.includes('/me/support/chats?type=user')) {
        return response({ conversations: headers?.Authorization === 'Bearer token-a' ? [conversation] : [] })
      }
      if (url.endsWith('/me/support/chats/chat-a')) {
        return response({
          conversation,
          messages: [{
            id: 'private-a',
            sender_role: 'admin',
            message: 'Сообщение только для первого аккаунта',
            created_at: '2026-12-18T12:00:00.000Z',
          }],
        })
      }
      throw new Error('Unexpected support request: ' + url)
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<SupportChatWidget />)
    act(() => authState.listener?.(steamUser('steam-user-a', 'token-a')))
    await user.click(screen.getByRole('button', { name: 'Открыть поддержку' }))
    expect(await screen.findByText('Сообщение только для первого аккаунта')).toBeInTheDocument()

    act(() => authState.listener?.(steamUser('steam-user-b', 'token-b')))
    expect(screen.queryByText('Сообщение только для первого аккаунта')).not.toBeInTheDocument()
    expect(await screen.findByText('Чем можем помочь?')).toBeInTheDocument()
  })

  it('ignores a pending response from the previous Steam account', async () => {
    const user = userEvent.setup()
    const pendingA = deferred<Response>()
    const calls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push(url)
      const headers = init?.headers as Record<string, string> | undefined
      if (url.includes('/me/support/chats?type=user')) {
        return headers?.Authorization === 'Bearer token-a'
          ? pendingA.promise
          : response({ conversations: [] })
      }
      if (url.endsWith('/me/support/chats/chat-a')) {
        return response({
          conversation,
          messages: [{
            id: 'private-a',
            sender_role: 'admin',
            message: 'Запоздалый ответ первого аккаунта',
            created_at: '2026-12-18T12:00:00.000Z',
          }],
        })
      }
      throw new Error('Unexpected support request: ' + url)
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<SupportChatWidget />)
    act(() => authState.listener?.(steamUser('steam-user-a', 'token-a')))
    await user.click(screen.getByRole('button', { name: 'Открыть поддержку' }))
    await waitFor(() => expect(calls.some(url => url.includes('/me/support/chats?type=user'))).toBe(true))

    act(() => authState.listener?.(steamUser('steam-user-b', 'token-b')))
    expect(await screen.findByText('Чем можем помочь?')).toBeInTheDocument()
    await act(async () => {
      pendingA.resolve(response({ conversations: [conversation] }))
      await pendingA.promise
    })

    expect(screen.queryByText('Запоздалый ответ первого аккаунта')).not.toBeInTheDocument()
    expect(calls.some(url => url.endsWith('/me/support/chats/chat-a'))).toBe(false)
  })
})
