import {
  IconActivity, IconBell, IconCalendarClock, IconClipboardList, IconCrown, IconFileText, IconHistory, IconLayoutDashboard,
  IconMessageCircle, IconServer, IconSettings, IconShieldLock, IconShoppingCart, IconTicket, IconUsers, IconUsersGroup,
} from '@tabler/icons-react'

export type AdminRole = 'owner' | 'admin' | 'moderator'
export type BadgeKey = 'unread' | 'supportUser' | 'supportOrder' | 'ordersPending' | 'reportsNew'
export type RestrictedArea = 'pages' | 'seo' | 'server'
export type NavItem = { label: string; to: string; icon: React.ElementType; min: AdminRole; badge?: BadgeKey; keywords?: string; area?: RestrictedArea }
export type NavGroup = { title: string; items: NavItem[] }

const rank: Record<AdminRole, number> = { moderator: 0, admin: 1, owner: 2 }
export const canSee = (role: AdminRole, min: AdminRole) => rank[role] >= rank[min]

/** The admin role is intentionally narrower: no pages/sections, SEO/settings or Rust server (incl. RCON). Mirrors the backend guard, which is authoritative. */
export const restrictedAreasFor = (role: AdminRole): RestrictedArea[] => role === 'admin' ? ['pages', 'seo', 'server'] : []
export const canUseArea = (role: AdminRole, area?: RestrictedArea) => !area || !restrictedAreasFor(role).includes(area)
export const canOpen = (role: AdminRole, item: Pick<NavItem, 'min' | 'area'>) => canSee(role, item.min) && canUseArea(role, item.area)
/** Route prefixes that belong to a restricted area, used to bounce direct URL visits. */
export const areaByPath: Record<string, RestrictedArea> = { '/content': 'pages', '/settings': 'seo', '/server': 'server' }

/** Single source of truth for the sidebar and the Ctrl+K command palette. Backend still enforces every permission. */
export const navGroups: NavGroup[] = [
  { title: 'Обзор', items: [
    { label: 'Дашборд', to: '/', icon: IconLayoutDashboard, min: 'moderator', keywords: 'главная обзор статистика' },
    { label: 'Лента активности', to: '/activity', icon: IconActivity, min: 'moderator', badge: 'unread', keywords: 'события новые обращения заказы' },
  ] },
  { title: 'Игроки и поддержка', items: [
    { label: 'Игроки', to: '/users', icon: IconUsers, min: 'moderator', keywords: 'пользователи баны роли' },
    { label: 'Чаты пользователей', to: '/support-users', icon: IconMessageCircle, min: 'moderator', badge: 'supportUser', keywords: 'обращения поддержка тикеты' },
    { label: 'Чаты заказов', to: '/support-orders', icon: IconMessageCircle, min: 'moderator', badge: 'supportOrder', keywords: 'обращения по заказам' },
    { label: 'Кланы', to: '/clans', icon: IconUsersGroup, min: 'admin' },
    { label: 'Логи игроков', to: '/user-logs', icon: IconHistory, min: 'admin' },
  ] },
  { title: 'Магазин', items: [
    { label: 'Заказы', to: '/orders', icon: IconShoppingCart, min: 'moderator', badge: 'ordersPending', keywords: 'оплата платежи' },
    { label: 'VIP', to: '/vip', icon: IconCrown, min: 'owner' },
    { label: 'Промокоды', to: '/promos', icon: IconTicket, min: 'admin' },
  ] },
  { title: 'Сайт', items: [
    { label: 'Страницы и секции', to: '/content', icon: IconFileText, min: 'admin', area: 'pages', keywords: 'cms контент новости' },
    { label: 'Уведомления сайта', to: '/notifications', icon: IconBell, min: 'admin' },
    { label: 'Настройки и SEO', to: '/settings', icon: IconSettings, min: 'admin', area: 'seo', keywords: 'бэкап техработы api' },
  ] },
  { title: 'Игровой сервер', items: [
    { label: 'Сервер Rust', to: '/server', icon: IconServer, min: 'moderator', area: 'server', badge: 'reportsNew', keywords: 'rcon репорты f7 игроки онлайн баны' },
    { label: 'История вайпов', to: '/wipes', icon: IconCalendarClock, min: 'owner' },
  ] },
  { title: 'Безопасность', items: [
    { label: 'Мониторинг и IP-логи', to: '/private-logs', icon: IconShieldLock, min: 'admin', keywords: 'ip посетители антифрод' },
    { label: 'Журнал аудита', to: '/audit', icon: IconClipboardList, min: 'admin' },
  ] },
]
