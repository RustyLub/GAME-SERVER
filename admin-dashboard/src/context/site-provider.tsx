import { createContext, useContext, useMemo, useState } from 'react'

type SiteContextValue = { activeSiteId: string; setActiveSiteId: (siteId: string) => void }
const SiteContext = createContext<SiteContextValue | null>(null)

export function SiteProvider({ children }: { children: React.ReactNode }) {
  const [activeSiteId, setActiveSiteIdState] = useState(() => new URLSearchParams(window.location.search).get('siteId') || 'rusty-lub-online')
  const setActiveSiteId = (siteId: string) => {
    const url = new URL(window.location.href)
    url.searchParams.set('siteId', siteId)
    window.history.replaceState(null, '', url.toString())
    setActiveSiteIdState(siteId)
    window.location.reload()
  }
  const value = useMemo(() => ({ activeSiteId, setActiveSiteId }), [activeSiteId])
  return <SiteContext value={value}>{children}</SiteContext>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSite() {
  const context = useContext(SiteContext)
  if (!context) throw new Error('useSite must be used within SiteProvider')
  return context
}
