import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { IconArrowUpRight, IconBell, IconChartLine, IconCloudDownload, IconCoin, IconFilePlus, IconGift, IconMessageCircle, IconRefresh, IconServer, IconSettings, IconShieldCheck, IconShoppingCart } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'
import { sanitizeInputValue } from '@/lib/input-validation'
import { useSite } from '@/context/site-provider'
import { useAdminAutoRefresh } from '@/hooks/use-admin-auto-refresh'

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
type SupportSummary = { id: string; subject: string; status: string; last_message_at: string | null; order_id: string | null; customer?: { display_name: string | null; steam_id64: string | null } | null }
type PublicPlayerStat = { displayName: string; kills: number | null; deaths: number | null; kd: number | null; playtimeSeconds: number | null; resourcesGathered: number | null; pvpKills: number | null }
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleString('ru-RU') : '—'
const countdown = (value: string | null | undefined) => { if (!value) return 'Нет даты'; const ms = new Date(value).getTime() - Date.now(); if (!Number.isFinite(ms)) return 'Нет даты'; if (ms <= 0) return 'Ожидается'; const days = Math.floor(ms / 86400000); const hours = Math.floor((ms % 86400000) / 3600000); const minutes = Math.floor((ms % 3600000) / 60000); return days + ' дн. ' + hours + ' ч. ' + minutes + ' мин.' }
const money = (value: number | null | undefined) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(Number(value) || 0)
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить запрос'
const go = (path: string) => window.location.assign('/admin-v2' + path)
const statusLabel = (value: string | undefined) => value === 'online' ? 'Работает' : value === 'offline' ? 'Недоступен' : 'Нет данных'

