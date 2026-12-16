import { Outlet } from '@tanstack/react-router'
import { AppSidebar } from '@/components/layout/app-sidebar'
import { SiteManager } from '@/components/layout/site-manager'\nimport { SiteProvider } from '@/context/site-provider'

type AdminRole = 'owner' | 'admin'
type AuthenticatedLayoutProps = { role: AdminRole; children?: React.ReactNode }

export function AuthenticatedLayout({ role, children }: AuthenticatedLayoutProps) {
  return (
    <div className="page rl-admin-page">
      <AppSidebar role={role} />
      <div className="page-wrapper rl-page-wrapper">
        <header className="navbar navbar-expand-md d-print-none rl-topbar">
          <div className="container-fluid">
            <div className="navbar-nav flex-row order-md-last ms-auto align-items-center gap-3">
              <SiteManager role={role} />
            </div>
            <div className="navbar-nav flex-row d-md-none">
              <button className="navbar-toggler" type="button" data-bs-toggle="collapse" data-bs-target="#sidebar-menu" aria-label="Открыть меню"><span className="navbar-toggler-icon" /></button>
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
  )
}
