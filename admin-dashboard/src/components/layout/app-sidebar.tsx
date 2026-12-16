import { Link, useRouterState } from '@tanstack/react-router'
import { IconActivity, IconArticle, IconChartBar, IconDatabase, IconHistory, IconLayoutDashboard, IconSettings, IconUsers, IconWorld } from '@tabler/icons-react'

type AdminRole = 'owner' | 'admin'
type NavItem = { label: string; to: string; icon: React.ElementType; disabled?: boolean; ownerOnly?: boolean }
type NavGroup = { title: string; items: NavItem[] }
const groups: NavGroup[] = [
  { title: 'ОБЗОР', items: [{ label: 'Дашборд и аналитика', to: '/', icon: IconLayoutDashboard }] },
  { title: 'УПРАВЛЕНИЕ САЙТОМ', items: [{ label: 'Страницы и секции', to: '/content', icon: IconArticle }] },
  { title: 'ПОЛЬЗОВАТЕЛИ', items: [{ label: 'Пользователи и RBAC', to: '/users', icon: IconUsers }] },
  { title: 'СИСТЕМА', items: [{ label: 'Настройки сайта и SEO', to: '/settings', icon: IconSettings, disabled: true }, { label: 'Аудит и бэкапы', to: '/audit', icon: IconHistory, ownerOnly: true }] },
]

export function AppSidebar({ role }: { role: AdminRole }) {
  const pathname = useRouterState({ select: state => state.location.pathname })
  return (
    <aside className="navbar navbar-vertical navbar-expand-lg navbar-dark rl-sidebar">
      <div className="container-fluid">
        <h1 className="navbar-brand navbar-brand-autodark">
          <Link to="/" className="text-decoration-none text-reset d-flex align-items-center gap-2">
            <span className="avatar avatar-sm bg-primary text-white">RL</span>
            <span><strong>Rusty.Lub</strong><small className="d-block text-secondary">CONTROL PANEL</small></span>
          </Link>
        </h1>
        <div className="collapse navbar-collapse show" id="sidebar-menu">
          <ul className="navbar-nav pt-lg-3">
            {groups.map(group => (
              <li className="nav-item" key={group.title}>
                <div className="rl-nav-group-title">{group.title}</div>
                {group.items.map(item => {
                  if (item.ownerOnly && role !== 'owner') return null
                  const Icon = item.icon
                  const active = item.to === '/' ? pathname === '/' || pathname === '/admin-v2/' || pathname === '/admin-v2' : pathname.endsWith(item.to)
                  return (
                    <div className="nav-item" key={item.to}>
                      {item.disabled ? (
                        <span className="nav-link disabled" aria-disabled="true" title="Модуль будет реализован на следующем этапе">
                          <span className="nav-link-icon"><Icon size={20} stroke={1.7} /></span>
                          <span className="nav-link-title">{item.label}</span>
                          <span className="badge bg-secondary-lt ms-auto">Этап 4</span>
                        </span>
                      ) : (
                        <Link to={item.to} className={`nav-link ${active ? 'active' : ''}`}>
                          <span className="nav-link-icon"><Icon size={20} stroke={1.7} /></span>
                          <span className="nav-link-title">{item.label}</span>
                        </Link>
                      )}
                    </div>
                  )
                })}
              </li>
            ))}
            <li className="nav-item mt-3">
              <div className="rl-nav-group-title">ДОПОЛНИТЕЛЬНО</div>
              <Link to="/server" className={`nav-link ${pathname.endsWith('/server') ? 'active' : ''}`}><span className="nav-link-icon"><IconActivity size={20} /></span><span className="nav-link-title">Сервер Rust</span></Link>
              {role === 'owner' && <Link to="/wipes" className="nav-link"><span className="nav-link-icon"><IconChartBar size={20} /></span><span className="nav-link-title">Статистика вайпов</span></Link>}
              {role === 'owner' && <Link to="/orders" className="nav-link"><span className="nav-link-icon"><IconDatabase size={20} /></span><span className="nav-link-title">Заказы</span></Link>}
            </li>
          </ul>
        </div>
        <div className="rl-sidebar-footer"><IconWorld size={16} /> Мультитенантная CMS <span className="ms-auto badge bg-green-lt">ONLINE</span></div>
      </div>
    </aside>
  )
}
