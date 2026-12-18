import { createFileRoute } from '@tanstack/react-router'
import { SupportChatsPage } from '@/features/rustylub/support-chats'
import { Route as authenticatedRoute } from './route'

export const Route = createFileRoute('/_authenticated/support-orders')({ component: SupportOrdersRoute })

function SupportOrdersRoute() {
  const { me } = authenticatedRoute.useRouteContext()
  return <SupportChatsPage type='order' role={me.role}/>
}
