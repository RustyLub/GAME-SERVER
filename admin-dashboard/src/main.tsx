import { StrictMode } from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { DirectionProvider } from './context/direction-provider'
import { FontProvider } from './context/font-provider'
import { ThemeProvider } from './context/theme-provider'
import { routeTree } from './routeTree.gen'
import { ApiError } from './lib/api'
import './styles/index.css'
import '@tabler/core/dist/css/tabler.min.css'\nimport '@tabler/core/dist/js/tabler.min.js'
import './styles/tabler-shell.css'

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
      retry: (count, error) => !(error instanceof ApiError && [401, 403].includes(error.status)) && count < 2,
      refetchOnWindowFocus: true,
    },
  },
})

const router = createRouter({
  routeTree,
  basepath: '/admin-v2',
  context: { queryClient },
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
})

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
            </DirectionProvider>
          </FontProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>
  )
}
