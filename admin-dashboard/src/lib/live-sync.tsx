import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { useSite } from '@/context/site-provider'

/** How often the panel asks the backend what changed on the site. Must stay <= 30 s. */
export const LIVE_POLL_MS = 15_000

export type LiveKind = 'orders' | 'support' | 'messages' | 'pages' | 'users' | 'reports'
export type LiveTone = 'success' | 'warning' | 'info' | 'danger'

export type LiveSnapshot = {
  serverTime: string
  siteId: string
  degraded: string[]
  counters: { supportOpenUser: number; supportOpenOrder: number; ordersPending: number; reportsNew: number; pagesTotal: number; pagesPublished: number }
  orders: { id: string; status: string; amount: number | null; currency: string; product: string; at: string | null; updatedAt: string | null }[]
  support: { id: string; type: 'user' | 'order'; subject: string; status: string; orderId: string | null; at: string | null; lastMessageAt: string | null }[]
  messages: { id: string; conversationId: string; preview: string; at: string | null }[]
  pages: { id: string; slug: string; title: string; status: string; at: string | null; updatedAt: string | null }[]
  users: { id: string; name: string; steamId64: string | null; at: string | null }[]
  reports: { id: string; status: string; steamId64: string | null; at: string | null }[]
}

export type LiveEvent = { id: string; entity: string; kind: LiveKind; tone: LiveTone; title: string; detail: string; at: string; href: string }

type Versions = Record<LiveKind, number>
type LiveContextValue = {
  snapshot: LiveSnapshot | null
  status: 'loading' | 'ok' | 'error'
  lastSyncAt: number | null
  syncing: boolean
  events: LiveEvent[]
  unread: number
  versions: Versions
  markAllRead: () => void
  refresh: () => Promise<void>
}

const KINDS: LiveKind[] = ['orders', 'support', 'messages', 'pages', 'users', 'reports']
const emptyVersions = (): Versions => ({ orders: 0, support: 0, messages: 0, pages: 0, users: 0, reports: 0 })
const IDLE: LiveContextValue = { snapshot: null, status: 'loading', lastSyncAt: null, syncing: false, events: [], unread: 0, versions: emptyVersions(), markAllRead: () => {}, refresh: async () => {} }
const LiveContext = createContext<LiveContextValue | null>(null)
const money = (amount: number | null, currency: string) => amount == null ? '' : new Intl.NumberFormat('ru-RU', { style: 'currency', currency: currency || 'RUB', maximumFractionDigits: 0 }).format(amount)

const ORDER_STATUS: Record<string, string> = { paid: 'оплачен', pending: 'ожидает оплаты', creating: 'создаётся', cancelled: 'отменён', canceled: 'отменён', expired: 'истёк', failed: 'ошибка оплаты', refunded: 'возвращён' }
export const orderStatusLabel = (status: string) => ORDER_STATUS[status] || status || 'без статуса'

