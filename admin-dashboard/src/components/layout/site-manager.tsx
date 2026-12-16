import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { IconChevronDown, IconLogout, IconMoon, IconPlus, IconSun, IconWorld } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'
import { auth } from '@/lib/firebase'
import { useTheme } from '@/context/theme-provider'
import { useSite } from '@/context/site-provider'

type CmsSite = { id: string; domain: string; name: string; status: 'active' | 'inactive'; createdAt: string | null }

export function SiteManager({ role }: { role: 'owner' | 'admin' }) {
  const [sites, setSites] = useState<CmsSite[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [domain, setDomain] = useState('')
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const navigate = useNavigate()
  const { theme, setTheme } = useTheme()
  const { activeSiteId, setActiveSiteId } = useSite()
  const activeId = activeSiteId
  const activeId = useMemo(() => new URLSearchParams(window.location.search).get('siteId') || 'rusty-lub-online', [sites])
  const activeSite = sites.find(site => site.id === activeId) || sites.find(site => site.id === 'rusty-lub-online')
  const user = auth.currentUser
  const steamId = user?.uid.startsWith('steam_') ? user.uid.slice(6) : ''
  const displayName = user?.displayName || (steamId ? 'Steam ' + steamId : 'Администратор')

  async function loadSites() {
    setLoading(true)
    setError('')
    try {
      const result = await apiFetch<{ sites: CmsSite[] }>('/cms/sites')
      setSites(result.sites)
    } catch {
      setError('Не удалось загрузить список сайтов')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadSites() }, [])

  function selectSite(siteId: string) { setActiveSiteId(siteId) }

  function legacySelectSite(siteId: string) {
    const url = new URL(window.location.href)
    url.searchParams.set('siteId', siteId)
    window.location.assign(url.toString())
  }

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

  async function signOut() {
    await auth.signOut()
    await navigate({ to: '/sign-in', replace: true })
  }

  return (
    <div className="rl-header-actions">
      <div className="dropdown">
        <button className="btn btn-outline-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false">
          <IconWorld size={18} className="me-2" />
          <span>{loading ? 'Загрузка сайтов…' : activeSite?.name || 'Выбрать сайт'}</span>
          <IconChevronDown size={16} className="ms-2" />
        </button>
        <div className="dropdown-menu dropdown-menu-end">
          {sites.map(site => (
            <button key={site.id} type="button" className={`dropdown-item d-flex align-items-center justify-content-between ${site.id === activeId ? 'active' : ''}`} disabled={site.status !== 'active'} onClick={() => selectSite(site.id)}>
              <span><span className="d-block">{site.name}</span><small className="text-secondary">{site.domain}</small></span>
              {site.status !== 'active' && <span className="badge bg-secondary">Отключён</span>}
            </button>
          ))}
          <div className="dropdown-divider" />
          <button type="button" className="dropdown-item" onClick={() => setShowAdd(true)}><IconPlus size={16} className="me-2" />Подключить сайт</button>
        </div>
      </div>
      <button className="btn btn-icon btn-outline-secondary" type="button" title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
        {theme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />}
      </button>
      <div className="dropdown">
        <button className="btn btn-ghost-secondary d-flex align-items-center gap-2" type="button" data-bs-toggle="dropdown" aria-expanded="false">
          <span className="avatar avatar-sm" style={{ backgroundImage: user?.photoURL ? `url(${user.photoURL})` : undefined }}>{!user?.photoURL && 'RL'}</span>
          <span className="d-none d-lg-inline text-start"><strong className="d-block">{displayName}</strong><small className="text-secondary">Steam · {role === 'owner' ? 'Владелец' : 'Администратор'}</small></span>
          <IconChevronDown size={16} />
        </button>
        <div className="dropdown-menu dropdown-menu-end">
          <div className="dropdown-header">{steamId || 'Steam session'}</div>
          <button type="button" className="dropdown-item text-danger" onClick={() => void signOut()}><IconLogout size={16} className="me-2" />Выйти</button>
        </div>
      </div>
      {error && <span className="text-danger small" role="alert">{error}</span>}
      {showAdd && (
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
    </div>
  )
}
