import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthenticatedLayout } from '@/components/layout/authenticated-layout'
import { ApiError, apiFetch } from '@/lib/api'
import { auth } from '@/lib/firebase'

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async () => {
    await auth.authStateReady()
    if (!auth.currentUser) throw redirect({ to: '/sign-in' })

    try {
      const me = await apiFetch<{ role: 'owner' | 'admin'; steamId64: string }>('/cms/me')
      return { me }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw redirect({ to: '/sign-in' })
      if (error instanceof ApiError && error.status === 403) throw redirect({ to: '/403' })
      throw error
    }
  },
  component: AuthenticatedRouteLayout,
})

function AuthenticatedRouteLayout() {
  const { me } = Route.useRouteContext()
  return <AuthenticatedLayout role={me.role} />
}