export function Dashboard() {
  const { activeSiteId } = useSite()
  const [data, setData] = useState<Overview | null>(null)
  const [role, setRole] = useState('moderator')
  const [error, setError] = useState('')
  const [openSupportCount, setOpenSupportCount] = useState<number | null>(null)
  const [openOrderSupportCount, setOpenOrderSupportCount] = useState<number | null>(null)
  const [recentSupport, setRecentSupport] = useState<SupportSummary[]>([])
  const [recentOrderSupport, setRecentOrderSupport] = useState<SupportSummary[]>([])
  const [newF7Count, setNewF7Count] = useState<number | null>(null)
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
      const [overview, me, reports] = await Promise.all([
        apiFetch<Overview>('/cms/overview'),
        apiFetch<{ role: string }>('/cms/me'),
        apiFetch<{ newCount: number }>('/cms/rust/f7-reports').catch(() => null),
      ])
      const clans = me.role === 'owner' || me.role === 'admin'
        ? await apiFetch<{ clans: { memberCount: number }[] }>('/clans').catch(() => null)
        : null
      const stats = me.role === 'owner'
        ? await Promise.all([
            apiFetch<{ players: PublicPlayerStat[] }>('/public/player-stats?scope=current&sort=kills&limit=10').catch(() => null),
            apiFetch<{ players: PublicPlayerStat[] }>('/public/player-stats?scope=alltime&sort=kills&limit=10').catch(() => null),
          ])
        : null
      setData(overview); setRole(me.role)
      setNewF7Count(reports?.newCount ?? null)
      setClanCount(clans?.clans?.length ?? null)
      setClanMemberCount(clans?.clans?.reduce((total, clan) => total + (Number(clan.memberCount) || 0), 0) ?? null)
      setPlayerStats(stats ? { current: stats[0]?.players || [], alltime: stats[1]?.players || [] } : null)
    } catch (e) { setError(errorText(e)) } finally { setLoading(false) }
  }, [activeSiteId])

  useEffect(() => { void load() }, [load])
  useAdminAutoRefresh(load)
  const loadSupport = useCallback(async () => {
    const [support, orderSupport] = await Promise.all([
      apiFetch<{ conversations: SupportSummary[] }>('/cms/support/chats?type=user&status=open&limit=5').catch(() => null),
      apiFetch<{ conversations: SupportSummary[] }>('/cms/support/chats?type=order&status=open&limit=5').catch(() => null),
    ])
    setOpenSupportCount(support?.conversations?.length ?? null)
    setOpenOrderSupportCount(orderSupport?.conversations?.length ?? null)
    setRecentSupport((support?.conversations || []).slice(0, 3))
    setRecentOrderSupport((orderSupport?.conversations || []).slice(0, 3))
  }, [activeSiteId])
  useEffect(() => { void loadSupport() }, [loadSupport])
  useAdminAutoRefresh(loadSupport,true,5000)

  const chart = useMemo(() => (data?.finance?.chart || []).slice(-period), [data, period])
  const maxRevenue = Math.max(1, ...chart.map(point => point.revenue))
  const chartPoints = chart.map((point, index) => {
    const x = chart.length <= 1 ? 50 : index / (chart.length - 1) * 100
    const y = 94 - point.revenue / maxRevenue * 84
    return x + ',' + y
  }).join(' ')
  const privateMetrics = data?.privateMetrics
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
  const privileged = role === 'owner' || role === 'admin'

  return <div className="rl-dashboard">
    <div className="page-header mb-3"><div className="row align-items-center"><div className="col"><div className="page-pretitle">Операционный центр / {activeSiteId}</div><h2 className="page-title">Дашборд</h2><div className="text-secondary">Состояние сайта, магазина и игрового сервера.</div></div><div className="col-auto"><button className="btn btn-outline-secondary" onClick={() => void load()} disabled={loading}><IconRefresh size={18} className={loading ? 'icon-spin' : ''}/> Обновить</button></div></div></div>
    {error && <div className="alert alert-danger" role="alert">{error}</div>}

    <div className="row row-cards mb-3">
      <div className="col-12 col-xl-7"><div className="card h-100"><div className="card-header"><h3 className="card-title">Быстрые действия</h3></div><div className="card-body"><div className="d-flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={!privileged} onClick={() => go('/content')}><IconFilePlus size={18}/> Создать страницу</button>
        <button className="btn btn-outline-primary" disabled={!privileged} onClick={() => setPromoOpen(true)}><IconGift size={18}/> Создать промокод</button>
        <button className="btn btn-outline-primary" disabled={!privileged} onClick={() => go('/notifications')}><IconBell size={18}/> Уведомление сайта</button>
        <button className="btn btn-outline-primary" onClick={() => go('/support-users')}><IconMessageCircle size={18}/> Чаты пользователей {openSupportCount !== null && <span className="badge bg-danger-lt ms-1">{openSupportCount}</span>}</button>
        <button className="btn btn-outline-primary" onClick={() => go('/support-orders')}><IconMessageCircle size={18}/> Чаты заказов {openOrderSupportCount !== null && <span className="badge bg-danger-lt ms-1">{openOrderSupportCount}</span>}</button>
        <button className="btn btn-outline-primary" onClick={() => go('/orders')}><IconShoppingCart size={18}/> Заказы</button>
        <button className={'btn ' + (data?.maintenanceMode ? 'btn-warning' : 'btn-outline-secondary')} disabled={!privileged || !!actionBusy} onClick={() => void toggleMaintenance()}><IconSettings size={18}/> Техработы: {data?.maintenanceMode ? 'Включены' : 'Выключены'}</button>
        <button className="btn btn-outline-secondary" disabled={!privileged || !!actionBusy} onClick={() => void exportBackup()}><IconCloudDownload size={18}/> Скачать бэкап</button>
      </div></div></div></div>
      <div className="col-12 col-xl-5"><div className="card h-100"><div className="card-header"><h3 className="card-title">Состояние системы</h3><span className="ms-auto badge bg-success-lt">Проверка API выполнена</span></div><div className="card-body"><div className="row g-3">
        {([['Render Backend', data?.services?.backend || 'online'], ['База данных', data?.services?.database || data?.services?.firestore || 'unknown'], ['Steam Auth', data?.services?.steamAuth || 'unknown'], ['Игровой сервер Rust', data?.services?.rust || 'unknown']] as [string, string][]).map(([name, value]) => <div className="col-6" key={name}><div className="d-flex align-items-center justify-content-between gap-2"><span className="text-secondary">{name}</span><span className={'badge ' + (value === 'online' ? 'bg-success-lt' : value === 'offline' ? 'bg-danger-lt' : 'bg-secondary-lt')}>{statusLabel(value)}</span></div></div>)}
      </div><div className="text-secondary small mt-3">Статусы сервисов обновляются вместе со сводкой; неизвестное состояние не обозначается как успешная проверка.</div></div></div></div>
    </div>

    <div className="row row-cards mb-3">
      {[
        ['Выручка сегодня', money(data?.finance?.today.revenue), (data?.finance?.today.orders || 0) + ' оплаченных заказов', IconCoin],
        ['Выручка за 7 дней', money(data?.finance?.days7.revenue), (data?.finance?.days7.orders || 0) + ' оплаченных заказов', IconChartLine],
        ['Выручка за 30 дней', money(data?.finance?.days30.revenue), (data?.finance?.days30.orders || 0) + ' оплаченных заказов', IconChartLine],
        ['Средний чек', money(data?.finance?.averageCheck), (data?.finance?.paidOrders || 0) + ' оплачено всего', IconShoppingCart],
      ].map(([label, value, note, Icon]) => { const I = Icon as typeof IconCoin; return <div className="col-12 col-sm-6 col-xl-3" key={String(label)}><div className="card"><div className="card-body"><div className="d-flex align-items-center"><div className="subheader">{String(label)}</div><div className="ms-auto text-secondary"><I size={20}/></div></div><div className="h1 mb-1 mt-2 tabular-nums">{String(value)}</div><div className="text-secondary small">{String(note)}</div></div></div></div> })}
    </div>

    <div className="row row-cards mb-3">
      <div className="col-12 col-xl-8"><div className="card h-100"><div className="card-header"><h3 className="card-title">Выручка и заказы</h3><div className="ms-auto btn-group"><button className={'btn btn-sm ' + (period === 7 ? 'btn-primary' : 'btn-outline-secondary')} onClick={() => setPeriod(7)}>7 дней</button><button className={'btn btn-sm ' + (period === 30 ? 'btn-primary' : 'btn-outline-secondary')} onClick={() => setPeriod(30)}>30 дней</button></div></div><div className="card-body"><div className="d-flex justify-content-between mb-2"><span className="text-secondary small">Выручка, ₽</span><strong>{money(chart.reduce((sum, point) => sum + point.revenue, 0))}</strong></div><svg viewBox="0 0 100 100" role="img" aria-label="График выручки" style={{ width: '100%', height: 190, overflow: 'visible' }}><line x1="0" y1="94" x2="100" y2="94" stroke="var(--tblr-border-color)" strokeWidth=".6"/><polyline points={chartPoints} fill="none" stroke="var(--tblr-primary)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round"/></svg><div className="d-flex justify-content-between text-secondary small"><span>{chart[0]?.date || '—'}</span><span>{chart[chart.length - 1]?.date || '—'}</span></div><div className="text-secondary small mt-2">Количество оплаченных заказов за период: {chart.reduce((sum, point) => sum + point.orders, 0)}</div></div></div></div>
      <div className="col-12 col-xl-4"><div className="card h-100"><div className="card-header"><h3 className="card-title">Топ товаров и VIP</h3></div><div className="list-group list-group-flush">{(data?.finance?.topProducts || []).map((item, index) => <div className="list-group-item d-flex justify-content-between" key={item.name}><span>{index + 1}. {item.name}</span><strong>{item.count}</strong></div>)}{!data?.finance?.topProducts?.length && <div className="p-4 text-center text-secondary">Пока нет оплаченных продаж.</div>}</div></div></div>
    </div>

    <div className="row row-cards mb-3">
      <div className="col-12 col-xl-7"><div className="card h-100"><div className="card-header"><h3 className="card-title">Очередь выдачи VIP</h3><span className="ms-auto badge bg-warning-lt">{data?.deliveryQueue?.length || 0} задач</span></div><div className="table-responsive"><table className="table table-vcenter card-table"><thead><tr><th>Заказ</th><th>Товар</th><th>Статус</th><th className="text-end">Действие</th></tr></thead><tbody>{data?.deliveryQueue?.map(item => <tr key={item.id}><td className="text-secondary">{item.id.slice(0, 10)}</td><td>{item.product}</td><td><span className={'badge ' + (item.status === 'error' || item.error ? 'bg-danger-lt' : 'bg-warning-lt')}>{item.error ? 'Ошибка выдачи' : 'Ожидает выдачи'}</span></td><td className="text-end"><button className="btn btn-sm btn-outline-primary" disabled={!privileged || !!actionBusy} onClick={() => void retry(item.id)}>{actionBusy === 'retry:' + item.id ? 'Повтор…' : 'Повторить выдачу'}</button></td></tr>)}{!data?.deliveryQueue?.length && <tr><td colSpan={4} className="text-center text-secondary py-4">Очередь выдачи пуста.</td></tr>}</tbody></table></div></div></div>
      <div className="col-12 col-xl-5"><div className="card h-100"><div className="card-header"><h3 className="card-title">Игровой сервер Rust</h3><IconServer className="ms-auto text-secondary"/></div><div className="card-body"><div className="d-flex justify-content-between mb-2"><span className="text-secondary">Игроки онлайн</span><strong>{data?.rust?.online ?? '—'} / {data?.rust?.slots ?? '—'}</strong></div><div className="d-flex justify-content-between mb-2"><span className="text-secondary">FPS</span><strong>{data?.rust?.fps ?? '—'}</strong></div><div className="d-flex justify-content-between mb-2"><span className="text-secondary">Статус</span><strong>{data?.rust?.status || 'Нет данных'}</strong></div><hr/><div className="small text-secondary">Последний вайп: {date(data?.rust?.lastWipeAt)}</div><div className="small text-secondary mt-1">Следующий вайп: {date(data?.rust?.nextWipeAt)}</div><div className="small mt-1">До вайпа: <strong>{countdown(data?.rust?.nextWipeAt)}</strong></div></div></div></div>
    </div>

    <div className="row row-cards mb-3">
      <div className="col-12 col-xl-4"><div className="card h-100"><div className="card-header"><h3 className="card-title">Активные промокоды</h3><button className="btn btn-sm btn-outline-primary ms-auto" onClick={() => go('/promos')}>Все промокоды <IconArrowUpRight size={16}/></button></div><div className="table-responsive"><table className="table table-vcenter card-table"><thead><tr><th>Код</th><th>Использовано</th><th>Прогресс</th></tr></thead><tbody>{data?.activePromos?.map(item => <tr key={item.code}><td><code>{item.code}</code></td><td>{item.usedCount} / {item.maxUses || '∞'}</td><td><div className="progress progress-sm"><div className="progress-bar bg-primary" style={{ width: (item.maxUses ? Math.min(100, item.usedCount / item.maxUses * 100) : 0) + '%' }}/></div></td></tr>)}{!data?.activePromos?.length && <tr><td colSpan={3} className="text-center text-secondary py-4">Активных промокодов нет.</td></tr>}</tbody></table></div></div></div>
      <div className="col-12 col-xl-4"><div className="card h-100"><div className="card-header"><h3 className="card-title">Активность сайта и CMS</h3></div><div className="card-body">
        <div className="d-flex justify-content-between mb-2"><span>Страницы</span><strong>{data?.counts.pages ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Опубликовано</span><strong>{data?.counts.publishedPages ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Черновики</span><strong>{data?.counts.drafts ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Новости</span><strong>{data?.newsCount ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Пользователи</span><strong>{data?.counts.users ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Активные пользователи</span><strong>{data?.counts.activeUsers ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Заблокировано</span><strong>{data?.counts.banned ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Активный VIP</span><strong>{data?.counts.activeVip ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Заказы</span><strong>{data?.counts.orders ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Оплачено</span><strong>{data?.counts.paid ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Промокоды</span><strong>{data?.counts.promos ?? '—'}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Вайпов в истории</span><strong>{data?.counts.wipes ?? '—'}</strong></div>
        <div className="d-flex justify-content-between"><span>События за 24 часа</span><strong>{data?.counts.events24h ?? '—'}</strong></div>
      </div></div></div>
      <div className="col-12 col-xl-4"><div className="card h-100"><div className="card-header"><h3 className="card-title">Сообщество и обращения</h3></div><div className="card-body">
        <div className="d-flex justify-content-between mb-2"><span>Открытые обращения</span><strong>{openSupportCount === null ? '—' : openSupportCount}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Обращения по заказам</span><strong>{openOrderSupportCount === null ? '—' : openOrderSupportCount}</strong></div>
        <div className="d-flex justify-content-between mb-2"><span>Новые F7-репорты</span><strong>{newF7Count === null ? '—' : newF7Count}</strong></div>
        {privileged && <><hr/><div className="d-flex justify-content-between mb-2"><span>Кланы</span><strong>{clanCount === null ? '—' : clanCount}</strong></div><div className="d-flex justify-content-between"><span>Участники кланов</span><strong>{clanMemberCount === null ? '—' : clanMemberCount}</strong></div></>}
        {(recentSupport.length > 0 || recentOrderSupport.length > 0) && <div className="mt-3 border-top pt-3">
          {recentSupport.length > 0 && <><div className="d-flex justify-content-between align-items-center mb-2"><strong className="small">Новые чаты пользователей</strong><button className="btn btn-sm btn-link p-0" onClick={() => go('/support-users')}>Все</button></div>{recentSupport.map(chat => <button type="button" className="d-block w-100 text-start border-0 border-bottom bg-transparent py-2" key={chat.id} onClick={() => go('/support-users')}><span className="d-block fw-semibold text-truncate">{chat.subject || 'Без темы'}</span><span className="d-block small text-secondary text-truncate">{chat.customer?.display_name || chat.customer?.steam_id64 || 'Игрок'} · {date(chat.last_message_at)}</span></button>)}</>}
          {recentOrderSupport.length > 0 && <><div className="d-flex justify-content-between align-items-center mt-3 mb-2"><strong className="small">Чаты по заказам</strong><button className="btn btn-sm btn-link p-0" onClick={() => go('/support-orders')}>Все</button></div>{recentOrderSupport.map(chat => <button type="button" className="d-block w-100 text-start border-0 border-bottom bg-transparent py-2" key={chat.id} onClick={() => go('/support-orders')}><span className="d-block fw-semibold text-truncate">{chat.subject || 'Заказ'}</span><span className="d-block small text-secondary text-truncate">{chat.customer?.display_name || chat.customer?.steam_id64 || 'Игрок'} · {date(chat.last_message_at)}</span></button>)}</>}
        </div>}
      </div></div></div>
    </div>

    <div className="row row-cards mb-3">
      <div className="col-12 col-xl-4"><div className="card h-100"><div className="card-header"><h3 className="card-title">Новые пользователи</h3><button className="btn btn-sm btn-outline-primary ms-auto" onClick={() => go('/users')}>Все игроки <IconArrowUpRight size={16}/></button></div><div className="list-group list-group-flush">
        {(data?.recentUsers || []).map(user => <div className="list-group-item" key={user.uid}><div className="fw-semibold">{user.name || 'Без имени'}</div><div className="small text-secondary font-monospace">{user.steamId64}</div><div className="small text-secondary">{date(user.at)}</div></div>)}
        {!data?.recentUsers?.length && <div className="p-3 text-center text-secondary">Новых пользователей пока нет.</div>}
      </div></div></div>
      <div className="col-12 col-xl-4"><div className="card h-100"><div className="card-header"><h3 className="card-title">Последние заказы</h3><button className="btn btn-sm btn-outline-primary ms-auto" onClick={() => go('/orders')}>Все заказы <IconArrowUpRight size={16}/></button></div><div className="list-group list-group-flush">
        {(data?.recentOrders || []).map(order => <div className="list-group-item" key={order.id}><div className="d-flex justify-content-between gap-2"><span className="font-monospace small">#{order.id.slice(0,10)}</span><strong>{order.amount === null ? '—' : money(order.amount)}</strong></div><div className="d-flex justify-content-between gap-2 small"><span>{order.status || 'Без статуса'}</span><span className="text-secondary">{date(order.at)}</span></div>{order.promoCode && <div className="small text-secondary">Промокод: {order.promoCode}</div>}</div>)}
        {!data?.recentOrders?.length && <div className="p-3 text-center text-secondary">Заказов пока нет.</div>}
      </div></div></div>
      <div className="col-12 col-xl-4"><div className="card h-100"><div className="card-header"><h3 className="card-title">Последние действия</h3><button className="btn btn-sm btn-outline-primary ms-auto" onClick={() => go('/audit')}>Журнал <IconArrowUpRight size={16}/></button></div><div className="list-group list-group-flush">
        {(data?.recentActivity || []).map(item => <div className="list-group-item" key={item.id}><div className="fw-semibold">{item.action}</div><div className="small text-secondary text-break">{item.target}</div><div className="d-flex justify-content-between gap-2 small text-secondary"><span>{item.role}</span><span>{date(item.at)}</span></div></div>)}
        {!data?.recentActivity?.length && <div className="p-3 text-center text-secondary">Записей пока нет.</div>}
      </div></div></div>
    </div>

    {role === 'owner' && <div className="row row-cards mb-3"><div className="col-12"><div className="card">
      <div className="card-header"><h3 className="card-title">Статистика игроков</h3><span className="text-secondary small ms-auto">Текущий вайп и всё время · с учётом согласия игроков</span></div>
      <div className="card-body"><div className="row g-4">
        {([['Текущий вайп',playerStats?.current||[],'current'],['За всё время',playerStats?.alltime||[],'alltime']] as [string,PublicPlayerStat[],string][]).map(([heading,players,scope])=><div className="col-12 col-xl-6" key={scope}>
          <h4>{heading}</h4><div className="table-responsive"><table className="table table-sm table-vcenter"><thead><tr><th>Игрок</th><th>K</th><th>D</th><th>K/D</th><th>Часы</th><th>Ресурсы</th><th>PvP</th></tr></thead><tbody>
            {players.map((player,index)=><tr key={scope+'-'+index}><td className="text-truncate" style={{maxWidth:150}}>{index+1}. {player.displayName==='__anonymous__'?'Анонимный игрок':player.displayName}</td><td>{player.kills??'—'}</td><td>{player.deaths??'—'}</td><td>{player.kd??'—'}</td><td>{player.playtimeSeconds==null?'—':Math.floor(player.playtimeSeconds/3600)}</td><td>{player.resourcesGathered==null?'—':player.resourcesGathered.toLocaleString('ru-RU')}</td><td>{player.pvpKills??'—'}</td></tr>)}
            {!players.length&&<tr><td colSpan={7} className="text-secondary small">Нет опубликованных данных.</td></tr>}
          </tbody></table></div>
        </div>)}
      </div></div></div></div></div>}

    {privileged && <div className="row row-cards mb-3"><div className="col-12"><div className="card border-danger"><div className="card-header"><h3 className="card-title"><IconShieldCheck size={19} className="me-2"/>Посетители, IP и антифрод</h3><span className="badge bg-danger-lt ms-auto">Только owner / admin</span></div><div className="card-body"><div className="row g-3 mb-3">
      <div className="col-6 col-lg-3"><div className="subheader">Сейчас на сайте</div><div className="h1 mb-0">{privateMetrics?.live.total ?? '—'}</div><div className="text-secondary small">за последние 5 минут</div></div>
      <div className="col-6 col-lg-3"><div className="subheader">Steam</div><div className="h1 mb-0">{privateMetrics?.live.steam ?? '—'}</div><div className="text-secondary small">авторизованные</div></div>
      <div className="col-6 col-lg-3"><div className="subheader">Гости</div><div className="h1 mb-0">{privateMetrics?.live.guests ?? '—'}</div></div>
      <div className="col-6 col-lg-3"><div className="subheader">Совпадения IP</div><div className="h1 mb-0 text-danger">{privateMetrics?.newIpMatches ?? '—'}</div></div>
    </div><div className="row g-3"><div className="col-md-6"><h4>Популярные страницы за 24 часа</h4>{privateMetrics?.popularPages?.map(row => <div className="d-flex justify-content-between border-bottom py-2" key={row.path}><span>{row.path}</span><strong>{row.views}</strong></div>)}{!privateMetrics?.popularPages?.length && <div className="text-secondary">Нет данных.</div>}</div><div className="col-md-6"><h4>Аномалии 403 / 404 за час</h4><div className="h1 text-danger">{privateMetrics?.anomalies1h ?? '—'}</div><a className="btn btn-sm btn-outline-danger" href="/admin-v2/private-logs?onlyMatches=true">Открыть мониторинг IP</a><a className="btn btn-sm btn-outline-secondary ms-2" href="/admin-v2/private-logs?restrictedOnly=true">Проверить аномалии</a></div></div></div></div></div></div>}

    {promoOpen && <div className="modal modal-blur fade show d-block" role="dialog" aria-modal="true" aria-label="Создать промокод"><div className="modal-dialog modal-dialog-centered"><form className="modal-content" onSubmit={createPromo}><div className="modal-header"><h3 className="modal-title">Быстрое создание промокода</h3><button type="button" className="btn-close" onClick={() => setPromoOpen(false)} aria-label="Закрыть"/></div><div className="modal-body">
      {promoError && <div className="alert alert-danger">{promoError}</div>}
      <label className="form-label">Код (пусто — сгенерировать)</label><input className="form-control mb-3" value={promo.code} onChange={e => setPromo({ ...promo, code: sanitizeInputValue(e.target.value, 'code') })} maxLength={32}/>
      <label className="form-label">Тип скидки</label><select className="form-select mb-3" value={promo.type} onChange={e => setPromo({ ...promo, type: e.target.value as PromoDraft['type'] })}><option value="percent">Процент</option><option value="fixed_price">Фиксированная цена</option></select>
      <label className="form-label">Значение</label><input className="form-control mb-3" type="number" min="1" value={promo.value} onChange={e => setPromo({ ...promo, value: e.target.value })} required/>
      <label className="form-label">Лимит активаций</label><input className="form-control" type="number" min="1" value={promo.maxUses} onChange={e => setPromo({ ...promo, maxUses: e.target.value })} required/>
    </div><div className="modal-footer"><button type="button" className="btn btn-link" onClick={() => setPromoOpen(false)}>Отмена</button><button className="btn btn-primary" type="submit" disabled={promoBusy}>{promoBusy ? 'Создание…' : 'Создать промокод'}</button></div></form></div></div>}
  </div>
}
