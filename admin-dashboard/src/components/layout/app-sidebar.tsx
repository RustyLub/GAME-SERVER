import { useLayout } from '@/context/layout-provider'
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarRail } from '@/components/ui/sidebar'
import { sidebarData } from './data/sidebar-data'
import { NavGroup } from './nav-group'
import { NavUser } from './nav-user'
import { TeamSwitcher } from './team-switcher'

const ownerOnly = ['/vip', '/orders', '/audit', '/wipes']
export function AppSidebar({ role }: { role: 'owner' | 'admin' }) {
  const { collapsible, variant } = useLayout()
  const groups = sidebarData.navGroups.map(group => ({
    ...group,
    items: group.items.filter(item => {
      if (!item.url) return true
      return role === 'owner' || !ownerOnly.includes(item.url)
    }),
  }))
  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      <SidebarHeader><TeamSwitcher teams={sidebarData.teams} /></SidebarHeader>
      <SidebarContent>{groups.map(props => <NavGroup key={props.title} {...props} />)}</SidebarContent>
      <SidebarFooter><NavUser /></SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
