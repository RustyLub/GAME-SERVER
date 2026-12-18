import { useCallback, useEffect, useMemo, useState } from 'react'
import { IconRefresh, IconSearch, IconUsers } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'
import { useAdminAutoRefresh } from '@/hooks/use-admin-auto-refresh'

type ClanBase = {
  id: string
  name: string
  tag: string
  description: string
  owner_user_id: string
  created_at: string
  updated_at: string
  logoUrl: string | null
}
type ClanSummary = ClanBase & { memberCount: number }
type ClanMember = {
  userId: string
  role: 'owner' | 'deputy' | 'member'
  joinedAt: string
  displayName: string
  avatarUrl: string | null
  steamId64: string | null
  publicId: string | null
}
type ClanDetail = { clan: ClanBase; members: ClanMember[] }
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleString('ru-RU') : '—'
const roleLabels: Record<ClanMember['role'], string> = { owner: 'Владелец', deputy: 'Заместитель', member: 'Участник' }

export function ClansAdminPage() {
  const [rows, setRows] = useState<ClanSummary[]>([])
  const [selected, setSelected] = useState<ClanDetail | null>(null)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await apiFetch<{ clans: ClanSummary[] }>('/clans')
      setRows(Array.isArray(result.clans) ? result.clans : [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить список кланов')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])
  useAdminAutoRefresh(load)
  useEffect(() => {
    const clanId=selected?.clan.id
    if(!clanId)return
    const timer=window.setInterval(()=>{void apiFetch<ClanDetail>('/clans/'+encodeURIComponent(clanId)).then(setSelected).catch(()=>{})},30000)
    return()=>window.clearInterval(timer)
  },[selected?.clan.id])

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return rows
    return rows.filter(clan =>
      clan.name.toLocaleLowerCase().includes(needle) ||
      clan.tag.toLocaleLowerCase().includes(needle) ||
      clan.owner_user_id.toLocaleLowerCase().includes(needle) ||
      clan.id.toLocaleLowerCase().includes(needle)
    )
  }, [rows, query])

  const totalMembers = useMemo(() => rows.reduce((sum, clan) => sum + (Number(clan.memberCount) || 0), 0), [rows])

  async function openClan(id: string) {
    setDetailLoading(true)
    setError('')
    try {
      setSelected(await apiFetch<ClanDetail>('/clans/' + encodeURIComponent(id)))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось открыть карточку клана')
    } finally {
      setDetailLoading(false)
    }
  }

  return <div className="rl-clans-admin-module">
    <div className="page-header mb-3">
      <div className="row align-items-center g-2">
        <div className="col">
          <div className="page-pretitle">Сообщество / Rusty.Lub</div>
          <h2 className="page-title">Кланы</h2>
          <div className="text-secondary">Список кланов сайта и состав участников. Данные загружаются из действующей системы кланов.</div>
        </div>
        <div className="col-auto">
          <button type="button" className="btn btn-outline-secondary" onClick={() => void load()} disabled={loading}>
            <IconRefresh size={18}/> Обновить
          </button>
        </div>
      </div>
    </div>

    {error && <div className="alert alert-danger" role="alert">{error}</div>}

    <div className="row row-cards mb-3">
      <div className="col-sm-6 col-xl-4"><div className="card"><div className="card-body"><div className="subheader">Всего кланов</div><div className="h1 mb-0">{rows.length}</div></div></div></div>
      <div className="col-sm-6 col-xl-4"><div className="card"><div className="card-body"><div className="subheader">Участников</div><div className="h1 mb-0">{totalMembers}</div></div></div></div>
      <div className="col-sm-6 col-xl-4"><div className="card"><div className="card-body"><div className="subheader">Найдено</div><div className="h1 mb-0">{filtered.length}</div></div></div></div>
    </div>

    <div className="row g-3 align-items-start">
      <div className="col-12 col-xl-5">
        <div className="card">
          <div className="card-header"><h3 className="card-title">Каталог кланов</h3><span className="badge bg-secondary-lt ms-auto">{rows.length}</span></div>
          <div className="card-body border-bottom">
            <div className="input-group">
              <span className="input-group-text"><IconSearch size={18}/></span>
              <input className="form-control" value={query} onChange={event => setQuery(event.target.value)} placeholder="Название, тег или ID владельца" aria-label="Поиск кланов"/>
            </div>
          </div>
          <div className="list-group list-group-flush">
            {filtered.map(clan => <button key={clan.id} type="button" className={'list-group-item list-group-item-action text-start ' + (selected?.clan.id === clan.id ? 'active' : '')} onClick={() => void openClan(clan.id)}>
              <div className="d-flex align-items-center gap-3">
                {clan.logoUrl ? <span className="avatar" style={{ backgroundImage: 'url(' + clan.logoUrl + ')' }}/> : <span className="avatar bg-primary-lt text-primary fw-bold">{clan.tag.slice(0, 3)}</span>}
                <div className="min-w-0 flex-fill">
                  <div className="d-flex align-items-center gap-2"><strong className="text-truncate">{clan.name}</strong><span className="badge bg-secondary-lt">[{clan.tag}]</span></div>
                  <div className="small text-secondary">{clan.memberCount} участников · Создан {date(clan.created_at)}</div>
                </div>
              </div>
            </button>)}
            {!filtered.length && <div className="p-4 text-center text-secondary">{loading ? 'Загрузка кланов…' : 'Кланы не найдены.'}</div>}
          </div>
        </div>
      </div>

      <div className="col-12 col-xl-7">
        <div className="card">
          <div className="card-header"><h3 className="card-title">Состав клана</h3>{selected && <span className="badge bg-secondary-lt ms-auto">{selected.members.length} участников</span>}</div>
          {selected ? <>
            <div className="card-body border-bottom">
              <div className="d-flex align-items-center gap-3">
                {selected.clan.logoUrl ? <img src={selected.clan.logoUrl} alt="" className="avatar avatar-xl"/> : <span className="avatar avatar-xl bg-primary-lt text-primary fw-bold">{selected.clan.tag.slice(0, 3)}</span>}
                <div className="min-w-0">
                  <div className="text-secondary small">[{selected.clan.tag}]</div>
                  <h3 className="mb-1">{selected.clan.name}</h3>
                  <div className="text-secondary small">{selected.clan.description || 'Описание не добавлено.'}</div>
                </div>
              </div>
              <div className="row g-2 mt-3">
                <div className="col-sm-6"><div className="text-secondary small">ID клана</div><code>{selected.clan.id}</code></div>
                <div className="col-sm-6"><div className="text-secondary small">ID владельца</div><code>{selected.clan.owner_user_id}</code></div>
                <div className="col-sm-6"><div className="text-secondary small">Создан</div><strong>{date(selected.clan.created_at)}</strong></div>
                <div className="col-sm-6"><div className="text-secondary small">Обновлён</div><strong>{date(selected.clan.updated_at)}</strong></div>
              </div>
            </div>
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead><tr><th>Игрок</th><th>SteamID64</th><th>Роль</th><th>Вступил</th></tr></thead>
                <tbody>
                  {selected.members.map(member => <tr key={member.userId}>
                    <td><div className="d-flex align-items-center gap-2">{member.avatarUrl ? <span className="avatar" style={{ backgroundImage: 'url(' + member.avatarUrl + ')' }}/> : <span className="avatar"><IconUsers size={16}/></span>}<div><div className="fw-semibold">{member.displayName}</div>{member.publicId && <a className="small text-secondary" href={'/profile/' + encodeURIComponent(member.publicId)} target="_blank" rel="noreferrer">Профиль</a>}</div></div></td>
                    <td className="font-monospace small">{member.steamId64 || '—'}</td>
                    <td><span className="badge bg-secondary-lt">{roleLabels[member.role] || member.role}</span></td>
                    <td className="text-secondary small">{date(member.joinedAt)}</td>
                  </tr>)}
                  {!selected.members.length && <tr><td colSpan={4} className="text-center text-secondary py-4">Участников нет.</td></tr>}
                </tbody>
              </table>
            </div>
          </> : <div className="card-body text-center text-secondary py-5">
            <IconUsers size={32} className="mb-2"/>
            <div>{detailLoading ? 'Загрузка карточки клана…' : 'Выберите клан, чтобы посмотреть его состав.'}</div>
          </div>}
          <div className="card-footer d-flex flex-wrap justify-content-between align-items-center gap-2">
            <span className="small text-secondary">Режим просмотра. Глобальное управление кланами пока не предоставлено серверным API.</span>
            <a className="btn btn-outline-secondary btn-sm" href="/clans" target="_blank" rel="noreferrer">Открыть раздел сайта</a>
          </div>
        </div>
      </div>
    </div>
  </div>
}
