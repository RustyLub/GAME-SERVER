import {
  Activity, Bell, CalendarClock, ClipboardList, Crown, FileText, LayoutDashboard, MessageSquare, Server, Settings, ShieldCheck, ShoppingCart, TicketPercent, Users,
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
      { title: 'Чаты заказов', url: '/support-orders', icon: MessageSquare },
      { title: 'Чаты пользователей', url: '/support-users', icon: MessageSquare },
      { title: 'Сервер', url: '/server', icon: Server },
      { title: 'История вайпов', url: '/wipes', icon: CalendarClock },
      { title: 'Промокоды', url: '/promos', icon: TicketPercent },
      { title: 'Контент сайта', url: '/content', icon: FileText },
      { title: 'Уведомления сайта', url: '/notifications', icon: Bell },
      { title: 'Журнал действий', url: '/audit', icon: ClipboardList },
      { title: 'Мониторинг и IP-логи', url: '/private-logs', icon: Activity },
      { title: 'Настройки сайта', url: '/settings', icon: Settings },
    ],
  }],
}
