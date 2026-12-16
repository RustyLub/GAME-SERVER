import { useNavigate } from '@tanstack/react-router'
import { auth } from '@/lib/firebase'
import { ConfirmDialog } from '@/components/confirm-dialog'

interface SignOutDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function SignOutDialog({ open, onOpenChange }: SignOutDialogProps) {
  const navigate = useNavigate()
  const handleSignOut = async () => {
    await auth.signOut()
    await navigate({ to: '/sign-in', replace: true })
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title='Выйти из аккаунта Steam?'
      desc='Для повторного доступа потребуется снова авторизоваться через Steam на сайте Rusty.Lub.'
      confirmText='Выйти'
      destructive
      handleConfirm={() => void handleSignOut()}
      className='sm:max-w-sm'
    />
  )
}
