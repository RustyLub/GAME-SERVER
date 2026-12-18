import { createFileRoute } from '@tanstack/react-router'
import { SupportChatsPage } from '@/features/rustylub/support-chats'
export const Route = createFileRoute('/_authenticated/support-users')({ component: () => <SupportChatsPage type='user' /> })
