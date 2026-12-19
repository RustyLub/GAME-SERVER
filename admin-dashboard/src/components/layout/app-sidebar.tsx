import { useState } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { IconMenu2, IconWorld, IconX } from '@tabler/icons-react'
import { useLive } from '@/lib/live-sync'
import { canSee, navGroups, type AdminRole, type BadgeKey } from './nav-config'

export function useNavBadges(): Record<BadgeKey, number> {
  const { snapshot, unread } = useLive()
  return {
    unread,
    supportUser: snapshot?.counters.supportOpenUser ?? 0,
    supportOrder: snapshot?.counters.supportOpenOrder ?? 0,
    ordersPending: snapshot?.counters.ordersPending ?? 0,
    reportsNew: snapshot?.counters.reportsNew ?? 0,
  }
}

export function AppSidebar({ role }: { role: AdminRole }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const pathname = useRouterState({ select: state => state.location.pathname })
  const badges = useNavBadges()
  const isActive = (to: string) => to === '/' ? /^\/(admin-v2\/?)?$/.test(pathname) : pathname.replace(/\/$/, '').endsWith(to)
  return (
    <aside className={`navbar navbar-vertical navbar-expand-lg rl-sidebar ${mobileOpen ? 'rl-sidebar-open' : ''}`}>
      <div className="container-fluid">
        <h1 className="navbar-brand">
          <Link to="/" className="rl-brand">
            <img src="/brand/rustylub-logo.jpeg" alt="" className="rl-brand-logo" />
            <span><strong>Rusty.Lub</strong><small>Центр управления</small></span>
          </Link>
        </h1>
        <button type="button" className="btn btn-icon btn-outline-secondary d-lg-none ms-auto" aria-label={mobileOpen ? 'Закрыть меню' : 'Открыть меню'} aria-expanded={mobileOpen} aria-controls="sidebar-menu" onClick={() => setMobileOpen(value => !value)}>{mobileOpen ? <IconX size={20} /> : <IconMenu2 size={20} />}</button>
        <div className="navbar-collapse rl-sidebar-nav" id="sidebar-menu">
          <nav className="navbar-nav pt-lg-2">
            {navGroups.map(group => {
              const items = group.items.filter(item => canSee(role, item.min))
              if (!items.length) return null
              return <div className="rl-nav-group" key={group.title}>
                <div className="rl-nav-group-title">{group.title}</div>
                {items.map(item => {
                  const Icon = item.icon
                  const count = item.badge ? badges[item.badge] : 0
                  return <Link key={item.to} to={item.to} onClick={() => setMobileOpen(false)} className={`nav-link ${isActive(item.to) ? 'active' : ''}`}>
                    <span className="nav-link-icon"><Icon size={19} stroke={1.7} /></span>
                    <span className="nav-link-title">{item.label}</span>
                    {count > 0 && <span className={'rl-nav-badge ' + (item.badge === 'unread' ? 'is-accent' : '')}>{count > 99 ? '99+' : count}</span>}
                  </Link>
                })}
              </div>
            })}
          </nav>
        </div>
        <div className="rl-sidebar-footer"><IconWorld size={16} /> Мультисайтовая CMS <span className="ms-auto rl-role-chip">{role}</span></div>
      </div>
    </aside>
  )
}
