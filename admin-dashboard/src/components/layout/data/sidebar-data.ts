import {
  CalendarClock, ClipboardList, Crown, FileText, LayoutDashboard, Server, ShieldCheck, ShoppingCart, TicketPercent, Users,
} from 'lucide-react'
import { type SidebarData } from '../types'

export const sidebarData: SidebarData = {
  user: { name: 'Rusty.Lub', email: 'Steam account', avatar: '/brand/rustylub-logo.jpeg' },
  teams: [{ name: 'Rusty.Lub', logo: ShieldCheck, plan: 'Control Panel' }],
  navGroups: [{
    title: 'УПРАВЛЕНИЕ',
    items: [
      { title: 'Обзор', url: '/', icon: LayoutDashboard },
      { title: 'Игроки', url: '/users', icon: Users },
      { title: 'VIP', url: '/vip', icon: Crown },
      { title: 'Заказы', url: '/orders', icon: ShoppingCart },
      { title: 'Сервер', url: '/server', icon: Server },
      { title: 'История вайпов', url: '/wipes', icon: CalendarClock },
      { title: 'Промокоды', url: '/promos', icon: TicketPercent },
      { title: 'Контент сайта', url: '/content', icon: FileText },
      { title: 'Журнал действий', url: '/audit', icon: ClipboardList },
    ],
  }],
}
