import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { Area, Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { IconAlertTriangle, IconArrowUpRight, IconBell, IconChartLine, IconCloudDownload, IconCoin, IconFilePlus, IconGift, IconMessageCircle, IconRefresh, IconServer, IconSettings, IconShieldCheck, IconShoppingCart, IconUsers } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'
import { sanitizeInputValue } from '@/lib/input-validation'
import { useSite } from '@/context/site-provider'
import { useAdminAutoRefresh } from '@/hooks/use-admin-auto-refresh'
import { useLive, type LiveKind } from '@/lib/live-sync'
import { EventRow, timeAgo, useTick } from '@/components/layout/live-status'
import { snapshotToEvents } from '@/features/activity'
import { canUseArea, type AdminRole } from '@/components/layout/nav-config'

type Overview = {
  siteId: string
  counts: Record<string, number>
  newsCount?: number
  recentActivity: { id: string; at: string | null; action: string; target: string; role: string }[]
  recentUsers?: { uid: string; name: string | null; steamId64: string; at: string | null }[]
  recentOrders?: { id: string; amount: number | null; status: string; promoCode: string | null; at: string | null }[]
  finance?: { today: { revenue: number; orders: number }; days7: { revenue: number; orders: number }; days30: { revenue: number; orders: number }; averageCheck: number; paidOrders: number; topProducts: { name: string; count: number }[]; chart: { date: string; revenue: number; orders: number }[] }
  deliveryQueue?: { id: string; product: string; status: string; error: string | null; amount: number | null }[]
  rust?: { available: boolean; online: number | null; players: unknown; slots: number | null; fps: number | null; status: string | null; lastWipeAt: string | null; nextWipeAt: string | null }
  activePromos?: { code: string; usedCount: number; maxUses: number; expiresAt: string | null }[]
  maintenanceMode?: boolean
  services?: Record<string, string>
  privateMetrics?: { live: { total: number; steam: number; guests: number }; popularPages: { path: string; views: number }[]; newIpMatches: number; anomalies1h: number }
}
type PromoDraft = { code: string; type: 'percent' | 'fixed_price'; value: string; maxUses: string }
type PublicPlayerStat = { displayName: string; kills: number | null; deaths: number | null; kd: number | null; playtimeSeconds: number | null; resourcesGathered: number | null; pvpKills: number | null }

const LIVE_KINDS: LiveKind[] = ['orders', 'support', 'messages', 'pages', 'users', 'reports']
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleString('ru-RU') : '—'
const countdown = (value: string | null | undefined) => { if (!value) return 'Нет даты'; const ms = new Date(value).getTime() - Date.now(); if (!Number.isFinite(ms)) return 'Нет даты'; if (ms <= 0) return 'Ожидается'; const days = Math.floor(ms / 86400000); const hours = Math.floor((ms % 86400000) / 3600000); const minutes = Math.floor((ms % 3600000) / 60000); return days + ' дн. ' + hours + ' ч. ' + minutes + ' мин.' }
const money = (value: number | null | undefined) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(Number(value) || 0)
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить запрос'
const statusLabel = (value: string | undefined) => value === 'online' ? 'Работает' : value === 'offline' ? 'Недоступен' : 'Нет данных'
const shortDay = (value: string) => value.slice(8, 10) + '.' + value.slice(5, 7)

function Kpi({ label, value, note, icon: Icon, tone = 'accent', to }: { label: string; value: string; note: string; icon: React.ElementType; tone?: string; to?: string }) {
  const body = <><span className={'rl-kpi-icon tone-' + tone}><Icon size={20} /></span><span className="rl-kpi-label">{label}</span><span className="rl-kpi-value">{value}</span><span className="rl-kpi-note">{note}</span></>
  return to ? <Link to={to} className={'rl-kpi is-link tone-' + tone}>{body}</Link> : <div className={'rl-kpi tone-' + tone}>{body}</div>
}

export function Dashboard() {
  const { activeSiteId } = useSite()
  const live = useLive()
  const now = useTick()
  const [data, setData] = useState<Overview | null>(null)
  const [role, setRole] = useState('moderator')
  const [error, setError] = useState('')
  const [clanCount, setClanCount] = useState<number | null>(null)
  const [clanMemberCount, setClanMemberCount] = useState<number | null>(null)
  const [playerStats, setPlayerStats] = useState<{ current: PublicPlayerStat[]; alltime: PublicPlayerStat[] } | null>(null)
  const [loading, setLoading] = useState(false)
  const [actionBusy, setActionBusy] = useState('')
  const [period, setPeriod] = useState<7 | 30>(7)
  const [promoOpen, setPromoOpen] = useState(false)
  const [promoBusy, setPromoBusy] = useState(false)
  const [promoError, setPromoError] = useState('')
  const [promo, setPromo] = useState<PromoDraft>({ code: '', type: 'percent', value: '10', maxUses: '100' })

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const [overview, me] = await Promise.all([apiFetch<Overview>('/cms/overview'), apiFetch<{ role: string }>('/cms/me')])
      const clans = me.role === 'owner' || me.role === 'admin' ? await apiFetch<{ clans: { memberCount: number }[] }>('/clans').catch(() => null) : null
      const stats = me.role === 'owner'
        ? await Promise.all([
            apiFetch<{ players: PublicPlayerStat[] }>('/public/player-stats?scope=current&sort=kills&limit=10').catch(() => null),
            apiFetch<{ players: PublicPlayerStat[] }>('/public/player-stats?scope=alltime&sort=kills&limit=10').catch(() => null),
          ])
        : null
      setData(overview); setRole(me.role)
      setClanCount(clans?.clans?.length ?? null)
      setClanMemberCount(clans?.clans?.reduce((total, clan) => total + (Number(clan.memberCount) || 0), 0) ?? null)
      setPlayerStats(stats ? { current: stats[0]?.players || [], alltime: stats[1]?.players || [] } : null)
    } catch (e) { setError(errorText(e)) } finally { setLoading(false) }
  }, [activeSiteId])

  useEffect(() => { void load() }, [load])
  // The full overview reloads every 30 s and immediately when the live feed sees a new order, chat, page, player or report.
  useAdminAutoRefresh(load, true, 30_000, LIVE_KINDS)

  const chart = useMemo(() => (data?.finance?.chart || []).slice(-period).map(point => ({ ...point, label: shortDay(point.date) })), [data, period])
  const counters = live.snapshot?.counters
  const openChats = (counters?.supportOpenUser ?? 0) + (counters?.supportOpenOrder ?? 0)
  const queueSize = data?.deliveryQueue?.length ?? 0
  const privateMetrics = data?.privateMetrics
  const privileged = role === 'owner' || role === 'admin'
  // The admin role has no access to pages/sections, SEO/settings or the Rust server section.
  const canPages = canUseArea(role as AdminRole, 'pages')
  const canSettings = canUseArea(role as AdminRole, 'seo')
  const canServer = canUseArea(role as AdminRole, 'server')
  const feed = useMemo(() => {
    const fresh = new Set(live.events.map(event => event.entity))
    const base = live.snapshot ? snapshotToEvents(live.snapshot).filter(event => !fresh.has(event.entity)) : []
    return [...live.events, ...base].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 8)
  }, [live.events, live.snapshot])
  const openSupport = (live.snapshot?.support || []).filter(chat => chat.status !== 'closed').slice(0, 4)

  const attention = [
    openChats > 0 && { to: '/support-users', text: openChats + ' ' + (openChats === 1 ? 'открытое обращение' : 'открытых обращений'), tone: 'warning' },
    (counters?.ordersPending ?? 0) > 0 && { to: '/orders', text: counters!.ordersPending + ' заказ(ов) ждут оплаты', tone: 'info' },
    queueSize > 0 && { to: '/orders', text: queueSize + ' в очереди выдачи VIP', tone: 'danger' },
    canServer && (counters?.reportsNew ?? 0) > 0 && { to: '/server', text: counters!.reportsNew + ' новых F7-репортов', tone: 'danger' },
    canSettings && data?.maintenanceMode && { to: '/settings', text: 'Включён режим техработ — сайт закрыт для игроков', tone: 'danger' },
  ].filter(Boolean) as { to: string; text: string; tone: string }[]

  const retry = async (id: string) => {
    if (actionBusy) return
    setActionBusy('retry:' + id); setError('')
    try { await apiFetch('/cms/orders/' + encodeURIComponent(id), { method: 'PATCH', body: { retryDelivery: true } }); await load() }
    catch (e) { setError(errorText(e)) }
    finally { setActionBusy('') }
  }
  const toggleMaintenance = async () => {
    if (actionBusy) return
    setActionBusy('maintenance'); setError('')
    try { await apiFetch('/cms/settings', { method: 'PATCH', body: { maintenanceMode: !data?.maintenanceMode } }); await load() }
    catch (e) { setError(errorText(e)) }
    finally { setActionBusy('') }
  }
  const exportBackup = async () => {
    if (actionBusy) return
    setActionBusy('backup'); setError('')
    try {
      const result = await apiFetch<{ backup: unknown }>('/cms/backup/export', { method: 'POST', body: {} })
      const blob = new Blob([JSON.stringify(result.backup, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob); const link = document.createElement('a')
      link.href = url; link.download = 'rustylub-backup-' + activeSiteId + '-' + new Date().toISOString().slice(0, 10) + '.json'
      link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setError(errorText(e)) }
    finally { setActionBusy('') }
  }
  const createPromo = async (event: FormEvent) => {
    event.preventDefault(); setPromoBusy(true); setPromoError('')
    try {
      await apiFetch('/cms/promos', { method: 'POST', body: { code: promo.code || undefined, type: promo.type, value: Number(promo.value), maxUses: Number(promo.maxUses) } })
      setPromoOpen(false); setPromo({ code: '', type: 'percent', value: '10', maxUses: '100' }); await load()
    } catch (e) { setPromoError(errorText(e)) } finally { setPromoBusy(false) }
  }

  const online = data?.rust?.online ?? null
  const slots = data?.rust?.slots ?? null
  const onlinePct = online !== null && slots ? Math.min(100, online / slots * 100) : 0

  return <div className="rl-dashboard">
    <div className="rl-page-head">
      <div><div className="rl-eyebrow">Центр управления · {activeSiteId}</div><h2>Дашборд</h2><p>Всё, что происходит на сайте, в магазине и на игровом сервере — в реальном времени.</p></div>
      <button className="btn btn-outline-secondary" onClick={() => { void load(); void live.refresh() }} disabled={loading}><IconRefresh size={18} className={loading ? 'icon-spin' : ''} /> Обновить</button>
    </div>
    {error && <div className="alert alert-danger" role="alert">{error}</div>}

    {attention.length > 0 && <div className="rl-attention" role="status"><span className="rl-attention-title"><IconAlertTriangle size={18} /> Требует внимания</span>{attention.map(item => <Link key={item.text} to={item.to} className={'rl-pill tone-' + item.tone}>{item.text}<IconArrowUpRight size={14} /></Link>)}</div>}

    <div className="rl-kpi-grid">
      <Kpi label="Выручка сегодня" value={money(data?.finance?.today.revenue)} note={(data?.finance?.today.orders || 0) + ' оплаченных заказов'} icon={IconCoin} to="/orders" />
      <Kpi label="За 7 дней" value={money(data?.finance?.days7.revenue)} note={(data?.finance?.days7.orders || 0) + ' заказов'} icon={IconChartLine} tone="info" />
      <Kpi label="За 30 дней" value={money(data?.finance?.days30.revenue)} note={'Средний чек ' + money(data?.finance?.averageCheck)} icon={IconShoppingCart} tone="success" />
      <Kpi label="Игроков онлайн" value={online === null ? '—' : online + (slots ? ' / ' + slots : '')} note={data?.rust?.status ? 'Сервер: ' + data.rust.status : 'Нет данных'} icon={IconServer} tone="success" to={canServer ? '/server' : undefined} />
      <Kpi label="Открытые обращения" value={String(openChats)} note={(counters?.supportOpenOrder ?? 0) + ' по заказам'} icon={IconMessageCircle} tone="warning" to="/support-users" />
      <Kpi label="Игроки на сайте" value={String(data?.counts.users ?? '—')} note={(data?.counts.activeVip ?? 0) + ' с активным VIP'} icon={IconUsers} tone="info" to="/users" />
    </div>

    <div className="rl-grid-2-1">
      <div className="rl-card">
        <div className="rl-card-head"><h3>Выручка и заказы</h3><div className="btn-group"><button className={'btn btn-sm ' + (period === 7 ? 'btn-primary' : 'btn-outline-secondary')} onClick={() => setPeriod(7)}>7 дней</button><button className={'btn btn-sm ' + (period === 30 ? 'btn-primary' : 'btn-outline-secondary')} onClick={() => setPeriod(30)}>30 дней</button></div></div>
        <div className="rl-chart-sum"><strong>{money(chart.reduce((sum, point) => sum + point.revenue, 0))}</strong><span>{chart.reduce((sum, point) => sum + point.orders, 0)} оплаченных заказов за период</span></div>
        <div className="rl-chart" role="img" aria-label="График выручки и заказов">
          <ResponsiveContainer width="100%" height={330}>
            <ComposedChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs><linearGradient id="rlRevenue" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--rl-accent)" stopOpacity={0.45} /><stop offset="100%" stopColor="var(--rl-accent)" stopOpacity={0} /></linearGradient></defs>
              <CartesianGrid stroke="var(--rl-border)" strokeDasharray="3 4" vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: 'var(--rl-muted)', fontSize: 12 }} />
              <YAxis yAxisId="rev" tickLine={false} axisLine={false} width={52} tick={{ fill: 'var(--rl-muted)', fontSize: 12 }} />
              <YAxis yAxisId="ord" orientation="right" hide allowDecimals={false} />
              <Tooltip contentStyle={{ background: 'var(--rl-surface)', border: '1px solid var(--rl-border)', borderRadius: 10, color: 'var(--rl-text)' }} formatter={(value, name) => name === 'revenue' ? [money(Number(value)), 'Выручка'] : [value, 'Заказы']} labelFormatter={label => 'День ' + label} />
              <Bar yAxisId="ord" dataKey="orders" fill="var(--rl-info)" opacity={0.35} radius={[4, 4, 0, 0]} barSize={14} />
              <Area yAxisId="rev" type="monotone" dataKey="revenue" stroke="var(--rl-accent)" strokeWidth={2.5} fill="url(#rlRevenue)" />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="rl-card">
        <div className="rl-card-head"><h3>Новое на сайте</h3><Link to="/activity" className="rl-link">Вся лента <IconArrowUpRight size={14} /></Link></div>
        <div className="rl-feed">
          {feed.map(event => <EventRow key={event.id} event={event} now={now} />)}
          {!feed.length && <div className="rl-empty">Событий пока нет.</div>}
        </div>
        <div className="rl-card-foot"><span className={'rl-live-dot ' + (live.syncing ? 'is-syncing' : '')} /> Проверка сайта каждые 15 секунд · {timeAgo(live.lastSyncAt, now)}</div>
      </div>
    </div>

    <div className="rl-grid-3">
      {canServer && <div className="rl-card">
          <div className="rl-card-head"><h3>Игровой сервер Rust</h3><span className={'badge ' + (data?.services?.rust === 'online' ? 'bg-success-lt' : 'bg-secondary-lt')}>{statusLabel(data?.services?.rust)}</span></div>
          <div className="rl-meter"><div className="rl-meter-top"><span>Онлайн</span><strong>{online ?? '—'} / {slots ?? '—'}</strong></div><div className="rl-meter-bar"><span style={{ width: onlinePct + '%' }} /></div></div>
          <dl className="rl-dl"><dt>FPS сервера</dt><dd>{data?.rust?.fps ?? '—'}</dd><dt>Последний вайп</dt><dd>{date(data?.rust?.lastWipeAt)}</dd><dt>Следующий вайп</dt><dd>{date(data?.rust?.nextWipeAt)}</dd><dt>До вайпа</dt><dd><strong>{countdown(data?.rust?.nextWipeAt)}</strong></dd></dl>
        </div>}

      <div className="rl-card">
        <div className="rl-card-head"><h3>Состояние системы</h3></div>
        <dl className="rl-dl">
          {([['Backend', data?.services?.backend || 'online'], ['База данных', data?.services?.database || data?.services?.firestore || 'unknown'], ['Steam Auth', data?.services?.steamAuth || 'unknown'], ['Игровой сервер', data?.services?.rust || 'unknown'], ['Синхронизация панели', live.status === 'ok' ? 'online' : live.status === 'error' ? 'offline' : 'unknown']] as [string, string][]).map(([name, value]) => <div key={name} className="rl-dl-row"><dt>{name}</dt><dd><span className={'badge ' + (value === 'online' ? 'bg-success-lt' : value === 'offline' ? 'bg-danger-lt' : 'bg-secondary-lt')}>{statusLabel(value)}</span></dd></div>)}
        </dl>
        {live.snapshot?.degraded?.length ? <div className="rl-note is-warning">Недоступно: {live.snapshot.degraded.join(', ')}</div> : null}
      </div>

      <div className="rl-card">
        <div className="rl-card-head"><h3>Быстрые действия</h3></div>
        <div className="rl-actions">
          {canPages && <Link to="/content" className={'btn btn-primary ' + (privileged ? '' : 'disabled')}><IconFilePlus size={18} /> Создать страницу</Link>}
          <button className="btn btn-outline-primary" disabled={!privileged} onClick={() => setPromoOpen(true)}><IconGift size={18} /> Создать промокод</button>
          <Link to="/notifications" className={'btn btn-outline-primary ' + (privileged ? '' : 'disabled')}><IconBell size={18} /> Уведомление</Link>
          {canSettings && <button className={'btn ' + (data?.maintenanceMode ? 'btn-warning' : 'btn-outline-secondary')} disabled={!privileged || !!actionBusy} onClick={() => void toggleMaintenance()}><IconSettings size={18} /> Техработы: {data?.maintenanceMode ? 'вкл' : 'выкл'}</button>}
          {canSettings && <button className="btn btn-outline-secondary" disabled={!privileged || !!actionBusy} onClick={() => void exportBackup()}><IconCloudDownload size={18} /> Бэкап</button>}
        </div>
      </div>
    </div>

    <div className="rl-grid-2">
      <div className="rl-card">
        <div className="rl-card-head"><h3>Открытые обращения</h3><Link to="/support-users" className="rl-link">Все чаты <IconArrowUpRight size={14} /></Link></div>
        <div className="rl-list">
          {openSupport.map(chat => <Link key={chat.id} to={chat.type === 'order' ? '/support-orders' : '/support-users'} className="rl-list-row"><span className="rl-list-main"><strong>{chat.subject || 'Без темы'}</strong><small>{chat.type === 'order' ? 'По заказу' : 'Обращение игрока'} · {timeAgo(chat.lastMessageAt || chat.at, now)}</small></span><span className={'badge ' + (chat.status === 'waiting_user' ? 'bg-secondary-lt' : 'bg-warning-lt')}>{chat.status === 'waiting_user' ? 'ждём игрока' : chat.status === 'in_review' ? 'в работе' : 'новое'}</span></Link>)}
          {!openSupport.length && <div className="rl-empty">Открытых обращений нет.</div>}
        </div>
      </div>
      <div className="rl-card">
        <div className="rl-card-head"><h3>Очередь выдачи VIP</h3><span className={'badge ' + (queueSize ? 'bg-warning-lt' : 'bg-success-lt')}>{queueSize ? queueSize + ' задач' : 'пусто'}</span></div>
        <div className="rl-list">
          {(data?.deliveryQueue || []).map(item => <div key={item.id} className="rl-list-row"><span className="rl-list-main"><strong>{item.product}</strong><small className="font-monospace">#{item.id.slice(0, 10)} · {item.error ? 'Ошибка выдачи' : 'Ожидает выдачи'}</small></span><button className="btn btn-sm btn-outline-primary" disabled={!privileged || !!actionBusy} onClick={() => void retry(item.id)}>{actionBusy === 'retry:' + item.id ? 'Повтор…' : 'Повторить'}</button></div>)}
          {!queueSize && <div className="rl-empty">Все выдачи завершены.</div>}
        </div>
      </div>
    </div>

    <div className="rl-grid-3">
      <div className="rl-card">
        <div className="rl-card-head"><h3>Последние заказы</h3><Link to="/orders" className="rl-link">Все <IconArrowUpRight size={14} /></Link></div>
        <div className="rl-list">
          {(data?.recentOrders || []).map(order => <Link key={order.id} to="/orders" className="rl-list-row"><span className="rl-list-main"><strong className="font-monospace">#{order.id.slice(0, 10)}</strong><small>{order.status || 'Без статуса'} · {timeAgo(order.at, now)}{order.promoCode ? ' · ' + order.promoCode : ''}</small></span><strong>{order.amount === null ? '—' : money(order.amount)}</strong></Link>)}
          {!data?.recentOrders?.length && <div className="rl-empty">Заказов пока нет.</div>}
        </div>
      </div>
      <div className="rl-card">
        <div className="rl-card-head"><h3>Топ товаров</h3></div>
        <div className="rl-bars">
          {(data?.finance?.topProducts || []).map(item => { const max = Math.max(1, ...(data?.finance?.topProducts || []).map(product => product.count)); return <div key={item.name} className="rl-bar-row"><span>{item.name}</span><strong>{item.count}</strong><i style={{ width: item.count / max * 100 + '%' }} /></div> })}
          {!data?.finance?.topProducts?.length && <div className="rl-empty">Пока нет оплаченных продаж.</div>}
        </div>
        <div className="rl-card-head mt-3"><h3>Активные промокоды</h3><Link to="/promos" className="rl-link">Все <IconArrowUpRight size={14} /></Link></div>
        <div className="rl-bars">
          {(data?.activePromos || []).slice(0, 4).map(item => <div key={item.code} className="rl-bar-row"><span><code>{item.code}</code></span><strong>{item.usedCount} / {item.maxUses || '∞'}</strong><i style={{ width: (item.maxUses ? Math.min(100, item.usedCount / item.maxUses * 100) : 0) + '%' }} /></div>)}
          {!data?.activePromos?.length && <div className="rl-empty">Активных промокодов нет.</div>}
        </div>
      </div>
      <div className="rl-card">
        <div className="rl-card-head"><h3>Сайт и сообщество</h3></div>
        <div className="rl-mini-grid">
          {([['Страниц', data?.counts.pages], ['Опубликовано', data?.counts.publishedPages], ['Черновики', data?.counts.drafts], ['Новости', data?.newsCount], ['Игроков', data?.counts.users], ['Заблокировано', data?.counts.banned], ['Активный VIP', data?.counts.activeVip], ['Промокодов', data?.counts.promos], ...(privileged ? [['Кланов', clanCount], ['В кланах', clanMemberCount]] : [])] as [string, number | null | undefined][]).map(([label, value]) => <div key={label} className="rl-mini"><strong>{value ?? '—'}</strong><span>{label}</span></div>)}
        </div>
        <div className="rl-card-head mt-3"><h3>Новые игроки</h3><Link to="/users" className="rl-link">Все <IconArrowUpRight size={14} /></Link></div>
        <div className="rl-list">
          {(data?.recentUsers || []).slice(0, 4).map(user => <div key={user.uid} className="rl-list-row"><span className="rl-list-main"><strong>{user.name || 'Без имени'}</strong><small className="font-monospace">{user.steamId64}</small></span><small>{timeAgo(user.at, now)}</small></div>)}
          {!data?.recentUsers?.length && <div className="rl-empty">Новых игроков пока нет.</div>}
        </div>
      </div>
    </div>

    <div className="rl-card">
      <div className="rl-card-head"><h3>Последние действия администраторов</h3><Link to="/audit" className="rl-link">Журнал <IconArrowUpRight size={14} /></Link></div>
      <div className="rl-list is-columns">
        {(data?.recentActivity || []).slice(0, 6).map(item => <div key={item.id} className="rl-list-row"><span className="rl-list-main"><strong>{item.action}</strong><small className="text-break">{item.target}</small></span><small>{item.role} · {timeAgo(item.at, now)}</small></div>)}
        {!data?.recentActivity?.length && <div className="rl-empty">Записей пока нет.</div>}
      </div>
    </div>

    {role === 'owner' && <div className="rl-card">
      <div className="rl-card-head"><h3>Статистика игроков</h3><span className="text-secondary small">Текущий вайп и всё время · с учётом согласия игроков</span></div>
      <div className="row g-4">
        {([['Текущий вайп', playerStats?.current || [], 'current'], ['За всё время', playerStats?.alltime || [], 'alltime']] as [string, PublicPlayerStat[], string][]).map(([heading, players, scope]) => <div className="col-12 col-xl-6" key={scope}>
          <h4 className="h5">{heading}</h4><div className="table-responsive"><table className="table table-sm table-vcenter"><thead><tr><th>Игрок</th><th>K</th><th>D</th><th>K/D</th><th>Часы</th><th>Ресурсы</th><th>PvP</th></tr></thead><tbody>
            {players.map((player, index) => <tr key={scope + '-' + index}><td className="text-truncate" style={{ maxWidth: 150 }}>{index + 1}. {player.displayName === '__anonymous__' ? 'Анонимный игрок' : player.displayName}</td><td>{player.kills ?? '—'}</td><td>{player.deaths ?? '—'}</td><td>{player.kd ?? '—'}</td><td>{player.playtimeSeconds == null ? '—' : Math.floor(player.playtimeSeconds / 3600)}</td><td>{player.resourcesGathered == null ? '—' : player.resourcesGathered.toLocaleString('ru-RU')}</td><td>{player.pvpKills ?? '—'}</td></tr>)}
            {!players.length && <tr><td colSpan={7} className="text-secondary small">Нет опубликованных данных.</td></tr>}
          </tbody></table></div>
        </div>)}
      </div>
    </div>}

    {privileged && <div className="rl-card is-danger">
      <div className="rl-card-head"><h3><IconShieldCheck size={19} className="me-2" />Посетители, IP и антифрод</h3><span className="badge bg-danger-lt">Только owner / admin</span></div>
      <div className="rl-kpi-grid is-compact">
        <div className="rl-kpi"><span className="rl-kpi-label">Сейчас на сайте</span><span className="rl-kpi-value">{privateMetrics?.live.total ?? '—'}</span><span className="rl-kpi-note">за последние 5 минут</span></div>
        <div className="rl-kpi"><span className="rl-kpi-label">Авторизованы через Steam</span><span className="rl-kpi-value">{privateMetrics?.live.steam ?? '—'}</span></div>
        <div className="rl-kpi"><span className="rl-kpi-label">Гости</span><span className="rl-kpi-value">{privateMetrics?.live.guests ?? '—'}</span></div>
        <div className="rl-kpi tone-danger"><span className="rl-kpi-label">Совпадения IP</span><span className="rl-kpi-value">{privateMetrics?.newIpMatches ?? '—'}</span><span className="rl-kpi-note">аномалий 403/404 за час: {privateMetrics?.anomalies1h ?? '—'}</span></div>
      </div>
      <div className="row g-3 mt-1"><div className="col-md-7"><h4 className="h5">Популярные страницы за 24 часа</h4>{privateMetrics?.popularPages?.map(row => <div className="d-flex justify-content-between border-bottom py-2" key={row.path}><span>{row.path}</span><strong>{row.views}</strong></div>)}{!privateMetrics?.popularPages?.length && <div className="text-secondary">Нет данных.</div>}</div><div className="col-md-5 d-flex flex-wrap align-content-start gap-2"><a className="btn btn-sm btn-outline-danger" href="/admin-v2/private-logs?onlyMatches=true">Мониторинг IP</a><a className="btn btn-sm btn-outline-secondary" href="/admin-v2/private-logs?restrictedOnly=true">Проверить аномалии</a></div></div>
    </div>}

    {promoOpen && <div className="modal modal-blur fade show d-block" role="dialog" aria-modal="true" aria-label="Создать промокод"><div className="modal-dialog modal-dialog-centered"><form className="modal-content" onSubmit={createPromo}><div className="modal-header"><h3 className="modal-title">Быстрое создание промокода</h3><button type="button" className="btn-close" onClick={() => setPromoOpen(false)} aria-label="Закрыть" /></div><div className="modal-body">
      {promoError && <div className="alert alert-danger">{promoError}</div>}
      <label className="form-label">Код (пусто — сгенерировать)</label><input className="form-control mb-3" value={promo.code} onChange={e => setPromo({ ...promo, code: sanitizeInputValue(e.target.value, 'code') })} maxLength={32} />
      <label className="form-label">Тип скидки</label><select className="form-select mb-3" value={promo.type} onChange={e => setPromo({ ...promo, type: e.target.value as PromoDraft['type'] })}><option value="percent">Процент</option><option value="fixed_price">Фиксированная цена</option></select>
      <label className="form-label">Значение</label><input className="form-control mb-3" type="number" min="1" value={promo.value} onChange={e => setPromo({ ...promo, value: e.target.value })} required />
      <label className="form-label">Лимит активаций</label><input className="form-control" type="number" min="1" value={promo.maxUses} onChange={e => setPromo({ ...promo, maxUses: e.target.value })} required />
    </div><div className="modal-footer"><button type="button" className="btn btn-link" onClick={() => setPromoOpen(false)}>Отмена</button><button className="btn btn-primary" type="submit" disabled={promoBusy}>{promoBusy ? 'Создание…' : 'Создать промокод'}</button></div></form></div></div>}
  </div>
}
