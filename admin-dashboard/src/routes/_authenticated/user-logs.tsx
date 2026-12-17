import { useEffect, useState } from 'react'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { sanitizeInputValue } from '@/lib/input-validation'

type UserLogEvent = { id: string; steamId64: string; personaName: string; status: 'success' | 'error'; action: string; message: string; details: string | null; timestamp: string }
type UserLogPlayer = { steamId64: string; personaName: string; count: number; lastEventAt: string | null }
type UserLogsResponse = { players: UserLogPlayer[]; selectedUser: { steamId64: string; personaName: string; events: UserLogEvent[] } | null }

export const Route = createFileRoute('/_authenticated/user-logs')({
  beforeLoad: ({ context }) => {
    const me = (context as { me?: { role?: string } }).me
    if (!['owner', 'admin'].includes(me?.role || '')) throw redirect({ to: '/404' })
  },
  component: UserLogsPage,
})
function dateLabel(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('ru-RU')
}
function UserLogsPage() {
  const [search, setSearch] = useState('')
  const [steamId64, setSteamId64] = useState('')
  const [status, setStatus] = useState<'all' | 'success' | 'error'>('all')
  const query = new URLSearchParams()
  if (search.trim()) query.set('search', search.trim())
  if (steamId64) query.set('steamId64', steamId64)
  query.set('status', status)
  const logs = useQuery({ queryKey: ['cms-user-logs', search, steamId64, status], queryFn: () => apiFetch<UserLogsResponse>('/cms/user-logs?' + query.toString()) })
  useEffect(() => { if (!steamId64 && logs.data?.players.length) setSteamId64(logs.data.players[0].steamId64) }, [logs.data, steamId64])
  const selected = logs.data?.selectedUser
  return <div className="container-xl">
    <div className="page-header d-print-none mb-3"><div className="row align-items-center">
      <div className="col"><div className="page-pretitle">ПОЛЬЗОВАТЕЛИ</div><h2 className="page-title">Логи юзеров</h2><div className="text-secondary mt-1">Персональная история успешных действий и ошибок по SteamID64.</div></div>
      <div className="col-auto"><button className="btn btn-outline-secondary" onClick={() => void logs.refetch()} disabled={logs.isFetching}><i className="ti ti-refresh me-1" /> Обновить</button></div>
    </div></div>
    {logs.error && <div className="alert alert-danger" role="alert">Не удалось загрузить логи пользователей: {logs.error.message}</div>}
    <section className="card mb-3"><div className="card-body"><div className="row g-3 align-items-end">
      <div className="col-12 col-lg-6"><label className="form-label" htmlFor="user-log-search">Поиск по нику или SteamID64</label><input id="user-log-search" className="form-control" value={search} onChange={(event) => { setSearch(sanitizeInputValue(event.target.value)); setSteamId64('') }} placeholder="Никнейм или SteamID64" /></div>
      <div className="col-12 col-lg-6"><label className="form-label" htmlFor="user-log-player">Пользователь</label><select id="user-log-player" className="form-select" value={steamId64} onChange={(event) => setSteamId64(event.target.value)}><option value="">Выбери пользователя</option>{(logs.data?.players || []).map((player) => <option key={player.steamId64} value={player.steamId64}>{player.personaName} · {player.steamId64}</option>)}</select></div>
      <div className="col-12 col-md-8"><label className="form-label">Статус событий</label><div className="btn-group w-100" role="group" aria-label="Фильтр статуса событий">
        <button className={'btn ' + (status === 'all' ? 'btn-primary' : 'btn-outline-secondary')} onClick={() => setStatus('all')}>Все</button><button className={'btn ' + (status === 'success' ? 'btn-primary' : 'btn-outline-secondary')} onClick={() => setStatus('success')}>Успешные</button><button className={'btn ' + (status === 'error' ? 'btn-primary' : 'btn-outline-secondary')} onClick={() => setStatus('error')}>Ошибки</button>
      </div></div>
    </div></div></section>
    <section className="card"><div className="card-header"><h3 className="card-title">{selected ? selected.personaName : 'Лента событий'}</h3><div className="card-actions text-secondary">{selected ? selected.steamId64 : 'Пользователь не выбран'}</div></div>
      <div className="list-group list-group-flush">
        {(selected?.events || []).map((event) => <div className="list-group-item" key={event.id}>
          <div className="d-flex flex-wrap align-items-start justify-content-between gap-2"><div className="me-auto"><div className="fw-semibold">{event.message}</div><div className="text-secondary small mt-1">{event.action} · {dateLabel(event.timestamp)}</div></div><span className={'badge ' + (event.status === 'success' ? 'bg-success-lt' : 'bg-danger-lt')}>{event.status === 'success' ? 'Успешно' : 'Ошибка'}</span></div>
          {event.details && <details className="mt-2"><summary className="text-secondary small">Техническая причина / подробности</summary><pre className="small text-wrap mb-0 mt-2">{event.details}</pre></details>}
        </div>)}
        {!logs.isLoading && !selected?.events?.length && <div className="list-group-item text-center text-secondary py-4">{selected ? 'У этого пользователя пока нет событий.' : 'Выбери пользователя для просмотра событий.'}</div>}
        {logs.isLoading && <div className="list-group-item text-center text-secondary py-4">Загрузка…</div>}
      </div>
    </section>
  </div>
}
