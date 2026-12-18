import { createFileRoute } from '@tanstack/react-router'
import { SupportChatsPage } from '@/features/rustylub/support-chats'
import { Route as authenticatedRoute } from './route'

export const Route = createFileRoute('/_authenticated/support-users')({ component: SupportUsersRoute })

function SupportUsersRoute() {
  const { me } = authenticatedRoute.useRouteContext()
  return <SupportChatsPage type='user' role={me.role}/>
}
