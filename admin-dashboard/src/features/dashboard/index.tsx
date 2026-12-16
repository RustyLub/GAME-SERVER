import { useCallback, useEffect, useState } from 'react'
import { Activity, RefreshCw, Users, Ban, ShoppingBag, Crown, TicketPercent, Newspaper, Server } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { Search } from '@/components/search'
import { apiFetch } from '@/lib/api'

type Overview = {
  recentUsers: { uid: string; name: string | null; steamId64: string | null; at: string | null }[]
  recentOrders: { id: string; amount: number | null; status: string; promoCode: string | null; at: string | null }[]
  counts: Record<string, number>
  newsCount: number
  status: Record<string, boolean | number>
}

const date = (value: string | null) => value ? new Date(value).toLocaleString('ru-RU') : '—'
const cards = [
  { key: 'users', label: 'Игроки', icon: Users },
  { key: 'banned', label: 'Записи банов', icon: Ban },
  { key: 'orders', label: 'Заказы', icon: ShoppingBag },
  { key: 'paid', label: 'Оплаченные заказы', icon: Activity },
  { key: 'activeVip', label: 'VIP с датой окончания', icon: Crown },
  { key: 'promos', label: 'Промокоды', icon: TicketPercent },
  { key: 'wipes', label: 'Сохранённые вайпы', icon: Server },
] as const

export function Dashboard() {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try { setData(await apiFetch<Overview>('/cms/overview')) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Не удалось загрузить обзор') }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  return (
    <>
      <Header fixed>
        <div className='me-auto'><span className='text-sm font-semibold'>Rusty.Lub / Обзор</span></div>
        <Search />
      </Header>
      <Main className='flex flex-1 flex-col gap-5 sm:gap-6'>
        <div className='flex flex-wrap items-end justify-between gap-3'>
          <div>
            <h1 className='text-2xl font-bold tracking-tight'>Панель управления</h1>
            <p className='text-muted-foreground'>Сводка по данным проекта Rusty.Lub.</p>
          </div>
          <Button variant='outline' onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? 'animate-spin' : ''} /> Обновить
          </Button>
        </div>
        {error && <p role='alert' className='rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive'>{error}</p>}
        <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
          {cards.map(({ key, label, icon: Icon }) => (
            <Card key={key}>
              <CardHeader className='flex flex-row items-center justify-between space-y-0 pb-2'>
                <CardTitle className='text-sm font-medium'>{label}</CardTitle>
                <Icon className='size-4 text-muted-foreground' />
              </CardHeader>
              <CardContent><div className='text-2xl font-bold tabular-nums'>{data ? (data.counts[key] ?? 0).toLocaleString('ru-RU') : '—'}</div></CardContent>
            </Card>
          ))}
          <Card>
            <CardHeader className='flex flex-row items-center justify-between space-y-0 pb-2'>
              <CardTitle className='text-sm font-medium'>Новости сайта</CardTitle>
              <Newspaper className='size-4 text-muted-foreground' />
            </CardHeader>
            <CardContent><div className='text-2xl font-bold tabular-nums'>{data?.newsCount ?? '—'}</div></CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Состояние сервисов</CardTitle>
            <CardDescription>Статус берётся из текущей конфигурации backend, а не из демонстрационных данных.</CardDescription>
          </CardHeader>
          <CardContent className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
            {[
              ['Платёжный checkout VIP', data?.status.vipCheckout],
              ['RCON', data?.status.rcon],
              ['Steam API', data?.status.steamApiKey],
              ['Приём статистики', data?.status.statsIngest],
              ['Discord', data?.status.discord],
            ].map(([label, value]) => (
              <div key={String(label)} className='flex items-center justify-between rounded-md border p-3'>
                <span className='text-sm'>{String(label)}</span>
                <Badge variant={value === true ? 'default' : 'secondary'}>{value === true ? 'Подключено' : value === false ? 'Не настроено' : 'Нет данных'}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
        <div className='grid gap-4 xl:grid-cols-2'>
          <Card>
            <CardHeader><CardTitle>Последние игроки</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>Игрок</TableHead><TableHead>SteamID64</TableHead><TableHead>Регистрация</TableHead></TableRow></TableHeader>
                <TableBody>
                  {data?.recentUsers.map((row) => <TableRow key={row.uid}><TableCell className='font-medium'>{row.name || 'Без имени'}</TableCell><TableCell className='font-mono text-xs'>{row.steamId64 || '—'}</TableCell><TableCell>{date(row.at)}</TableCell></TableRow>)}
                  {!data?.recentUsers.length && <TableRow><TableCell colSpan={3} className='text-center text-muted-foreground'>Нет данных</TableCell></TableRow>}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Последние заказы</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>Заказ</TableHead><TableHead>Сумма</TableHead><TableHead>Статус</TableHead><TableHead>Дата</TableHead></TableRow></TableHeader>
                <TableBody>
                  {data?.recentOrders.map((row) => <TableRow key={row.id}><TableCell className='font-mono text-xs'>{row.id.slice(0, 10)}</TableCell><TableCell>{row.amount == null ? '—' : row.amount + ' ₽'}</TableCell><TableCell>{row.status || '—'}</TableCell><TableCell>{date(row.at)}</TableCell></TableRow>)}
                  {!data?.recentOrders.length && <TableRow><TableCell colSpan={4} className='text-center text-muted-foreground'>Нет данных</TableCell></TableRow>}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </Main>
    </>
  )
}
