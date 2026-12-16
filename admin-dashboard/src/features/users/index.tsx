import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { RefreshCw, Search as SearchIcon, ShieldCheck, Ban, UserRoundCheck, Eye } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { Search } from '@/components/search'
import { apiFetch } from '@/lib/api'

type Player = {
  uid: string; steamId64: string; displayName: string | null; avatarUrl: string | null
  profileUrl?: string; publicId?: string | null; role: 'owner' | 'admin' | 'user'
  discord: string | null; multiAccount: number; createdAt: string | null
  lastIp: string | null; lastIpAt: string | null; banned: boolean
  ban: { reason: string; expiresAt: string | null; at: string | null } | null
}
type Me = { role: 'owner' | 'admin'; steamId64: string }
type Result = { users: Player[]; next: number | null }
type Detail = {
  user: Player
  ips: { ip: string; firstAt: string | null; lastAt: string | null; count: number }[]
  orders: { id: string; amount: number; status: string; promoCode: string | null; createdAt: string | null }[]
}
const date = (value: string | null) => value ? new Date(value).toLocaleString('ru-RU') : '—'

export function Users() {
  const [rows, setRows] = useState<Player[]>([])
  const [me, setMe] = useState<Me | null>(null)
  const [query, setQuery] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [next, setNext] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [loading, setLoading] = useState(false)
  const [busyUid, setBusyUid] = useState('')
  const [detail, setDetail] = useState<Detail | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [reason, setReason] = useState('')
  const [days, setDays] = useState('0')
  const [gameBan, setGameBan] = useState(false)

  const load = useCallback(async (q = appliedQuery, after?: number, append = false) => {
    setLoading(true); setError('')
    try {
      const [result, current] = await Promise.all([
        apiFetch<Result>('/cms/users?limit=50' + (q ? '&q=' + encodeURIComponent(q) : after ? '&after=' + after : '')),
        apiFetch<Me>('/cms/me'),
      ])
      setRows(old => append ? [...old, ...result.users] : result.users)
      setNext(result.next)
      setMe(current)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Ошибка загрузки игроков') }
    finally { setLoading(false) }
  }, [appliedQuery])

  useEffect(() => { void load('') }, [load])

  async function search(event: FormEvent) {
    event.preventDefault()
    const value = query.trim()
    setAppliedQuery(value)
    await load(value)
  }

  async function openDetails(uid: string) {
    setDetailOpen(true); setDetail(null); setDetailLoading(true)
    setError(''); setOk(''); setReason(''); setDays('0'); setGameBan(false)
    try { setDetail(await apiFetch<Detail>('/cms/users/' + encodeURIComponent(uid))) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Не удалось загрузить карточку игрока') }
    finally { setDetailLoading(false) }
  }

  async function act(action: 'ban' | 'unban' | 'role', body: unknown, success: string) {
    if (!detail) return
    const uid = detail.user.uid
    setBusyUid(uid); setError(''); setOk('')
    try {
      const result = await apiFetch<{ game?: string }>('/cms/users/' + encodeURIComponent(uid) + '/' + action, { method: 'POST', body })
      const notice = success + (result.game === 'failed' ? ' На игровом сервере действие не выполнено — проверьте RCON.' : result.game === 'done' ? ' Изменение также отправлено на игровой сервер.' : '')
      await Promise.all([load(appliedQuery), openDetails(uid)])
      setOk(notice)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Операция не выполнена') }
    finally { setBusyUid('') }
  }

  const user = detail?.user
  const canModerate = !!user && user.role !== 'owner' && !(user.role === 'admin' && me?.role !== 'owner')

  return (
    <>
      <Header fixed><div className='me-auto text-sm font-semibold'>Rusty.Lub / Игроки</div><Search /></Header>
      <Main className='flex flex-1 flex-col gap-5 sm:gap-6'>
        <div className='flex flex-wrap items-end justify-between gap-3'>
          <div><h1 className='text-2xl font-bold tracking-tight'>Игроки</h1><p className='text-muted-foreground'>Аккаунты Steam, история IP, заказы и модерация.</p></div>
          <Button variant='outline' onClick={() => void load()} disabled={loading}><RefreshCw className={loading ? 'animate-spin' : ''}/> Обновить</Button>
        </div>
        <Card>
          <CardHeader><CardTitle>Поиск игроков</CardTitle><CardDescription>По нику, SteamID64 или публичному ID аккаунта.</CardDescription></CardHeader>
          <CardContent>
            <form className='flex flex-col gap-2 sm:flex-row' onSubmit={search}>
              <Input value={query} onChange={e => setQuery(e.target.value)} placeholder='Ник, SteamID64 или Public ID' />
              <Button type='submit'><SearchIcon /> Найти</Button>
              {query && <Button type='button' variant='outline' onClick={() => { setQuery(''); setAppliedQuery(''); void load('') }}>Сбросить</Button>}
            </form>
          </CardContent>
        </Card>
        {error && <p role='alert' className='rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive'>{error}</p>}
        {ok && <p role='status' className='rounded-md border border-primary/30 bg-primary/5 p-3 text-sm'>{ok}</p>}
        <Card>
          <CardHeader><CardTitle>Список аккаунтов</CardTitle><CardDescription>Найдено на этой странице: {rows.length}. Действия дополнительно проверяются backend.</CardDescription></CardHeader>
          <CardContent>
            <div className='overflow-x-auto'>
              <Table>
                <TableHeader><TableRow><TableHead>Игрок</TableHead><TableHead>SteamID64</TableHead><TableHead>Последний IP</TableHead><TableHead>Регистрация</TableHead><TableHead>Статус</TableHead><TableHead className='text-right'>Карточка</TableHead></TableRow></TableHeader>
                <TableBody>
                  {rows.map(player => <TableRow key={player.uid}>
                    <TableCell><div className='flex items-center gap-2'><Avatar className='size-8'><AvatarImage src={player.avatarUrl || ''} alt=''/><AvatarFallback>RL</AvatarFallback></Avatar><span className='font-medium'>{player.displayName || 'Без имени'}</span></div></TableCell>
                    <TableCell><a className='font-mono text-xs underline' href={player.profileUrl || 'https://steamcommunity.com/profiles/' + player.steamId64} target='_blank' rel='noreferrer'>{player.steamId64}</a></TableCell>
                    <TableCell className='font-mono text-xs'>{player.lastIp || '—'}</TableCell>
                    <TableCell>{date(player.createdAt)}</TableCell>
                    <TableCell><div className='flex flex-wrap gap-1'>
                      {player.banned ? <Badge variant='destructive'>Бан</Badge> : <Badge variant='outline'>Активен</Badge>}
                      {player.role === 'owner' && <Badge>Владелец</Badge>}
                      {player.role === 'admin' && <Badge variant='secondary'>Админ</Badge>}
                      {player.multiAccount > 0 && <Badge variant='destructive'>Мульти ×{player.multiAccount}</Badge>}
                    </div></TableCell>
                    <TableCell className='text-right'><Button size='sm' variant='outline' onClick={() => void openDetails(player.uid)}><Eye /> Открыть</Button></TableCell>
                  </TableRow>)}
                  {!loading && !rows.length && <TableRow><TableCell colSpan={6} className='py-8 text-center text-muted-foreground'>Игроки не найдены.</TableCell></TableRow>}
                  {loading && <TableRow><TableCell colSpan={6} className='py-8 text-center text-muted-foreground'>Загружаем список…</TableCell></TableRow>}
                </TableBody>
              </Table>
            </div>
            {next !== null && <div className='mt-4 flex justify-center'><Button variant='outline' disabled={loading} onClick={() => void load(appliedQuery, next, true)}>Показать ещё</Button></div>}
          </CardContent>
        </Card>
      </Main>

      <Dialog open={detailOpen} onOpenChange={open => { setDetailOpen(open); if (!open) setDetail(null) }}>
        <DialogContent className='max-h-[90vh] max-w-5xl overflow-y-auto'>
          <DialogHeader>
            <DialogTitle>{user?.displayName || user?.steamId64 || 'Карточка игрока'}</DialogTitle>
            <DialogDescription>Профиль Steam, связанные IP, заказы и действия модерации.</DialogDescription>
          </DialogHeader>
          {detailLoading && <p className='py-8 text-center text-muted-foreground'>Загружаем карточку…</p>}
          {user && detail && <>
            <div className='flex flex-wrap items-center gap-3 border-b pb-4'>
              <Avatar className='size-14'><AvatarImage src={user.avatarUrl || ''} alt=''/><AvatarFallback>RL</AvatarFallback></Avatar>
              <div className='min-w-0 flex-1'>
                <div className='flex flex-wrap gap-2'><span className='font-semibold'>{user.displayName || 'Без имени'}</span>{user.banned && <Badge variant='destructive'>Заблокирован</Badge>}{user.role !== 'user' && <Badge variant={user.role === 'owner' ? 'default' : 'secondary'}>{user.role === 'owner' ? 'Владелец' : 'Администратор'}</Badge>}{user.multiAccount > 0 && <Badge variant='destructive'>Мультиаккаунт ×{user.multiAccount}</Badge>}</div>
                <p className='mt-1 text-xs text-muted-foreground'>Public ID: <span className='font-mono'>{user.publicId || 'не выдан'}</span></p>
                <p className='text-xs text-muted-foreground'>SteamID64: <span className='font-mono'>{user.steamId64}</span> · <a className='underline' href={user.profileUrl || 'https://steamcommunity.com/profiles/' + user.steamId64} target='_blank' rel='noreferrer'>Открыть Steam</a></p>
              </div>
            </div>
            <div className='grid gap-4 lg:grid-cols-2'>
              <Card><CardHeader><CardTitle className='text-base'>История IP</CardTitle></CardHeader><CardContent><div className='overflow-x-auto'><Table><TableHeader><TableRow><TableHead>IP</TableHead><TableHead>Первый вход</TableHead><TableHead>Последний</TableHead><TableHead>Входов</TableHead></TableRow></TableHeader><TableBody>{detail.ips.map(ip=><TableRow key={ip.ip}><TableCell className='font-mono text-xs'>{ip.ip}</TableCell><TableCell>{date(ip.firstAt)}</TableCell><TableCell>{date(ip.lastAt)}</TableCell><TableCell>{ip.count}</TableCell></TableRow>)}{!detail.ips.length&&<TableRow><TableCell colSpan={4} className='text-center text-muted-foreground'>IP ещё не записаны.</TableCell></TableRow>}</TableBody></Table></div></CardContent></Card>
              <Card><CardHeader><CardTitle className='text-base'>Заказы игрока</CardTitle></CardHeader><CardContent><div className='overflow-x-auto'><Table><TableHeader><TableRow><TableHead>Заказ</TableHead><TableHead>Сумма</TableHead><TableHead>Статус</TableHead><TableHead>Дата</TableHead></TableRow></TableHeader><TableBody>{detail.orders.map(order=><TableRow key={order.id}><TableCell className='font-mono text-xs'>{order.id.slice(0,8)}</TableCell><TableCell>{order.amount} ₽</TableCell><TableCell>{order.status}</TableCell><TableCell>{date(order.createdAt)}</TableCell></TableRow>)}{!detail.orders.length&&<TableRow><TableCell colSpan={4} className='text-center text-muted-foreground'>Заказов нет.</TableCell></TableRow>}</TableBody></Table></div></CardContent></Card>
            </div>
            {user.banned && <p className='rounded-md border p-3 text-sm'>Причина: {user.ban?.reason || '—'} · {user.ban?.expiresAt ? 'До ' + date(user.ban.expiresAt) : 'Без срока'}</p>}
            {canModerate && <Card><CardHeader><CardTitle className='text-base'>Модерация аккаунта</CardTitle><CardDescription>Игровой бан выполняется только при включённом переключателе и доступном RCON.</CardDescription></CardHeader><CardContent className='space-y-3'>
              {user.banned ? <>
                <label className='flex items-center gap-2 text-sm'><input type='checkbox' checked={gameBan} onChange={e=>setGameBan(e.target.checked)} className='size-4 accent-primary'/> Снять бан и на игровом сервере (RCON)</label>
                <Button variant='destructive' disabled={!!busyUid} onClick={()=>window.confirm('Снять блокировку с аккаунта?')&&void act('unban',{gameBan},'Блокировка снята.') }><UserRoundCheck/> Разблокировать</Button>
              </> : <>
                <div className='grid gap-3 sm:grid-cols-[1fr_140px]'>
                  <Input value={reason} onChange={e=>setReason(e.target.value)} placeholder='Причина блокировки' maxLength={200}/>
                  <Input type='number' min='0' max='3650' value={days} onChange={e=>setDays(e.target.value.replace(/\D/g,''))} aria-label='Срок блокировки в днях'/>
                </div>
                <p className='text-xs text-muted-foreground'>Срок в днях. 0 — без срока.</p>
                <label className='flex items-center gap-2 text-sm'><input type='checkbox' checked={gameBan} onChange={e=>setGameBan(e.target.checked)} className='size-4 accent-primary'/> Заблокировать также на игровом сервере (RCON)</label>
                <Button variant='destructive' disabled={!!busyUid||reason.trim().length<3||days.trim()===''||!Number.isInteger(Number(days))||Number(days)<0||Number(days)>3650} onClick={()=>window.confirm('Заблокировать '+(user.displayName||user.steamId64)+'?')&&void act('ban',{reason:reason.trim(),days:Number(days),gameBan},'Аккаунт заблокирован.') }><Ban/> Заблокировать</Button>
              </>}
              {me?.role==='owner' && <Button variant='outline' disabled={!!busyUid} onClick={()=>window.confirm(user.role==='admin'?'Снять права администратора?':'Назначить этого игрока администратором?')&&void act('role',{role:user.role==='admin'?'user':'admin'},user.role==='admin'?'Права администратора сняты.':'Права администратора выданы.')}><ShieldCheck/> {user.role==='admin'?'Снять права администратора':'Назначить администратором'}</Button>}
            </CardContent></Card>}
          </>}
        </DialogContent>
      </Dialog>
    </>
  )
}
