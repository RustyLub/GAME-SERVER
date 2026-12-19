import { Outlet } from '@tanstack/react-router'
import { IconSearch } from '@tabler/icons-react'
import { AppSidebar } from '@/components/layout/app-sidebar'
import { LiveStatus, NotificationBell } from '@/components/layout/live-status'
import { SiteManager } from '@/components/layout/site-manager'
import { SearchProvider, useSearch } from '@/context/search-provider'
import { SiteProvider } from '@/context/site-provider'
import { LiveSyncProvider } from '@/lib/live-sync'
import { canUseArea, type AdminRole } from '@/components/layout/nav-config'

type AuthenticatedLayoutProps = { role: AdminRole; children?: React.ReactNode }

function SearchButton() {
  const { setOpen } = useSearch()
  return <button type="button" className="rl-search" onClick={() => setOpen(true)}><IconSearch size={16} /><span>Поиск по разделам</span><kbd>Ctrl K</kbd></button>
}

export function AuthenticatedLayout({ role, children }: AuthenticatedLayoutProps) {
  return (
    <SiteProvider>
      <LiveSyncProvider muted={canUseArea(role, 'server') ? [] : ['reports']}>
        <SearchProvider role={role}>
          <div className="page rl-admin-page">
            <AppSidebar role={role} />
            <div className="page-wrapper rl-page-wrapper">
              <header className="navbar navbar-expand-md d-print-none rl-topbar">
                <div className="container-fluid">
                  <SearchButton />
                  <div className="navbar-nav flex-row order-md-last ms-auto align-items-center gap-2">
                    <LiveStatus />
                    <NotificationBell />
                    <SiteManager role={role} />
                  </div>
                </div>
              </header>
              <div className="page-body rl-page-body">
                <div className="container-fluid">
                  {children ?? <Outlet />}
                </div>
              </div>
            </div>
          </div>
        </SearchProvider>
      </LiveSyncProvider>
    </SiteProvider>
  )
}
