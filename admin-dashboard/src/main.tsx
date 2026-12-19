import { StrictMode } from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { Toaster } from 'sonner'
import { DirectionProvider } from './context/direction-provider'
import { FontProvider } from './context/font-provider'
import { ThemeProvider } from './context/theme-provider'
import { routeTree } from './routeTree.gen'
import { ApiError, apiBase } from './lib/api'
import { auth } from './lib/firebase'
import './styles/index.css'
import '@tabler/core/dist/css/tabler.min.css'
import '@tabler/core/dist/js/tabler.min.js'
import './styles/tabler-shell.css'
import './styles/rl-theme.css'

// Restore a nested route forwarded by the GitHub Pages root 404 fallback.
const deepLink = new URLSearchParams(window.location.search).get('adminPath')
if (deepLink) {
  const target = deepLink.startsWith('/') ? deepLink : '/' + deepLink
  window.history.replaceState(null, '', '/admin-v2' + target)
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchInterval: 30_000,
      refetchIntervalInBackground: true,
      refetchOnReconnect: true,
      retry: (count, error) => !(error instanceof ApiError && [401, 403].includes(error.status)) && count < 2,
      refetchOnWindowFocus: true,
    },
  },
})

const trackAdminPath = () => {
  try {
    let visitorSessionId = sessionStorage.getItem('rl-visitor-session') || ''
    if (!visitorSessionId) {
      visitorSessionId = crypto.randomUUID()
      sessionStorage.setItem('rl-visitor-session', visitorSessionId)
    }
    const path = window.location.pathname
    const screen = window.screen.width + 'x' + window.screen.height
    void (async () => {
      const token = await auth?.currentUser?.getIdToken().catch(() => '')
      void fetch(apiBase + '/public/track', {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'X-Visitor-Session': visitorSessionId,
          'X-Visitor-Screen': screen,
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify({ path, referrer: document.referrer, screen, statusCode: path.startsWith('/admin-v2') && !auth?.currentUser ? 403 : 0 }),
      }).catch(() => {})
    })()
  } catch { /* Tracking must never interrupt dashboard navigation. */ }
}

const router = createRouter({
  routeTree,
  basepath: '/admin-v2',
  context: { queryClient },
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
})

trackAdminPath()
router.subscribe('onBeforeNavigate', trackAdminPath)
router.subscribe('onResolved', trackAdminPath)

declare module '@tanstack/react-router' {
  interface Register { router: typeof router }
}

const rootElement = document.getElementById('root')!
if (!rootElement.innerHTML) {
  ReactDOM.createRoot(rootElement).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <FontProvider>
            <DirectionProvider>
              <RouterProvider router={router} />
              <Toaster position="top-right" richColors/>
            </DirectionProvider>
          </FontProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>
  )
}
