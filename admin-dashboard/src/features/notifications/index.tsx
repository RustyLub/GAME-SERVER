import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { IconBell, IconRefresh, IconSend } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'
import { useAdminAutoRefresh } from '@/hooks/use-admin-auto-refresh'

type Announcement = {
  id: string
  category: string
  titleRu: string
  bodyRu: string
  titleEn: string
  bodyEn: string
  href: string
  createdAt: string
}
type Draft = Omit<Announcement, 'id' | 'createdAt'>
const emptyDraft: Draft = {
  category: 'update',
  titleRu: '',
  bodyRu: '',
  titleEn: '',
  bodyEn: '',
  href: '/',
}
const categories = [
  ['update', 'Обновление сайта'],
  ['news', 'Новость'],
  ['system', 'Системное'],
  ['clan', 'Кланы'],
  ['vip', 'VIP'],
  ['support', 'Поддержка'],
  ['order', 'Заказы'],
] as const
const date = (value: string) => value ? new Date(value).toLocaleString('ru-RU') : '—'

export function NotificationsPage() {
  const [rows, setRows] = useState<Announcement[]>([])
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await apiFetch<{ announcements: Announcement[] }>('/cms/notifications/announcements')
      setRows(result.announcements || [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить уведомления')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])
  useAdminAutoRefresh(load)

  async function create(event: FormEvent) {
    event.preventDefault()
    if (saving || !draft.titleRu.trim() || !draft.titleEn.trim() || !draft.href.startsWith('/') || draft.href.startsWith('//')) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await apiFetch('/cms/notifications/announcements', { method: 'POST', body: draft })
      setDraft(emptyDraft)
      setNotice('Уведомление опубликовано. Оно появится в центре уведомлений пользователей.')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось опубликовать уведомление')
    } finally {
      setSaving(false)
    }
  }

  return <div className='rl-operations-module'>
    <div className='page-header mb-3'>
      <div className='row align-items-center g-2'>
        <div className='col'>
          <div className='page-pretitle'>Сайт / Коммуникации</div>
          <h2 className='page-title'>Уведомления сайта</h2>
          <div className='text-secondary'>Публикация общих уведомлений в центре уведомлений пользователей.</div>
        </div>
        <div className='col-auto'>
          <button type='button' className='btn btn-outline-secondary' onClick={() => void load()} disabled={loading}>
            <IconRefresh size={18}/> Обновить
          </button>
        </div>
      </div>
    </div>

    {error && <div className='alert alert-danger' role='alert'>{error}</div>}
    {notice && <div className='alert alert-success' role='status'>{notice}</div>}

    <div className='row g-3 align-items-start'>
      <div className='col-12 col-xl-5'>
        <form className='card' onSubmit={create}>
          <div className='card-header'><h3 className='card-title'><IconSend size={18} className='me-2'/>Новое уведомление</h3></div>
          <div className='card-body'>
            <label className='form-label' htmlFor='announcement-category'>Категория</label>
            <select id='announcement-category' className='form-select mb-3' value={draft.category} onChange={e => setDraft(value => ({ ...value, category: e.target.value }))}>
              {categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <label className='form-label' htmlFor='announcement-title-ru'>Заголовок на русском</label>
            <input id='announcement-title-ru' className='form-control mb-3' value={draft.titleRu} onChange={e => setDraft(value => ({ ...value, titleRu: e.target.value }))} maxLength={120} required/>
            <label className='form-label' htmlFor='announcement-body-ru'>Текст на русском</label>
            <textarea id='announcement-body-ru' className='form-control mb-3' rows={3} value={draft.bodyRu} onChange={e => setDraft(value => ({ ...value, bodyRu: e.target.value }))} maxLength={500}/>
            <label className='form-label' htmlFor='announcement-title-en'>Title in English</label>
            <input id='announcement-title-en' className='form-control mb-3' value={draft.titleEn} onChange={e => setDraft(value => ({ ...value, titleEn: e.target.value }))} maxLength={120} required/>
            <label className='form-label' htmlFor='announcement-body-en'>Text in English</label>
            <textarea id='announcement-body-en' className='form-control mb-3' rows={3} value={draft.bodyEn} onChange={e => setDraft(value => ({ ...value, bodyEn: e.target.value }))} maxLength={500}/>
            <label className='form-label' htmlFor='announcement-href'>Ссылка внутри сайта</label>
            <input id='announcement-href' className='form-control' value={draft.href} onChange={e => setDraft(value => ({ ...value, href: e.target.value }))} maxLength={500} pattern='/(?!/).*' placeholder='/news' required/>
            <div className='form-hint mt-2'>Указывай внутренний адрес, начинающийся с /, например /news или /store.</div>
          </div>
          <div className='card-footer text-end'>
            <button type='submit' className='btn btn-primary' disabled={saving || !draft.titleRu.trim() || !draft.titleEn.trim() || !draft.href.startsWith('/') || draft.href.startsWith('//')}>
              <IconSend size={17}/> {saving ? 'Публикация…' : 'Опубликовать'}
            </button>
          </div>
        </form>
      </div>
      <div className='col-12 col-xl-7'>
        <div className='card'>
          <div className='card-header'><h3 className='card-title'><IconBell size={18} className='me-2'/>Опубликованные уведомления</h3><span className='badge bg-secondary-lt ms-auto'>{rows.length}</span></div>
          <div className='list-group list-group-flush'>
            {rows.map(row => <article className='list-group-item' key={row.id}>
              <div className='d-flex flex-wrap justify-content-between align-items-start gap-2'>
                <div className='fw-semibold'>{row.titleRu}</div>
                <span className='badge bg-secondary-lt'>{categories.find(([value]) => value === row.category)?.[1] || row.category}</span>
              </div>
              {row.bodyRu && <p className='mb-2 mt-2 text-secondary'>{row.bodyRu}</p>}
              <div className='small text-secondary'>EN: {row.titleEn}{row.bodyEn ? ' — ' + row.bodyEn : ''}</div>
              <div className='d-flex flex-wrap justify-content-between gap-2 mt-2 small text-secondary'>
                <span>{row.href}</span><time>{date(row.createdAt)}</time>
              </div>
            </article>)}
            {!rows.length && <div className='p-4 text-center text-secondary'>{loading ? 'Загрузка уведомлений…' : 'Общих уведомлений пока нет.'}</div>}
          </div>
        </div>
      </div>
    </div>
  </div>
}
