import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { IconMessageCircle, IconRefresh, IconSend, IconLock } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'

type Role = 'owner' | 'admin' | 'moderator'
type Status = 'open' | 'in_review' | 'waiting_user' | 'closed'
type Conversation = {
  id: string
  conversation_type: 'user' | 'order'
  user_id: string
  subject: string
  status: Status
  created_at: string
  last_message_at: string
  customer: { id: string; steam_id64: string; display_name: string | null } | null
}
type Message = {
  id: string
  sender_user_id: string | null
  sender_role: 'customer' | 'owner' | 'admin'
  message: string
  internal_only: boolean
  created_at: string
}
type ConversationDetail = Conversation & {
  messages: Message[]
  order: { id: string; status: string; product_type: string } | null
}
type Props = { role: Role }

const statuses: { value: 'all' | Status; label: string }[] = [
  { value: 'all', label: 'Все обращения' },
  { value: 'open', label: 'Новые' },
  { value: 'in_review', label: 'В работе' },
  { value: 'waiting_user', label: 'Ожидают пользователя' },
  { value: 'closed', label: 'Закрытые' },
]
const statusName: Record<Status, string> = {
  open: 'Новое',
  in_review: 'В работе',
  waiting_user: 'Ожидает пользователя',
  closed: 'Закрыто',
}
const dateLabel = (value?: string | null) => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
}
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить запрос'

