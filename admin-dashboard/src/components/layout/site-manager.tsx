import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { IconChevronDown, IconLogout, IconMoon, IconPlus, IconSun, IconWorld } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'
import { auth } from '@/lib/firebase'
import { useTheme } from '@/context/theme-provider'
import { useSite } from '@/context/site-provider'

type CmsSite = { id: string; domain: string; name: string; status: 'active' | 'inactive'; createdAt: string | null }
const DEFAULT_SITE: CmsSite = { id: 'rusty-lub-online', domain: 'rusty-lub.online', name: 'Rusty.Lub', status: 'active', createdAt: null }

export function SiteManager({ role }: { role: 'owner' | 'admin' | 'moderator' }) {
  const [sites, setSites] = useState<CmsSite[]>([DEFAULT_SITE])
  const [error, setError] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [editingSite, setEditingSite] = useState<CmsSite | null>(null)
  const [editDomain, setEditDomain] = useState('')
  const [editName, setEditName] = useState('')
  const [domain, setDomain] = useState('')
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const navigate = useNavigate()
  const { theme, setTheme } = useTheme()
  const { activeSiteId, setActiveSiteId } = useSite()
  const activeId = activeSiteId
  const activeSite = sites.find(site => site.id === activeId) || sites[0] || DEFAULT_SITE
  const user = auth.currentUser
  const steamId = user?.uid.startsWith('steam_') ? user.uid.slice(6) : ''
  const displayName = user?.displayName || (steamId ? 'Steam ' + steamId : 'Администратор')
  const roleLabel = role === 'owner' ? 'Owner' : role === 'admin' ? 'Admin' : 'Moderator'

  async function loadSites() {
    setError('')
    try {
      const result = await apiFetch<{ sites: CmsSite[] }>('/cms/sites')
      const primary = (result.sites || []).find(site => site.id === DEFAULT_SITE.id) || DEFAULT_SITE
      setSites([primary, ...(result.sites || []).filter(site => site.id !== DEFAULT_SITE.id)])
      if (!(result.sites || []).some(site => site.id === activeSiteId)) setActiveSiteId(primary.id)
    } catch {
      setError('Не удалось загрузить список сайтов')
    }
  }

  useEffect(() => { void loadSites() }, [])

  function selectSite(siteId: string) { setActiveSiteId(siteId) }

  async function addSite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const result = await apiFetch<{ site: CmsSite }>('/cms/sites', { method: 'POST', body: { domain, name: name || domain } })
      setSites(current => [...current, result.site])
      setShowAdd(false)
      setDomain('')
      setName('')
      selectSite(result.site.id)
    } catch {
      setError('Не удалось добавить сайт. Проверьте домен и права доступа.')
    } finally {
      setSaving(false)
    }
  }

  async function saveSite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingSite) return
    setSaving(true)
    setError('')
    try {
      const result = await apiFetch<{ site: CmsSite }>('/cms/sites/' + encodeURIComponent(editingSite.id), {
        method: 'PATCH', body: { domain: editDomain, name: editName },
      })
      setSites(current => current.map(site => site.id === result.site.id ? result.site : site))
      setEditingSite(null)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось изменить сайт')
    } finally {
      setSaving(false)
    }
  }

  async function toggleSite(site: CmsSite) {
    const nextStatus = site.status === 'active' ? 'inactive' : 'active'
    if (site.id === 'rusty-lub-online' && nextStatus === 'inactive') return
    if (!window.confirm((nextStatus === 'inactive' ? 'Отключить ' : 'Включить ') + site.domain + '?')) return
    setSaving(true)
    setError('')
    try {
      const result = await apiFetch<{ site: CmsSite }>('/cms/sites/' + encodeURIComponent(site.id), {
        method: 'PATCH', body: { status: nextStatus },
      })
      setSites(current => current.map(item => item.id === result.site.id ? result.site : item))
      if (nextStatus === 'inactive' && activeSiteId === site.id) setActiveSiteId('rusty-lub-online')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось изменить статус сайта')
    } finally {
      setSaving(false)
    }
  }

  async function signOut() {
    try {
      await auth.signOut()
      await navigate({ to: '/sign-in', replace: true })
    } catch {
      setError('Не удалось завершить сессию. Повторите попытку.')
    }
  }

  return (
    <div className="rl-header-actions">
      <div className="dropdown">
        <button className="btn btn-outline-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false">
          <IconWorld size={18} className="me-2" />
          <span>{activeSite.name}</span>
          <IconChevronDown size={16} className="ms-2" />
        </button>
        <div className="dropdown-menu dropdown-menu-end">
          {sites.map(site => (
            <div key={site.id} className="dropdown-item d-flex align-items-center gap-2">
              <button type="button" className={`btn btn-link p-0 text-start flex-fill text-reset text-decoration-none ${site.id === activeId ? 'fw-bold' : ''}`} disabled={site.status !== 'active'} onClick={() => selectSite(site.id)}>
                <span className="d-block">{site.name}</span><small className="text-secondary">{site.domain}</small>
              </button>
              {site.status !== 'active' && <span className="badge bg-secondary">Отключён</span>}
              {role !== 'moderator' && <div className="btn-group btn-group-sm">
                <button type="button" className="btn btn-ghost-secondary" title="Редактировать домен" disabled={saving} onClick={() => { setEditingSite(site); setEditDomain(site.domain); setEditName(site.name) }}>Изменить</button>
                {site.id !== 'rusty-lub-online' && <button type="button" className="btn btn-ghost-secondary" title={site.status === 'active' ? 'Отключить сайт' : 'Включить сайт'} disabled={saving} onClick={() => void toggleSite(site)}>{site.status === 'active' ? 'Откл.' : 'Вкл.'}</button>}
              </div>}
            </div>
          ))}
          <div className="dropdown-divider" />
          {role !== 'moderator' && <button type="button" className="dropdown-item" onClick={() => setShowAdd(true)}><IconPlus size={16} className="me-2" />Подключить сайт</button>}
        </div>
      </div>
      <button className="btn btn-icon btn-outline-secondary" type="button" title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
        {theme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />}
      </button>
      <div className="dropdown">
        <button className="btn btn-ghost-secondary d-flex align-items-center gap-2" type="button" data-bs-toggle="dropdown" aria-expanded="false">
          <span className="avatar avatar-sm" style={{ backgroundImage: user?.photoURL ? `url(${user.photoURL})` : undefined }}>{!user?.photoURL && 'RL'}</span>
          <span className="text-start"><strong className="d-block">{displayName}</strong><small className="text-secondary d-block">{roleLabel} · {steamId || 'SteamID64 unavailable'}</small></span>
          <IconChevronDown size={16} />
        </button>
        <div className="dropdown-menu dropdown-menu-end">
          <div className="dropdown-header">{steamId || 'Steam session'}</div>
          <button type="button" className="dropdown-item text-danger" onClick={() => void signOut()}><IconLogout size={16} className="me-2" />Выйти</button>
        </div>
      </div>
      {error && <span className="text-danger small" role="alert">{error}</span>}
      {showAdd && role !== 'moderator' && (
        <div className="modal modal-blur show d-block" role="dialog" aria-modal="true" aria-labelledby="add-site-title">
          <div className="modal-dialog modal-dialog-centered">
            <form className="modal-content" onSubmit={addSite}>
              <div className="modal-header"><h3 className="modal-title" id="add-site-title">Подключить сайт</h3><button type="button" className="btn-close" aria-label="Закрыть" onClick={() => setShowAdd(false)} /></div>
              <div className="modal-body">
                <label className="form-label" htmlFor="site-domain">Домен</label>
                <input id="site-domain" className="form-control mb-3" placeholder="example.com" value={domain} onChange={event => setDomain(event.target.value)} required />
                <label className="form-label" htmlFor="site-name">Название</label>
                <input id="site-name" className="form-control" placeholder="Название проекта" value={name} onChange={event => setName(event.target.value)} />
                <p className="form-hint mt-2">Подключение регистрирует сайт в CMS. Сам домен и его DNS/деплой настраиваются отдельно.</p>
              </div>
              <div className="modal-footer"><button type="button" className="btn btn-link" onClick={() => setShowAdd(false)}>Отмена</button><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Сохранение…' : 'Добавить сайт'}</button></div>
            </form>
          </div>
        </div>
      )}
      {editingSite && role !== 'moderator' && (
        <div className="modal modal-blur show d-block" role="dialog" aria-modal="true" aria-labelledby="edit-site-title">
          <div className="modal-dialog modal-dialog-centered">
            <form className="modal-content" onSubmit={saveSite}>
              <div className="modal-header"><h3 className="modal-title" id="edit-site-title">Настройки сайта</h3><button type="button" className="btn-close" aria-label="Закрыть" onClick={() => setEditingSite(null)} /></div>
              <div className="modal-body">
                <label className="form-label" htmlFor="edit-site-domain">Домен</label>
                <input id="edit-site-domain" className="form-control mb-3" value={editDomain} onChange={event => setEditDomain(event.target.value)} required />
                <label className="form-label" htmlFor="edit-site-name">Название</label>
                <input id="edit-site-name" className="form-control" value={editName} onChange={event => setEditName(event.target.value)} required />
                {editingSite.id === 'rusty-lub-online' && <p className="form-hint mt-2">Основной сайт нельзя отключить. Для смены основного домена дополнительно потребуется обновить DNS и настройки Cloudflare.</p>}
              </div>
              <div className="modal-footer"><button type="button" className="btn btn-link" onClick={() => setEditingSite(null)}>Отмена</button><button type="submit" className="btn btn-primary" disabled={saving || !editDomain.trim() || !editName.trim()}>{saving ? 'Сохранение…' : 'Сохранить'}</button></div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
