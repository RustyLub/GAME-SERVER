import { useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { IconBell, IconRefresh, IconWifiOff } from '@tabler/icons-react'
import { LIVE_POLL_MS, useLive, type LiveEvent } from '@/lib/live-sync'

export const timeAgo = (value: string | number | null | undefined, now = Date.now()) => {
  const time = typeof value === 'number' ? value : value ? Date.parse(value) : NaN
  if (!Number.isFinite(time)) return '—'
  const seconds = Math.max(0, Math.round((now - time) / 1000))
  if (seconds < 10) return 'только что'
  if (seconds < 60) return seconds + ' с назад'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return minutes + ' мин назад'
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours + ' ч назад'
  return Math.floor(hours / 24) + ' дн назад'
}

/** Re-renders every few seconds so relative times stay honest. */
export function useTick(ms = 5000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(timer) }, [ms])
  return now
}

export function LiveStatus() {
  const { status, lastSyncAt, syncing, refresh } = useLive()
  const now = useTick()
  const stale = lastSyncAt !== null && now - lastSyncAt > LIVE_POLL_MS * 3
  const offline = status === 'error' || stale
  return <button type="button" className={'rl-live ' + (offline ? 'is-offline' : '')} onClick={() => void refresh()} title="Данные с сайта обновляются автоматически каждые 15 секунд. Нажмите, чтобы обновить сейчас.">
    {offline ? <IconWifiOff size={16} /> : <span className={'rl-live-dot ' + (syncing ? 'is-syncing' : '')} />}
    <span className="rl-live-text">{status === 'loading' ? 'Подключение…' : offline ? 'Нет связи с сайтом' : 'Синхронизировано · ' + timeAgo(lastSyncAt, now)}</span>
    <IconRefresh size={15} className={syncing ? 'icon-spin' : ''} />
  </button>
}

const toneClass = { success: 'bg-success', warning: 'bg-warning', info: 'bg-azure', danger: 'bg-danger' } as const
export function EventRow({ event, now, onClick }: { event: LiveEvent; now: number; onClick?: () => void }) {
  return <Link to={event.href} onClick={onClick} className="rl-event">
    <span className={'rl-event-dot ' + toneClass[event.tone]} />
    <span className="rl-event-body"><strong>{event.title}</strong><span>{event.detail}</span></span>
    <time>{timeAgo(event.at, now)}</time>
  </Link>
}

export function NotificationBell() {
  const { events, unread, markAllRead } = useLive()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const now = useTick()
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false) }
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  return <div className="rl-bell" ref={ref}>
    <button type="button" className="btn btn-icon btn-outline-secondary position-relative" aria-label="События сайта" aria-expanded={open} onClick={() => { setOpen(value => !value); if (!open) markAllRead() }}>
      <IconBell size={18} />
      {unread > 0 && <span className="rl-bell-badge">{unread > 99 ? '99+' : unread}</span>}
    </button>
    {open && <div className="rl-bell-panel" role="dialog" aria-label="Последние события">
      <div className="rl-bell-head"><strong>Новое на сайте</strong><Link to="/activity" onClick={() => setOpen(false)}>Вся лента</Link></div>
      <div className="rl-bell-list">
        {events.slice(0, 8).map(event => <EventRow key={event.id} event={event} now={now} onClick={() => setOpen(false)} />)}
        {!events.length && <div className="rl-empty">С момента входа новых событий не было.<br />Панель сама проверяет сайт каждые 15 секунд.</div>}
      </div>
    </div>}
  </div>
}
