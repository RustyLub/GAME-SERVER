import { useNavigate } from '@tanstack/react-router'
import { LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { auth } from '@/lib/firebase'

export function ProfileDropdown() {
  const navigate = useNavigate()
  const handleSignOut = async () => {
    await auth.signOut()
    await navigate({ to: '/sign-in', replace: true })
  }

  return (
    <Button variant='ghost' size='sm' onClick={() => void handleSignOut()}>
      <LogOut /> Выйти
    </Button>
  )
}
