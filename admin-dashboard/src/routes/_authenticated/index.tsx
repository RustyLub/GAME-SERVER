import { createFileRoute, redirect } from '@tanstack/react-router'
import { Dashboard } from '@/features/dashboard'

export const Route = createFileRoute('/_authenticated/')({
  beforeLoad: ({ context }) => {
    const me = (context as { me?: { role?: string } }).me
    if (me?.role === 'moderator') throw redirect({ to: '/users' })
  },
  component: Dashboard,
})
