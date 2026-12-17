import { useMemo, useState, type FormEvent } from 'react'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { sanitizeInputValue } from '@/lib/input-validation'

type Visitor = {
  id: string
  ip: string
  country?: string | null
  nickname?: string
  steamId64?: string | null
  path?: string
  device?: string
  os?: string
  browser?: string
  screen?: string | null
  lastSeenAt?: string | null
  createdAt?: string | null
  sessionHash?: string
  restrictedAttempt?: boolean
  statusCode?: number
  ipMatchCount?: number
  matchingSteamIds?: string[]
}
type OnlineResponse = { visitors: Visitor[]; total: number }
type LogsResponse = { entries: Visitor[]; total: number; page: number; limit: number; hasMore: boolean }

export const Route = createFileRoute('/_authenticated/private-logs/')({
  beforeLoad: ({ context }) => {
    const me = (context as { me?: { role?: string } }).me
    if (!['owner', 'admin'].includes(me?.role || '')) {
      throw redirect({ to: '/404' })
    }
  },
  component: PrivateLogsPage,
})

function dateLabel(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

export function PrivateLogsPage() {
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [onlyMatches, setOnlyMatches] = useState(false)
  const [restrictedOnly, setRestrictedOnly] = useState(false)
  const [statusCode, setStatusCode] = useState('')
  const [unblockIp, setUnblockIp] = useState('')
  const [page, setPage] = useState(1)
  const params = useMemo(() => {
    const value = new URLSearchParams({ page: String(page), limit: '100' })
    if (query) value.set('q', query)
    if (onlyMatches) value.set('onlyMatches', 'true')
    if (restrictedOnly) value.set('restrictedOnly', 'true')
    if (statusCode) value.set('statusCode', statusCode)
    return value.toString()
  }, [query, onlyMatches, restrictedOnly, statusCode, page])

  const online = useQuery({
    queryKey: ['private-logs-online'],
    queryFn: () => apiFetch<OnlineResponse>('/cms/private-logs/online'),
    refetchInterval: autoRefresh ? 10000 : false,
  })
  const logs = useQuery({
    queryKey: ['private-logs', params],
    queryFn: () => apiFetch<LogsResponse>('/cms/private-logs?' + params),
    refetchInterval: autoRefresh ? 30000 : false,
  })
  const refresh = async () => {
    await Promise.all([online.refetch(), logs.refetch()])
  }
  const block = useMutation({
    mutationFn: (ip: string) => apiFetch('/cms/security/block-ip', { method: 'POST', body: { ip, reason: 'Blocked from visitor monitoring' } }),
    onSuccess: async () => {
      setActionError('')
      setNotice('IP-адрес заблокирован. Следующие запросы с него будут получать HTTP 403.')
      await refresh()
    },
    onError: (error) => { setNotice(''); setActionError(error instanceof Error ? error.message : 'Не удалось заблокировать IP') },
  })
  const unblock = useMutation({
    mutationFn: (ip: string) => apiFetch('/cms/security/block-ip/' + encodeURIComponent(ip), { method: 'DELETE' }),
    onSuccess: async () => {
      setActionError('')
      setNotice('Блокировка IP снята.')
      setUnblockIp('')
      await refresh()
    },
    onError: (error) => { setNotice(''); setActionError(error instanceof Error ? error.message : 'Не удалось разблокировать IP') },
  })
  const copyIp = async (ip: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Буфер обмена недоступен в этом браузере')
      await navigator.clipboard.writeText(ip)
      setActionError('')
      setNotice('IP-адрес скопирован.')
    } catch (error) {
      setNotice('')
      setActionError(error instanceof Error ? error.message : 'Не удалось скопировать IP')
    }
  }
  const runSearch = (event: FormEvent) => { event.preventDefault(); setPage(1); setQuery(search.trim()) }

  return (
    <div className="container-xl">
      <div className="page-header d-print-none mb-3">
        <div className="row align-items-center">
          <div className="col">
            <div className="page-pretitle">БЕЗОПАСНОСТЬ САЙТА</div>
            <h2 className="page-title">Мониторинг и IP-логи</h2>
            <div className="text-secondary mt-1">Доступно только владельцу и администраторам. История хранится 30 дней.</div>
          </div>
          <div className="col-auto">
            <label className="form-check form-switch">
              <input className="form-check-input" type="checkbox" checked={autoRefresh} onChange={(event) => setAutoRefresh(event.target.checked)} />
              <span className="form-check-label">Автообновление</span>
            </label>
            <button className="btn btn-outline-secondary mt-2" onClick={() => void refresh()} disabled={online.isFetching || logs.isFetching}>
              <i className="ti ti-refresh me-1" /> Обновить
            </button>
          </div>
        </div>
      </div>

      {actionError && <div className="alert alert-danger" role="alert">{actionError}</div>}
      {notice && <div className="alert alert-success" role="status">{notice}</div>}

      <section className="card mb-4">
        <div className="card-header">
          <h3 className="card-title">Сейчас на сайте · Live Online</h3>
          <div className="card-actions"><span className="badge bg-green-lt">{online.data?.total ?? 0} за последние 5 минут</span></div>
        </div>
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead><tr><th>Посетитель</th><th>IP / страна</th><th>Текущая страница</th><th>Устройство</th><th>Последняя активность</th></tr></thead>
            <tbody>
              {(online.data?.visitors || []).map((visitor) => (
                <tr key={visitor.id}>
                  <td><div className="fw-semibold">{visitor.nickname || 'Гость'}</div><div className="text-secondary small">{visitor.steamId64 || 'Анонимная сессия'}</div></td>
                  <td><button className="btn btn-link btn-sm p-0" onClick={() => copyIp(visitor.ip)} title="Копировать IP">{visitor.ip} <i className="ti ti-copy" /></button><div className="text-secondary small">{visitor.country || '—'}</div></td>
                  <td className="text-break">{visitor.path || '—'}</td>
                  <td>{[visitor.device, visitor.os, visitor.browser].filter(Boolean).join(' · ') || '—'}{visitor.screen ? <div className="text-secondary small">{visitor.screen}</div> : null}</td>
                  <td>{dateLabel(visitor.lastSeenAt)}</td>
                </tr>
              ))}
              {!online.isLoading && !online.data?.visitors?.length && <tr><td colSpan={5} className="text-center text-secondary py-4">Сейчас активных посетителей нет</td></tr>}
            </tbody>
          </table>
        </div>
        {online.error && <div className="card-body text-danger">Не удалось загрузить список онлайн.</div>}
      </section>

      <section className="card">
        <div className="card-header"><h3 className="card-title">Полный журнал IP и активности</h3><div className="card-actions text-secondary">{logs.data?.total ?? 0} записей</div></div>
        <div className="card-body border-bottom">
          <form className="row g-2 align-items-center" onSubmit={runSearch}>
            <div className="col-12 col-md-5"><input className="form-control" value={search} onChange={(event) => setSearch(sanitizeInputValue(event.target.value))} placeholder="IP, SteamID64, никнейм или URL" /></div>
            <div className="col-auto"><button className="btn btn-primary" type="submit">Найти</button></div>
            <div className="col-auto"><label className="form-check"><input className="form-check-input" type="checkbox" checked={onlyMatches} onChange={(event) => { setPage(1); setOnlyMatches(event.target.checked) }} /><span className="form-check-label">Совпадения IP / твинки</span></label></div>
            <div className="col-auto"><label className="form-check"><input className="form-check-input" type="checkbox" checked={restrictedOnly} onChange={(event) => { setPage(1); setRestrictedOnly(event.target.checked) }} /><span className="form-check-label">Попытки закрытого доступа</span></label></div>
            <div className="col-12 col-md-2"><select className="form-select" aria-label="Фильтр HTTP-статуса" value={statusCode} onChange={(event) => { setPage(1); setStatusCode(event.target.value) }}><option value="">Любой HTTP-статус</option><option value="403">403 — Forbidden</option><option value="404">404 — Not Found</option></select></div>
          </form>
        </div>
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead><tr><th>Дата</th><th>Посетитель</th><th>IP</th><th>Страница / результат</th><th>Устройство</th><th className="w-1">Действия</th></tr></thead>
            <tbody>
              {(logs.data?.entries || []).map((entry) => (
                <tr key={entry.id}>
                  <td className="text-nowrap">{dateLabel(entry.lastSeenAt)}</td>
                  <td><div className="fw-semibold">{entry.nickname || 'Гость'}</div><div className="text-secondary small">{entry.steamId64 || 'Гость'}</div></td>
                  <td><button className="btn btn-link btn-sm p-0" onClick={() => copyIp(entry.ip)}>{entry.ip} <i className="ti ti-copy" /></button><div className="text-secondary small">{entry.country || '—'}</div>{(entry.ipMatchCount || 0) > 1 && <span className="badge bg-orange-lt mt-1">Совпадение: {entry.ipMatchCount} SteamID</span>}</td>
                  <td><div className="text-break">{entry.path || '—'}</div>{entry.restrictedAttempt && <span className="badge bg-red-lt mt-1">Закрытый раздел</span>}{entry.statusCode != null && <span className="badge bg-secondary-lt mt-1 ms-1">HTTP {entry.statusCode}</span>}</td>
                  <td>{[entry.device, entry.os, entry.browser].filter(Boolean).join(' · ') || '—'}</td>
                  <td><button className="btn btn-sm btn-outline-danger" onClick={() => { if (window.confirm('Заблокировать IP ' + entry.ip + '?')) block.mutate(entry.ip) }} disabled={block.isPending || unblock.isPending}>{block.isPending ? 'Блокировка…' : 'Заблокировать IP'}</button></td>
                </tr>
              ))}
              {!logs.isLoading && !logs.data?.entries?.length && <tr><td colSpan={6} className="text-center text-secondary py-4">Записи не найдены</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card-footer d-flex justify-content-between">
          <span className="text-secondary small">Страница {page} · показано {logs.data?.entries.length || 0} из {logs.data?.total || 0}</span>
          <div className="btn-list"><button className="btn btn-sm btn-outline-secondary" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Назад</button><button className="btn btn-sm btn-outline-secondary" disabled={!logs.data?.hasMore} onClick={() => setPage((value) => value + 1)}>Далее</button></div>
        </div>
        {logs.error && <div className="card-body text-danger">Не удалось загрузить журнал.</div>}
      </section>

      <section className="card mt-4">
        <div className="card-header"><h3 className="card-title">Разблокировка IP</h3></div>
        <div className="card-body">
          <form className="d-flex gap-2" onSubmit={(event) => { event.preventDefault(); if (unblockIp.trim()) unblock.mutate(unblockIp.trim()) }}>
            <input className="form-control" value={unblockIp} onChange={(event) => setUnblockIp(sanitizeInputValue(event.target.value, 'ip'))} placeholder="IPv4 или IPv6" />
            <button className="btn btn-outline-warning" type="submit" disabled={unblock.isPending || block.isPending || !unblockIp.trim()}>{unblock.isPending ? 'Разблокировка…' : 'Разблокировать'}</button>
          </form>
        </div>
      </section>
    </div>
  )
}