/** Compares two consecutive snapshots and returns the human-readable events between them. */
export function diffSnapshots(previous: LiveSnapshot, next: LiveSnapshot): { events: LiveEvent[]; changed: Set<LiveKind> } {
  const events: LiveEvent[] = []
  const changed = new Set<LiveKind>()
  const now = next.serverTime
  const push = (event: Omit<LiveEvent, 'at' | 'entity'> & { at?: string | null; entity: string }) => { events.push({ ...event, at: event.at || now }); changed.add(event.kind) }

  const oldOrders = new Map(previous.orders.map(order => [order.id, order]))
  for (const order of next.orders) {
    const before = oldOrders.get(order.id)
    if (!before) push({ entity: 'order:' + order.id, id: 'order-new-' + order.id, kind: 'orders', tone: order.status === 'paid' ? 'success' : 'info', title: 'Новый заказ', detail: [order.product, money(order.amount, order.currency)].filter(Boolean).join(' · '), at: order.at, href: '/orders' })
    else if (before.status !== order.status) push({ entity: 'order:' + order.id, id: 'order-status-' + order.id + '-' + order.status, kind: 'orders', tone: order.status === 'paid' ? 'success' : order.status === 'failed' ? 'danger' : 'info', title: 'Заказ ' + orderStatusLabel(order.status), detail: [order.product, money(order.amount, order.currency)].filter(Boolean).join(' · '), at: order.updatedAt, href: '/orders' })
  }

  const oldChats = new Map(previous.support.map(chat => [chat.id, chat]))
  for (const chat of next.support) {
    const before = oldChats.get(chat.id)
    const href = chat.type === 'order' ? '/support-orders' : '/support-users'
    if (!before) push({ entity: 'chat:' + chat.id, id: 'chat-new-' + chat.id, kind: 'support', tone: 'warning', title: chat.type === 'order' ? 'Новое обращение по заказу' : 'Новое обращение', detail: chat.subject || 'Без темы', at: chat.at, href })
    else if (before.status !== chat.status && chat.status === 'open') push({ entity: 'chat:' + chat.id, id: 'chat-reopen-' + chat.id + '-' + chat.lastMessageAt, kind: 'support', tone: 'warning', title: 'Обращение снова открыто', detail: chat.subject || 'Без темы', at: chat.lastMessageAt, href })
    else if (before.lastMessageAt !== chat.lastMessageAt) changed.add('support')
  }
  const knownMessages = new Set(previous.messages.map(message => message.id))
  const chatById = new Map(next.support.map(chat => [chat.id, chat]))
  for (const message of next.messages) {
    if (knownMessages.has(message.id)) continue
    const chat = chatById.get(message.conversationId)
    push({ entity: 'message:' + message.id, id: 'message-' + message.id, kind: 'messages', tone: 'info', title: 'Новое сообщение от игрока', detail: message.preview || 'Вложение', at: message.at, href: chat?.type === 'order' ? '/support-orders' : '/support-users' })
    changed.add('support')
  }

  const oldPages = new Map(previous.pages.map(page => [page.id, page]))
  for (const page of next.pages) {
    const before = oldPages.get(page.id)
    if (!before) push({ entity: 'page:' + page.id, id: 'page-new-' + page.id, kind: 'pages', tone: 'info', title: 'Новая страница на сайте', detail: page.title + ' · /' + page.slug, at: page.at, href: '/content' })
    else if (before.updatedAt !== page.updatedAt || before.status !== page.status) push({ entity: 'page:' + page.id, id: 'page-upd-' + page.id + '-' + page.updatedAt, kind: 'pages', tone: page.status === 'published' ? 'success' : 'info', title: before.status !== page.status ? (page.status === 'published' ? 'Страница опубликована' : 'Страница снята с публикации') : 'Страница обновлена', detail: page.title + ' · /' + page.slug, at: page.updatedAt, href: '/content' })
  }

  const knownUsers = new Set(previous.users.map(user => user.id))
  for (const user of next.users) if (!knownUsers.has(user.id)) push({ entity: 'user:' + user.id, id: 'user-' + user.id, kind: 'users', tone: 'info', title: 'Новый игрок на сайте', detail: user.name, at: user.at, href: '/users' })

  const knownReports = new Set(previous.reports.map(report => report.id))
  for (const report of next.reports) if (!knownReports.has(report.id)) push({ entity: 'report:' + report.id, id: 'report-' + report.id, kind: 'reports', tone: 'danger', title: 'Новый F7-репорт', detail: report.steamId64 || 'Игрок не указан', at: report.at, href: '/server' })

  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return { events, changed }
}

