import { useMemo, useState } from 'react'
import { IconBell, IconFileText, IconFlag, IconMessageCircle, IconRefresh, IconShoppingCart, IconUserPlus } from '@tabler/icons-react'
import { EventRow, timeAgo, useTick } from '@/components/layout/live-status'
import { orderStatusLabel, useLive, type LiveEvent, type LiveKind, type LiveSnapshot } from '@/lib/live-sync'

const FILTERS: { key: 'all' | LiveKind; label: string; icon: React.ElementType }[] = [
  { key: 'all', label: 'Все', icon: IconBell },
  { key: 'orders', label: 'Заказы', icon: IconShoppingCart },
  { key: 'support', label: 'Обращения', icon: IconMessageCircle },
  { key: 'messages', label: 'Сообщения', icon: IconMessageCircle },
  { key: 'pages', label: 'Страницы', icon: IconFileText },
  { key: 'users', label: 'Игроки', icon: IconUserPlus },
  { key: 'reports', label: 'F7-репорты', icon: IconFlag },
]
const money = (amount: number | null, currency: string) => amount == null ? '' : new Intl.NumberFormat('ru-RU', { style: 'currency', currency: currency || 'RUB', maximumFractionDigits: 0 }).format(amount)

/** Turns the latest backend snapshot into a timeline so the feed is useful right after opening the panel. */
export function snapshotToEvents(snapshot: LiveSnapshot): LiveEvent[] {
  const events: LiveEvent[] = []
  for (const order of snapshot.orders) events.push({ id: 'o-' + order.id, entity: 'order:' + order.id, kind: 'orders', tone: order.status === 'paid' ? 'success' : order.status === 'failed' ? 'danger' : 'info', title: 'Заказ · ' + orderStatusLabel(order.status), detail: [order.product, money(order.amount, order.currency)].filter(Boolean).join(' · '), at: order.updatedAt || order.at || snapshot.serverTime, href: '/orders' })
  for (const chat of snapshot.support) events.push({ id: 'c-' + chat.id, entity: 'chat:' + chat.id, kind: 'support', tone: chat.status === 'closed' ? 'info' : 'warning', title: (chat.type === 'order' ? 'Обращение по заказу' : 'Обращение') + (chat.status === 'closed' ? ' · закрыто' : ' · открыто'), detail: chat.subject || 'Без темы', at: chat.lastMessageAt || chat.at || snapshot.serverTime, href: chat.type === 'order' ? '/support-orders' : '/support-users' })
  for (const message of snapshot.messages) events.push({ id: 'm-' + message.id, entity: 'message:' + message.id, kind: 'messages', tone: 'info', title: 'Сообщение от игрока', detail: message.preview, at: message.at || snapshot.serverTime, href: '/support-users' })
  for (const page of snapshot.pages) events.push({ id: 'p-' + page.id, entity: 'page:' + page.id, kind: 'pages', tone: page.status === 'published' ? 'success' : 'info', title: 'Страница · ' + (page.status === 'published' ? 'опубликована' : 'черновик'), detail: page.title + ' · /' + page.slug, at: page.updatedAt || page.at || snapshot.serverTime, href: '/content' })
  for (const user of snapshot.users) events.push({ id: 'u-' + user.id, entity: 'user:' + user.id, kind: 'users', tone: 'info', title: 'Игрок зарегистрирован', detail: user.name, at: user.at || snapshot.serverTime, href: '/users' })
  for (const report of snapshot.reports) events.push({ id: 'r-' + report.id, entity: 'report:' + report.id, kind: 'reports', tone: report.status === 'new' ? 'danger' : 'info', title: 'F7-репорт · ' + report.status, detail: report.steamId64 || 'Игрок не указан', at: report.at || snapshot.serverTime, href: '/server' })
  return events
}

export function ActivityPage() {
  const { snapshot, events, status, lastSyncAt, refresh, syncing } = useLive()
  const [filter, setFilter] = useState<'all' | LiveKind>('all')
  const now = useTick()
  const feed = useMemo(() => {
    const fresh = new Set(events.map(event => event.entity))
    const base = snapshot ? snapshotToEvents(snapshot) : []
    return [...events.map(event => ({ event, fresh: true })), ...base.filter(event => !fresh.has(event.entity)).map(event => ({ event, fresh: false }))]
      .filter(item => filter === 'all' || item.event.kind === filter)
      .sort((a, b) => Date.parse(b.event.at) - Date.parse(a.event.at))
  }, [events, snapshot, filter])
  const counters = snapshot?.counters

  return <div className="rl-dashboard">
    <div className="rl-page-head">
      <div><div className="rl-eyebrow">Живая синхронизация</div><h2>Лента активности</h2><p>Каждое обращение, заказ, новая страница и регистрация на сайте появляются здесь автоматически — панель опрашивает сайт каждые 15 секунд.</p></div>
      <button className="btn btn-outline-secondary" onClick={() => void refresh()} disabled={syncing}><IconRefresh size={18} className={syncing ? 'icon-spin' : ''} /> Обновить сейчас</button>
    </div>
    {status === 'error' && <div className="alert alert-danger">Не удалось получить данные с сайта. Повторная попытка выполняется автоматически.</div>}
    {snapshot?.degraded?.length ? <div className="alert alert-warning">Часть источников временно недоступна: {snapshot.degraded.join(', ')}. Остальные данные актуальны.</div> : null}
    <div className="rl-kpi-row">
      {[
        ['Открытые обращения', (counters?.supportOpenUser ?? 0) + (counters?.supportOpenOrder ?? 0), 'warning'],
        ['Заказы в ожидании', counters?.ordersPending ?? 0, 'info'],
        ['Новые F7-репорты', counters?.reportsNew ?? 0, 'danger'],
        ['Страниц опубликовано', (counters?.pagesPublished ?? 0) + ' / ' + (counters?.pagesTotal ?? 0), 'success'],
      ].map(([label, value, tone]) => <div className={'rl-kpi tone-' + tone} key={String(label)}><span className="rl-kpi-label">{String(label)}</span><span className="rl-kpi-value">{String(value)}</span></div>)}
    </div>
    <div className="rl-card">
      <div className="rl-card-head"><h3>События</h3><span className="text-secondary small">Последняя проверка: {timeAgo(lastSyncAt, now)}</span></div>
      <div className="rl-chips">{FILTERS.map(item => <button key={item.key} type="button" className={'rl-chip ' + (filter === item.key ? 'is-active' : '')} onClick={() => setFilter(item.key)}><item.icon size={15} />{item.label}</button>)}</div>
      <div className="rl-feed">
        {feed.map(({ event, fresh }) => <div key={event.id} className={fresh ? 'rl-feed-fresh' : ''}><EventRow event={event} now={now} /></div>)}
        {!feed.length && <div className="rl-empty">{status === 'loading' ? 'Загружаем события…' : 'Пока нет событий в этой категории.'}</div>}
      </div>
    </div>
  </div>
}