export function SupportUsersPage({ role }: Props) {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [detail, setDetail] = useState<ConversationDetail | null>(null)
  const [statusFilter, setStatusFilter] = useState<'all' | Status>('all')
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState('')
  const [internalOnly, setInternalOnly] = useState(false)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const canManage = role === 'owner' || role === 'admin'

  const loadList = useCallback(async () => {
    try {
      const result = await apiFetch<{ conversations: Conversation[] }>('/cms/support/chats?type=user&status=' + statusFilter)
      const rows = Array.isArray(result.conversations) ? result.conversations : []
      setConversations(rows)
      setSelectedId(current => rows.some(row => row.id === current) ? current : rows[0]?.id || '')
      setError('')
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }, [statusFilter])

  const loadDetail = useCallback(async (id: string, quiet = false) => {
    if (!id) return
    if (!quiet) setDetailLoading(true)
    try {
      const result = await apiFetch<{ conversation: ConversationDetail }>('/cms/support/chats/' + encodeURIComponent(id))
      setDetail(result.conversation)
      setError('')
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      if (!quiet) setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadList()
    const timer = window.setInterval(() => { void loadList() }, 12000)
    return () => window.clearInterval(timer)
  }, [loadList])

  useEffect(() => {
    if (!selectedId) { setDetail(null); return }
    void loadDetail(selectedId)
    const timer = window.setInterval(() => { void loadDetail(selectedId, true) }, 6000)
    return () => window.clearInterval(timer)
  }, [selectedId, loadDetail])

  const filtered = useMemo(() => {
    const value = search.trim().toLocaleLowerCase('ru-RU')
    if (!value) return conversations
    return conversations.filter(row => [
      row.subject,
      row.customer?.display_name || '',
      row.customer?.steam_id64 || '',
    ].some(part => part.toLocaleLowerCase('ru-RU').includes(value)))
  }, [conversations, search])
  const openCount = conversations.filter(row => row.status === 'open').length

  async function sendReply(event: FormEvent) {
    event.preventDefault()
    const message = draft.trim()
    if (!selectedId || !message || busy || !canManage) return
    setBusy(true); setError(''); setNotice('')
    try {
      await apiFetch('/cms/support/chats/' + encodeURIComponent(selectedId) + '/reply', {
        method: 'POST',
        body: { message, internalOnly },
      })
      setDraft('')
      setNotice(internalOnly ? 'Внутренняя заметка сохранена.' : 'Ответ отправлен пользователю.')
      await Promise.all([loadDetail(selectedId, true), loadList()])
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  async function changeStatus(status: Status) {
    if (!selectedId || !canManage || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      await apiFetch('/cms/support/chats/' + encodeURIComponent(selectedId), { method: 'PATCH', body: { status } })
      setNotice('Статус обращения обновлён.')
      await Promise.all([loadDetail(selectedId, true), loadList()])
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const refresh = async () => {
    await loadList()
    if (selectedId) await loadDetail(selectedId, true)
  }

  return <div className="rl-support-users">
    <div className="page-header mb-3">
      <div className="row align-items-center">
        <div className="col">
          <div className="page-pretitle">ПОЛЬЗОВАТЕЛИ</div>
          <h2 className="page-title">Чаты пользователей</h2>
          <div className="text-secondary">Общие обращения с сайта. Переписки по заказам находятся в карточках заказов.</div>
        </div>
        <div className="col-auto">
          <button className="btn btn-outline-secondary" onClick={() => void refresh()} disabled={loading || detailLoading}>
            <IconRefresh size={18} className={loading || detailLoading ? 'icon-spin' : ''}/> Обновить
          </button>
        </div>
      </div>
    </div>

    {error && <div className="alert alert-danger" role="alert">{error}</div>}
    {notice && <div className="alert alert-success" role="status">{notice}</div>}

    <div className="row g-3">
      <div className="col-12 col-xl-4">
        <section className="card h-100">
          <div className="card-header">
            <h3 className="card-title"><IconMessageCircle size={19} className="me-2"/>Обращения</h3>
            <span className="badge bg-secondary-lt ms-auto">{conversations.length} · новых {openCount}</span>
          </div>
          <div className="card-body border-bottom">
            <input className="form-control mb-2" value={search} onChange={event => setSearch(event.target.value)} placeholder="Поиск по нику, SteamID или теме" aria-label="Поиск обращений"/>
            <select className="form-select" value={statusFilter} onChange={event => setStatusFilter(event.target.value as 'all' | Status)} aria-label="Фильтр по статусу">
              {statuses.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </div>
          <div className="rl-support-users-list">
            {loading && !conversations.length && <div className="p-4 text-secondary text-center">Загрузка обращений…</div>}
            {!loading && !filtered.length && <div className="p-4 text-secondary text-center">Обращений не найдено.</div>}
            {filtered.map(row => <button
              type="button"
              key={row.id}
              onClick={() => { setSelectedId(row.id); setNotice('') }}
              className={'rl-support-users-item' + (selectedId === row.id ? ' is-active' : '')}
            >
              <span className="d-flex justify-content-between align-items-start gap-2">
                <strong className="text-truncate">{row.customer?.display_name || row.customer?.steam_id64 || 'Пользователь'}</strong>
                <time className="text-secondary small text-nowrap">{dateLabel(row.last_message_at)}</time>
              </span>
              <span className="d-block text-secondary small text-truncate mt-1">{row.subject}</span>
              <span className="d-flex justify-content-between align-items-center gap-2 mt-2">
                <span className="text-secondary small text-truncate">{row.customer?.steam_id64 || 'Steam ID недоступен'}</span>
                <span className={'badge ' + (row.status === 'open' ? 'bg-danger-lt' : row.status === 'closed' ? 'bg-secondary-lt' : 'bg-primary-lt')}>{statusName[row.status]}</span>
              </span>
            </button>)}
          </div>
        </section>
      </div>

      <div className="col-12 col-xl-8">
        <section className="card h-100">
          {!selectedId && <div className="card-body d-flex align-items-center justify-content-center text-secondary" style={{ minHeight: 420 }}>Выберите обращение слева.</div>}
          {selectedId && detailLoading && !detail && <div className="card-body text-secondary">Загрузка переписки…</div>}
          {detail && detail.id === selectedId && <>
            <div className="card-header align-items-start">
              <div className="min-w-0">
                <h3 className="card-title text-break">{detail.subject}</h3>
                <div className="text-secondary small mt-1">{detail.customer?.display_name || 'Пользователь'} · <span className="font-monospace">{detail.customer?.steam_id64 || '—'}</span></div>
                <div className="text-secondary small">Создано: {dateLabel(detail.created_at)} · Последнее сообщение: {dateLabel(detail.last_message_at)}</div>
              </div>
              <span className="badge bg-secondary-lt ms-auto">{statusName[detail.status]}</span>
            </div>
            {canManage && <div className="card-body border-bottom py-2">
              <div className="d-flex flex-wrap gap-2">
                {(['open', 'in_review', 'waiting_user', 'closed'] as Status[]).map(status => <button key={status} type="button" className="btn btn-sm btn-outline-secondary" disabled={busy || detail.status === status} onClick={() => void changeStatus(status)}>{statusName[status]}</button>)}
              </div>
            </div>}
            <div className="card-body rl-support-users-messages">
              {detail.messages.map(item => <article key={item.id} className={'rl-support-users-message ' + (item.internal_only ? 'is-internal' : item.sender_role === 'customer' ? 'is-customer' : 'is-staff')}>
                <div className="d-flex flex-wrap justify-content-between gap-2 small text-secondary">
                  <strong className="text-body">{item.internal_only ? 'Внутренняя заметка' : item.sender_role === 'customer' ? (detail.customer?.display_name || 'Пользователь') : item.sender_role === 'owner' ? 'Владелец' : 'Администратор'}</strong>
                  <time>{dateLabel(item.created_at)}</time>
                </div>
                <p className="mb-0 mt-2 text-break" style={{ whiteSpace: 'pre-wrap' }}>{item.message}</p>
              </article>)}
              {!detail.messages.length && <div className="text-center text-secondary py-4">Сообщений пока нет.</div>}
            </div>
            {canManage
              ? <form className="card-body border-top" onSubmit={sendReply}>
                  <label className="form-check mb-2">
                    <input className="form-check-input" type="checkbox" checked={internalOnly} onChange={event => setInternalOnly(event.target.checked)}/>
                    <span className="form-check-label d-flex align-items-center gap-1"><IconLock size={15}/> Внутренняя заметка — не видна пользователю</span>
                  </label>
                  <textarea className="form-control mb-2" rows={3} maxLength={2000} value={draft} onChange={event => setDraft(event.target.value)} placeholder={internalOnly ? 'Заметка для администрации…' : 'Ответ пользователю…'} disabled={detail.status === 'closed' || busy}/>
                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
                    {detail.status === 'closed' ? <span className="text-secondary small">Чтобы ответить, сначала откройте обращение.</span> : <span className="text-secondary small">{draft.length} / 2000</span>}
                    <button className="btn btn-primary" type="submit" disabled={!draft.trim() || busy || detail.status === 'closed'}><IconSend size={17}/> {busy ? 'Отправка…' : internalOnly ? 'Сохранить заметку' : 'Отправить ответ'}</button>
                  </div>
                </form>
              : <div className="card-body border-top text-secondary small">У вашей роли есть доступ только к просмотру переписки.</div>}
          </>}
        </section>
      </div>
    </div>
  </div>
}
