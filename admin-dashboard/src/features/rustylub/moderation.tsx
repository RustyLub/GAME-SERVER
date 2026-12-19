import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { apiFetch } from '@/lib/api'
import { sanitizeInputValue } from '@/lib/input-validation'
import { toast } from 'sonner'
import { useAdminAutoRefresh } from '@/hooks/use-admin-auto-refresh'

type BanRow = { index: number; steamId64: string; nickname: string; reason: string; expiresAt: string | null; permanent: boolean }
type Punishment = { id: string; at: string | null; kind: 'ban'|'kick'|'mute'|'unban'|'unmute'; steamId64: string; nickname: string; reason: string; durationSeconds: number; permanent: boolean; administrator: string; status: 'active'|'expired'|'removed' }
type F7Report = { id: string; reporterName: string; reporterSteamId: string; targetName: string; targetSteamId: string; subject: string; message: string; reportType: string; status: 'new'|'in_progress'|'resolved'|'rejected'; createdAt: string | null; handledBy: string | null }
type PunishAction = { report: F7Report; kind: 'kick'|'ban'|'mute' }

const stamp = (value: string | null) => value ? new Date(value).toLocaleString('ru-RU') : '—'
const durations = [{ value: 0, label: 'Навсегда' }, { value: 600, label: '10 минут' }, { value: 3600, label: '1 час' }, { value: 86400, label: '1 день' }, { value: 604800, label: '7 дней' }, { value: 2592000, label: '30 дней' }]
const punishmentLabels: Record<string,string> = { ban: 'Бан', kick: 'Кик', mute: 'Мут', unban: 'Разбан', unmute: 'Размут' }
const statusLabels: Record<string,string> = { active: 'Активно', expired: 'Истекло', removed: 'Снято' }
const reportStatusLabels: Record<string,string> = { new: 'Новый', in_progress: 'В работе', resolved: 'Закрыто', rejected: 'Отклонено' }

