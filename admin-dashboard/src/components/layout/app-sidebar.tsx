import { useState } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { IconActivity, IconArticle, IconChartBar, IconDatabase, IconHistory, IconLayoutDashboard, IconSettings, IconUsers, IconWorld, IconTicket, IconCrown, IconShieldCheck, IconMessageCircle, IconMenu2, IconX } from '@tabler/icons-react'

type AdminRole = 'owner' | 'admin' | 'moderator'
type NavItem = { label: string; to: string; icon: React.ElementType; ownerOnly?: boolean; adminOnly?: boolean }
type NavGroup = { title: string; items: NavItem[] }
const groups: NavGroup[] = [
  { title: 'ОБЗОР', items: [{ label: 'Дашборд и аналитика', to: '/', icon: IconLayoutDashboard }] },
  { title: 'УПРАВЛЕНИЕ САЙТОМ', items: [{ label: 'Страницы и секции', to: '/content', icon: IconArticle }] },
  { title: 'ПОЛЬЗОВАТЕЛИ', items: [{ label: 'Пользователи и RBAC', to: '/users', icon: IconUsers }, { label: 'Чаты пользователей', to: '/support-users', icon: IconMessageCircle }, { label: 'Чаты заказов', to: '/support-orders', icon: IconMessageCircle }, { label: 'Логи юзеров', to: '/user-logs', icon: IconHistory, adminOnly: true }] },
  { title: 'СИСТЕМА', items: [{ label: 'Настройки сайта и SEO', to: '/settings', icon: IconSettings }, { label: 'Журнал аудита', to: '/audit', icon: IconHistory }, { label: 'Мониторинг и IP-логи', to: '/private-logs', icon: IconShieldCheck, adminOnly: true }] },
]

export function AppSidebar({ role }: { role: AdminRole }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const pathname = useRouterState({ select: state => state.location.pathname })
  return (
    <aside className={`navbar navbar-vertical navbar-expand-lg navbar-dark rl-sidebar ${mobileOpen ? "rl-sidebar-open" : ""}`}>
      <div className="container-fluid">
        <h1 className="navbar-brand navbar-brand-autodark">
          <Link to="/" className="text-decoration-none text-reset d-flex align-items-center gap-2">
            <span className="avatar avatar-sm bg-primary text-white">RL</span>
            <span><strong>Rusty.Lub</strong><small className="d-block text-secondary">CONTROL PANEL</small></span>
          </Link>
        </h1>
        <button type="button" className="btn btn-icon btn-outline-secondary d-lg-none ms-auto" aria-label={mobileOpen ? "Закрыть меню" : "Открыть меню"} aria-expanded={mobileOpen} aria-controls="sidebar-menu" onClick={() => setMobileOpen(value => !value)}>{mobileOpen ? <IconX size={20} /> : <IconMenu2 size={20} />}</button>
        <div className="navbar-collapse rl-sidebar-nav" id="sidebar-menu">
          <ul className="navbar-nav pt-lg-3">
            {groups.filter(group => role !== 'moderator' || ['ОБЗОР', 'ПОЛЬЗОВАТЕЛИ'].includes(group.title)).map(group => (
              <li className="nav-item" key={group.title}>
                <div className="rl-nav-group-title">{group.title}</div>
                {group.items.map(item => {
                  if (item.ownerOnly && role !== 'owner') return null
                  if (item.adminOnly && !['owner', 'admin'].includes(role)) return null
                  const Icon = item.icon
                  const active = item.to === '/' ? pathname === '/' || pathname === '/admin-v2/' || pathname === '/admin-v2' : pathname.endsWith(item.to)
                  return (
                    <div className="nav-item" key={item.to}>
                      <Link to={item.to} onClick={() => setMobileOpen(false)} className={`nav-link ${active ? 'active' : ''}`}>
                        <span className="nav-link-icon"><Icon size={20} stroke={1.7} /></span>
                        <span className="nav-link-title">{item.label}</span>
                      </Link>
                    </div>
                  )
                })}
              </li>
            ))}
            {role !== "moderator" && <li className="nav-item mt-3">
              <div className="rl-nav-group-title">ОПЕРАЦИИ</div>
              <Link to="/server" onClick={() => setMobileOpen(false)} className={`nav-link ${pathname.endsWith('/server') ? 'active' : ''}`}><span className="nav-link-icon"><IconActivity size={20} /></span><span className="nav-link-title">Сервер Rust</span></Link>
              {role === 'owner' && <Link to="/wipes" onClick={() => setMobileOpen(false)} className={`nav-link ${pathname.endsWith('/wipes') ? 'active' : ''}`}><span className="nav-link-icon"><IconChartBar size={20} /></span><span className="nav-link-title">История вайпов</span></Link>}
              <Link to="/promos" onClick={() => setMobileOpen(false)} className={`nav-link ${pathname.endsWith('/promos') ? 'active' : ''}`}><span className="nav-link-icon"><IconTicket size={20} /></span><span className="nav-link-title">Промокоды</span></Link>
              {role === 'owner' && <Link to="/vip" onClick={() => setMobileOpen(false)} className={`nav-link ${pathname.endsWith('/vip') ? 'active' : ''}`}><span className="nav-link-icon"><IconCrown size={20} /></span><span className="nav-link-title">VIP</span></Link>}
              {role === 'owner' && <Link to="/orders" onClick={() => setMobileOpen(false)} className={`nav-link ${pathname.endsWith('/orders') ? 'active' : ''}`}><span className="nav-link-icon"><IconDatabase size={20} /></span><span className="nav-link-title">Заказы</span></Link>}
            </li>}
          </ul>
        </div>
        <div className="rl-sidebar-footer"><IconWorld size={16} /> Мультитенантная CMS <span className="ms-auto badge bg-green-lt">ONLINE</span></div>
      </div>
    </aside>
  )
}
