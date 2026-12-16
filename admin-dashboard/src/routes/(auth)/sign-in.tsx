import { createFileRoute } from '@tanstack/react-router'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

function SteamSignIn() {
  return (
    <main className='flex min-h-svh items-center justify-center bg-background p-4'>
      <Card className='w-full max-w-md'>
        <CardHeader className='space-y-2'>
          <div className='text-xl font-black tracking-tight'>RUSTY<span className='text-primary'>.</span>LUB</div>
          <CardTitle>Вход в панель управления</CardTitle>
          <CardDescription>Используется только существующая авторизация через Steam. Отдельной регистрации и входа по email нет.</CardDescription>
        </CardHeader>
        <CardContent className='flex flex-col gap-3'>
          <Button asChild className='w-full'><a href='/account'>Войти через Steam</a></Button>
          <a className='text-center text-sm text-muted-foreground underline underline-offset-4' href='/'>Вернуться на сайт</a>
        </CardContent>
      </Card>
    </main>
  )
}

export const Route = createFileRoute('/(auth)/sign-in')({ component: SteamSignIn })