export function LiveSyncProvider({ children, muted = [] }: { children: React.ReactNode; muted?: LiveKind[] }) {
  const { activeSiteId } = useSite()
  const queryClient = useQueryClient()
  const [events, setEvents] = useState<LiveEvent[]>([])
  const [unread, setUnread] = useState(0)
  const [versions, setVersions] = useState<Versions>(emptyVersions)
  const previousRef = useRef<LiveSnapshot | null>(null)
  const handledRef = useRef(0)
  const mutedRef = useRef(muted)
  useEffect(() => { mutedRef.current = muted }, [muted])
  const hideReports = muted.includes('reports')

  const query = useQuery({
    queryKey: ['live-snapshot', activeSiteId],
    queryFn: () => apiFetch<LiveSnapshot>('/cms/live', { timeoutMs: 12_000 }),
    refetchInterval: LIVE_POLL_MS,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    staleTime: 0,
    retry: 1,
  })

  useEffect(() => {
    const snapshot = query.data
    if (!snapshot || query.dataUpdatedAt === handledRef.current) return
    handledRef.current = query.dataUpdatedAt
    const previous = previousRef.current
    previousRef.current = snapshot
    if (!previous) return // The first snapshot is the baseline, not news.
    const diff = diffSnapshots(previous, snapshot)
    const fresh = diff.events.filter(event => !mutedRef.current.includes(event.kind))
    const changed = new Set([...diff.changed].filter(kind => !mutedRef.current.includes(kind)))
    if (!changed.size) return
    setVersions(current => { const next = { ...current }; for (const kind of changed) next[kind] += 1; return next })
    if (!fresh.length) return
    setEvents(current => [...fresh, ...current].slice(0, 100))
    setUnread(current => current + fresh.length)
    const show = fresh.slice(0, 3)
    for (const event of show) {
      const open = { label: 'Открыть', onClick: () => window.location.assign('/admin-v2' + event.href) }
      const options = { description: event.detail, action: open, duration: 8000 }
      if (event.tone === 'success') toast.success(event.title, options)
      else if (event.tone === 'danger') toast.error(event.title, options)
      else if (event.tone === 'warning') toast.warning(event.title, options)
      else toast.info(event.title, options)
    }
    if (fresh.length > show.length) toast.info('Ещё ' + (fresh.length - show.length) + ' новых событий', { description: 'Смотри «Ленту активности»', duration: 6000 })
  }, [query.data, query.dataUpdatedAt])

  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, '')
    document.title = unread > 0 ? '(' + unread + ') ' + base : base
    return () => { document.title = base }
  }, [unread])

  const refresh = useCallback(async () => { await queryClient.refetchQueries({ queryKey: ['live-snapshot', activeSiteId] }) }, [queryClient, activeSiteId])
  const markAllRead = useCallback(() => setUnread(0), [])

  const value = useMemo<LiveContextValue>(() => ({
    snapshot: query.data && hideReports ? { ...query.data, reports: [], counters: { ...query.data.counters, reportsNew: 0 } } : query.data ?? null,
    status: query.data ? (query.isError ? 'error' : 'ok') : query.isError ? 'error' : 'loading',
    lastSyncAt: query.dataUpdatedAt || null,
    syncing: query.isFetching,
    events, unread, versions, markAllRead, refresh,
  }), [query.data, hideReports, query.isError, query.dataUpdatedAt, query.isFetching, events, unread, versions, markAllRead, refresh])

  return <LiveContext value={value}>{children}</LiveContext>
}

/** Outside the provider (isolated components, tests) the hook returns an idle, never-changing state. */
// eslint-disable-next-line react-refresh/only-export-components
export function useLive() { return useContext(LiveContext) ?? IDLE }

/** Runs `refresh` right after the backend reports a change in any of `kinds` (without waiting for the next poll). */
// eslint-disable-next-line react-refresh/only-export-components
export function useLiveRefresh(kinds: LiveKind[], refresh: () => unknown, enabled = true) {
  const live = useLive()
  const refreshRef = useRef(refresh)
  const seen = useRef<number | null>(null)
  useEffect(() => { refreshRef.current = refresh }, [refresh])
  const signature = kinds.reduce((sum, kind) => sum + live.versions[kind], 0)
  useEffect(() => {
    if (!enabled) return
    if (seen.current === null) { seen.current = signature; return }
    if (seen.current === signature) return
    seen.current = signature
    void Promise.resolve(refreshRef.current()).catch(() => {})
  }, [signature, enabled])
}

// eslint-disable-next-line react-refresh/only-export-components
export const ALL_LIVE_KINDS = KINDS
