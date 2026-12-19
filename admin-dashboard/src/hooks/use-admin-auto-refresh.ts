import { useEffect, useRef } from 'react'
import { useLiveRefresh, type LiveKind } from '@/lib/live-sync'

/** Refreshes the active admin view in foreground and background tabs without overlapping requests. */
export function useAdminAutoRefresh(refresh: () => unknown, enabled = true, intervalMs = 30_000, liveKinds: LiveKind[] = []) {
  // Reload immediately when the global live feed reports a change in one of these areas.
  useLiveRefresh(liveKinds, refresh, enabled && liveKinds.length > 0)
  const refreshRef = useRef(refresh)
  const runningRef = useRef(false)

  useEffect(() => { refreshRef.current = refresh }, [refresh])

  useEffect(() => {
    if (!enabled) return
    let active = true
    const run = () => {
      if (!active || runningRef.current) return
      runningRef.current = true
      void Promise.resolve(refreshRef.current()).catch(() => {}).finally(() => { runningRef.current = false })
    }
    const onVisibilityChange = () => { if (document.visibilityState === 'visible') run() }
    const timer = window.setInterval(run, intervalMs)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('online', run)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('online', run)
    }
  }, [enabled, intervalMs])
}
