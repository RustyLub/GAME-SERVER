import { createContext, useContext, useMemo, useState } from 'react'

const DEFAULT_SITE_ID = 'rusty-lub-online'

type SiteContextValue = { activeSiteId: string; setActiveSiteId: (siteId: string) => void }
const SiteContext = createContext<SiteContextValue | null>(null)

export function SiteProvider({ children }: { children: React.ReactNode }) {
  const [activeSiteId, setActiveSiteIdState] = useState(() => {
    const url = new URL(window.location.href)
    const siteId = url.searchParams.get('siteId') || DEFAULT_SITE_ID
    if (!url.searchParams.has('siteId')) {
      url.searchParams.set('siteId', siteId)
      window.history.replaceState(null, '', url.toString())
    }
    return siteId
  })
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
