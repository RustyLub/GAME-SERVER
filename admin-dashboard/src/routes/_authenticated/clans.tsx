import { createFileRoute } from '@tanstack/react-router'
import { Route as authenticatedRoute } from './route'
import { ClansAdminPage } from '@/features/clans'

export const Route = createFileRoute('/_authenticated/clans')({ component: ClansRoute })

function ClansRoute() {
  const { me } = authenticatedRoute.useRouteContext()
  if (me.role === 'moderator') {
    return <div className="alert alert-danger">Доступ к каталогу кланов есть только у администратора и владельца.</div>
  }
  return <ClansAdminPage />
}
