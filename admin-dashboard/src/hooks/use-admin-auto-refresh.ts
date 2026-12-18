import { useEffect, useRef } from 'react'

/** Refreshes the active admin view while it is visible, without overlapping requests. */
export function useAdminAutoRefresh(refresh: () => unknown, enabled = true, intervalMs = 30_000) {
  const refreshRef = useRef(refresh)
  const runningRef = useRef(false)

  useEffect(() => { refreshRef.current = refresh }, [refresh])

  useEffect(() => {
    if (!enabled) return
    let active = true
    const run = () => {
      if (!active || document.visibilityState !== 'visible' || runningRef.current) return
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
