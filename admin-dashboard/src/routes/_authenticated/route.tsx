import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthenticatedLayout } from '@/components/layout/authenticated-layout'
import { ApiError, apiFetch } from '@/lib/api'
import { auth } from '@/lib/firebase'

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async () => {
    await auth.authStateReady()
    if (!auth.currentUser) throw redirect({ to: '/404' })

    try {
      const me = await apiFetch<{ role: 'owner' | 'admin' | 'moderator'; steamId64: string }>('/cms/me', { timeoutMs: 10_000 })
      return { me }
    } catch (error) {
      if (error instanceof ApiError && [401, 403].includes(error.status)) throw redirect({ to: '/404' })
      throw error
    }
  },
  errorComponent: ({ reset }) => (
    <main className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold">Не удалось проверить доступ к панели</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        Сервер временно недоступен. Авторизация не сброшена — повтори проверку.
      </p>
      <button type="button" className="rounded-md border px-4 py-2 text-sm" onClick={reset}>
        Повторить проверку
      </button>
    </main>
  ),
  component: AuthenticatedRouteLayout,
})

function AuthenticatedRouteLayout() {
  const { me } = Route.useRouteContext()
  return <AuthenticatedLayout role={me.role} />
}