export function RustModerationPanel({ canMuteTemporary = false }: { canMuteTemporary?: boolean }) {
  const [tab, setTab] = useState<'bans'|'history'|'reports'>('bans')
  const [bans, setBans] = useState<BanRow[]>([])
  const [history, setHistory] = useState<Punishment[]>([])
  const [reports, setReports] = useState<F7Report[]>([])
  const [newCount, setNewCount] = useState(0)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('all')
  const [reportStatus, setReportStatus] = useState('all')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [punish, setPunish] = useState<PunishAction|null>(null)
  const [reason, setReason] = useState('')
  const [durationSeconds, setDurationSeconds] = useState(0)

  const loadBans = useCallback(async () => {
    const result = await apiFetch<{bans:BanRow[]}>('/cms/rust/bans')
    setBans(result.bans || [])
  }, [])
  const loadHistory = useCallback(async () => {
    const result = await apiFetch<{entries:Punishment[]}>('/cms/rust/punishments')
    setHistory(result.entries || [])
  }, [])
  const loadReports = useCallback(async () => {
    const suffix = reportStatus === 'all' ? '' : '?status=' + encodeURIComponent(reportStatus)
    const result = await apiFetch<{reports:F7Report[];newCount:number}>('/cms/rust/f7-reports' + suffix)
    setReports(result.reports || [])
    setNewCount(result.newCount || 0)
  }, [reportStatus])
  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      if (tab === 'bans') await loadBans()
      else if (tab === 'history') await loadHistory()
      else await loadReports()
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось загрузить данные модерации') }
    finally { setLoading(false) }
  }, [tab, loadBans, loadHistory, loadReports])
  useEffect(() => { void load() }, [load])
  useAdminAutoRefresh(load,tab!=='reports',30_000,['reports'])
  useEffect(() => {
    if (tab !== 'reports') return
    const timer = window.setInterval(() => { void loadReports().catch(() => {}) }, 8000)
    return () => window.clearInterval(timer)
  }, [tab, loadReports])

  const filteredBans = useMemo(() => bans.filter(row => {
    const q = search.trim().toLocaleLowerCase()
    return !q || row.nickname.toLocaleLowerCase().includes(q) || row.steamId64.includes(q)
  }), [bans, search])
  const filteredHistory = useMemo(() => history.filter(row => {
    const q = search.trim().toLocaleLowerCase()
    return (kind === 'all' || row.kind === kind) &&
      (!q || row.nickname.toLocaleLowerCase().includes(q) || row.steamId64.includes(q))
  }), [history, kind, search])

  async function unban(row: BanRow) {
    if (!window.confirm('Разбанить ' + row.nickname + ' (' + row.steamId64 + ')?')) return
    setBusy(true)
    try {
      await apiFetch('/cms/rust/bans/' + encodeURIComponent(row.steamId64) + '/unban', { method: 'POST', body: { nickname: row.nickname } })
      toast.success('Бан снят')
      await loadBans()
      if (tab === 'history') await loadHistory()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Не удалось выполнить разбан') }
    finally { setBusy(false) }
  }

  async function updateReport(row: F7Report, status: F7Report['status']) {
    setBusy(true)
    try {
      await apiFetch('/cms/rust/f7-reports/' + encodeURIComponent(row.id), { method: 'PATCH', body: { status } })
      toast.success('Статус репорта обновлён')
      await loadReports()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Не удалось изменить статус репорта') }
    finally { setBusy(false) }
  }

  function openPunish(report: F7Report, action: PunishAction['kind']) {
    setPunish({ report, kind: action })
    setReason((report.subject + ': ' + report.message).slice(0, 200))
    setDurationSeconds(0)
  }

  async function submitPunish(event: FormEvent) {
    event.preventDefault()
    if (!punish || reason.trim().length < 3) return
    setBusy(true)
    try {
      const suffix = punish.kind
      const body = punish.kind === 'ban'
        ? { nickname: punish.report.targetName, reason: reason.trim(), durationSeconds }
        : punish.kind === 'mute' ? { nickname: punish.report.targetName, reason: reason.trim(), durationSeconds } : { nickname: punish.report.targetName, reason: reason.trim() }
      await apiFetch('/cms/rust/players/' + encodeURIComponent(punish.report.targetSteamId) + '/' + suffix, { method: 'POST', body })
      toast.success(punish.kind === 'kick' ? 'Нарушитель кикнут' : punish.kind === 'ban' ? 'Нарушитель забанен' : 'Нарушитель заглушён')
      setPunish(null)
      await Promise.all([loadReports(), loadHistory()])
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Не удалось применить наказание') }
    finally { setBusy(false) }
  }

  return <section className='mt-4' aria-label='Модерация Rust'>
    <div className='d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3'>
      <div><h3 className='h2 mb-1'>Модерация</h3><div className='text-secondary small'>Баны, история наказаний и обращения игроков через F7.</div></div>
      <button type='button' className='btn btn-outline-secondary' onClick={() => void load()} disabled={loading}><span aria-hidden='true'>↻</span> Обновить</button>
    </div>
    <ul className='nav nav-tabs mb-3' role='tablist'>
      <li className='nav-item'><button type='button' className={'nav-link '+(tab==='bans'?'active':'')} onClick={()=>{setTab('bans');setSearch('')}}>Активные баны <span className='badge bg-secondary-lt ms-1'>{bans.length}</span></button></li>
      <li className='nav-item'><button type='button' className={'nav-link '+(tab==='history'?'active':'')} onClick={()=>{setTab('history');setSearch('')}}>История наказаний</button></li>
      <li className='nav-item'><button type='button' className={'nav-link '+(tab==='reports'?'active':'')} onClick={()=>{setTab('reports');setSearch('')}}>Репорты F7 <span className={'badge ms-1 '+(newCount?'bg-red-lt':'bg-secondary-lt')}>{newCount}</span></button></li>
    </ul>
    {error && <div role='alert' className='alert alert-danger'>{error}</div>}
    {(tab==='bans'||tab==='history') && <div className='d-flex flex-wrap gap-2 mb-3'>
      <input className='form-control w-auto' aria-label='Поиск наказаний' placeholder='Ник или SteamID64' value={search} onChange={e=>setSearch(sanitizeInputValue(e.target.value))}/>
      {tab==='history' && <select className='form-select w-auto' aria-label='Тип наказания' value={kind} onChange={e=>setKind(e.target.value)}>
        <option value='all'>Все действия</option><option value='ban'>Баны</option><option value='kick'>Кики</option><option value='mute'>Муты</option><option value='unban'>Разбаны</option><option value='unmute'>Размуты</option>
      </select>}
    </div>}
    {tab==='bans' && <div className='card'><div className='table-responsive'><table className='table table-vcenter card-table'>
      <thead><tr><th>Игрок</th><th>Причина</th><th>Окончание</th><th className='w-1'>Действия</th></tr></thead><tbody>
        {filteredBans.map(row=><tr key={row.steamId64}><td><div className='fw-semibold'>{row.nickname}</div><div className='font-monospace text-secondary small'>{row.steamId64}</div></td><td className='text-break'>{row.reason}</td><td>{row.permanent?'Навсегда':stamp(row.expiresAt)}</td><td><button type='button' className='btn btn-sm btn-outline-danger' disabled={busy} onClick={()=>void unban(row)}>Разбанить</button></td></tr>)}
        {!filteredBans.length&&<tr><td colSpan={4} className='text-center text-secondary py-5'>{loading?'Загрузка бан-листа…':'Активных банов не найдено.'}</td></tr>}
      </tbody></table></div></div>}
    {tab==='history' && <div className='card'><div className='table-responsive'><table className='table table-vcenter card-table'>
      <thead><tr><th>Дата и время</th><th>Действие</th><th>Нарушитель</th><th>Причина</th><th>Срок</th><th>Администратор</th><th>Статус</th></tr></thead><tbody>
        {filteredHistory.map(row=><tr key={row.id}><td className='text-nowrap'>{stamp(row.at)}</td><td><span className='badge bg-secondary-lt'>{punishmentLabels[row.kind]||row.kind}</span></td><td><div className='fw-semibold'>{row.nickname}</div><div className='font-monospace text-secondary small'>{row.steamId64}</div></td><td className='text-break'>{row.reason}</td><td>{row.permanent?'Навсегда':row.durationSeconds?durations.find(x=>x.value===row.durationSeconds)?.label||row.durationSeconds+' сек.':'—'}</td><td className='font-monospace small'>{row.administrator}</td><td><span className={'badge '+(row.status==='active'?'bg-success-lt':'bg-secondary-lt')}>{statusLabels[row.status]||row.status}</span></td></tr>)}
        {!filteredHistory.length&&<tr><td colSpan={7} className='text-center text-secondary py-5'>{loading?'Загрузка истории…':'Записей пока нет.'}</td></tr>}
      </tbody></table></div></div>}
    {tab==='reports' && <>
      <div className='d-flex flex-wrap align-items-center gap-2 mb-3'>
        <select className='form-select w-auto' aria-label='Статус репорта' value={reportStatus} onChange={e=>setReportStatus(e.target.value)}>
          <option value='all'>Все статусы</option><option value='new'>Новые</option><option value='in_progress'>В работе</option><option value='resolved'>Закрытые</option><option value='rejected'>Отклонённые</option>
        </select>
        <span className='text-secondary small'>Новых обращений: <strong>{newCount}</strong></span>
      </div>
      <div className='d-flex flex-column gap-3'>
        {reports.map(row=><article className='card' key={row.id}>
          <div className='card-header d-flex flex-wrap justify-content-between align-items-start gap-2'>
            <div><div className='fw-semibold'>{row.subject}</div><div className='text-secondary small'>{row.reportType} · {stamp(row.createdAt)}</div></div>
            <span className={'badge '+(row.status==='new'?'bg-red-lt':row.status==='in_progress'?'bg-azure-lt':'bg-secondary-lt')}>{reportStatusLabels[row.status]}</span>
          </div>
          <div className='card-body'>
            <div className='row g-3'>
              <div className='col-md-6'><div className='text-secondary small'>Отправитель</div><div className='fw-semibold'>{row.reporterName}</div><div className='font-monospace small text-secondary'>{row.reporterSteamId}</div></div>
              <div className='col-md-6'><div className='text-secondary small'>Игрок, на которого пожаловались</div><div className='fw-semibold'>{row.targetName}</div><div className='font-monospace small text-secondary'>{row.targetSteamId}</div></div>
            </div>
            <p className='mt-3 mb-0 text-break' style={{whiteSpace:'pre-wrap'}}>{row.message}</p>
          </div>
          <div className='card-footer d-flex flex-wrap justify-content-between gap-2'>
            <div className='d-flex flex-wrap gap-1'>
              <button type='button' className='btn btn-sm btn-outline-secondary' disabled={busy||row.status==='in_progress'} onClick={()=>void updateReport(row,'in_progress')}>В работе</button>
              <button type='button' className='btn btn-sm btn-outline-success' disabled={busy||row.status==='resolved'} onClick={()=>void updateReport(row,'resolved')}>Закрыть</button>
              <button type='button' className='btn btn-sm btn-outline-secondary' disabled={busy||row.status==='rejected'} onClick={()=>void updateReport(row,'rejected')}>Отклонить</button>
            </div>
            <div className='d-flex flex-wrap gap-1'>
              <button type='button' className='btn btn-sm btn-outline-secondary' disabled={busy} onClick={()=>openPunish(row,'kick')}>Кик</button>
              <button type='button' className='btn btn-sm btn-outline-danger' disabled={busy} onClick={()=>openPunish(row,'ban')}>Бан</button>
              <button type='button' className='btn btn-sm btn-outline-secondary' disabled={busy} onClick={()=>openPunish(row,'mute')}>Мут</button>
            </div>
          </div>
        </article>)}
        {!reports.length&&<div className='card'><div className='card-body text-center text-secondary py-5'>{loading?'Загрузка репортов…':'Репортов по выбранному фильтру нет.'}</div></div>}
      </div>
    </>}
    {punish && <div className='modal modal-blur show d-block' role='presentation'>
      <div className='modal-dialog modal-dialog-centered' role='dialog' aria-modal='true' aria-labelledby='f7-punish-title'>
        <form className='modal-content' onSubmit={submitPunish}>
          <div className='modal-header'><h3 id='f7-punish-title' className='modal-title'>{punish.kind==='kick'?'Кик по репорту':punish.kind==='ban'?'Бан по репорту':'Мут по репорту'}</h3><button type='button' className='btn-close' aria-label='Закрыть' disabled={busy} onClick={()=>setPunish(null)}/></div>
          <div className='modal-body'>
            <div className='fw-semibold'>{punish.report.targetName}</div><div className='font-monospace small text-secondary'>{punish.report.targetSteamId}</div>
            <label className='form-label mt-3' htmlFor='f7-punish-reason'>Причина</label><textarea id='f7-punish-reason' className='form-control' rows={4} maxLength={200} minLength={3} required value={reason} onChange={e=>setReason(sanitizeInputValue(e.target.value, 'multilineText'))}/>
            {(punish.kind==='ban'||punish.kind==='mute')&&<><label className='form-label mt-3' htmlFor='f7-punish-duration'>Срок</label><select id='f7-punish-duration' className='form-select' value={durationSeconds} onChange={e=>setDurationSeconds(Number(e.target.value))}>{durations.filter(item=>punish.kind!=='mute'||canMuteTemporary||item.value===0).map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></>}
          </div>
          <div className='modal-footer'><button type='button' className='btn btn-outline-secondary' disabled={busy} onClick={()=>setPunish(null)}>Отмена</button><button type='submit' className={'btn '+(punish.kind==='ban'?'btn-danger':'btn-primary')} disabled={busy||reason.trim().length<3}>{busy?'Отправка…':'Подтвердить'}</button></div>
        </form>
      </div>
    </div>}
  </section>
}
