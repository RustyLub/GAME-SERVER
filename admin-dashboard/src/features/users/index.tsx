import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { RefreshCw, Search as SearchIcon, ShieldCheck, Ban, UserRoundCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { Search } from '@/components/search'
import { apiFetch } from '@/lib/api'

type Player = {
  uid: string; steamId64: string; displayName: string | null; avatarUrl: string | null
  role: 'owner' | 'admin' | 'user'; discord: string | null; multiAccount: number
  createdAt: string | null; lastIp: string | null; lastIpAt: string | null; banned: boolean
  ban: { reason: string; expiresAt: string | null; at: string | null } | null
}
type Me = { role: 'owner' | 'admin'; steamId64: string }
type Result = { users: Player[]; next: number | null }
const date = (value: string | null) => value ? new Date(value).toLocaleString('ru-RU') : '—'

export function Users() {
  const [rows, setRows] = useState<Player[]>([])
  const [me, setMe] = useState<Me | null>(null)
  const [query, setQuery] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [busyUid, setBusyUid] = useState('')
  const [next, setNext] = useState<number | null>(null)

  const load = useCallback(async (q = appliedQuery, after?: number, append = false) => {
    setLoading(true); setError('')
    try {
      const [result, current] = await Promise.all([
        apiFetch<Result>('/cms/users?limit=50' + (q ? '&q=' + encodeURIComponent(q) : after ? '&after=' + after : '')),
        apiFetch<Me>('/cms/me'),
      ])
      setRows(old => append ? [...old, ...result.users] : result.users); setNext(result.next); setMe(current)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Ошибка загрузки игроков') }
    finally { setLoading(false) }
  }, [appliedQuery])

  useEffect(() => { void load('') }, [])

  async function search(event: FormEvent) {
    event.preventDefault()
    setAppliedQuery(query.trim())
    await load(query.trim())
  }

  async function changeRole(player: Player) {
    if (me?.role !== 'owner') return
    const role = player.role === 'admin' ? 'user' : 'admin'
    if (!window.confirm((role === 'admin' ? 'Назначить администратором ' : 'Снять права администратора у ') + (player.displayName || player.steamId64) + '?')) return
    setBusyUid(player.uid); setError('')
    try {
      await apiFetch('/cms/users/' + encodeURIComponent(player.uid) + '/role', { method: 'POST', body: { role } })
      await load()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Не удалось изменить роль') }
    finally { setBusyUid('') }
  }

  async function toggleBan(player: Player) {
    const reason = player.banned ? '' : window.prompt('Причина блокировки (обязательно):')?.trim() || ''
    if (!player.banned && reason.length < 3) return
    const rawDays = player.banned ? '0' : window.prompt('Срок бана в днях. 0 — навсегда:', '0')
    if (!player.banned && rawDays === null) return
    const days = Number(rawDays)
    if (!player.banned && (!Number.isInteger(days) || days < 0 || days > 3650)) return
    if (!window.confirm(player.banned ? 'Снять блокировку с этого аккаунта?' : 'Заблокировать аккаунт?')) return
    setBusyUid(player.uid); setError('')
    try {
      await apiFetch('/cms/users/' + encodeURIComponent(player.uid) + (player.banned ? '/unban' : '/ban'), {
        method: 'POST', body: player.banned ? {} : { reason, days, gameBan: false },
      })
      await load()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Не удалось изменить блокировку') }
    finally { setBusyUid('') }
  }

  return (
    <>
      <Header fixed><div className='me-auto text-sm font-semibold'>Rusty.Lub / Игроки</div><Search /></Header>
      <Main className='flex flex-1 flex-col gap-5 sm:gap-6'>
        <div className='flex flex-wrap items-end justify-between gap-3'>
          <div><h1 className='text-2xl font-bold tracking-tight'>Игроки</h1><p className='text-muted-foreground'>Реестр аккаунтов Steam из базы Rusty.Lub.</p></div>
          <Button variant='outline' onClick={() => void load()} disabled={loading}><RefreshCw className={loading ? 'animate-spin' : ''}/> Обновить</Button>
        </div>
        <Card>
          <CardHeader><CardTitle>Поиск игроков</CardTitle><CardDescription>По нику, SteamID64 или публичному ID аккаунта.</CardDescription></CardHeader>
          <CardContent>
            <form className='flex flex-col gap-2 sm:flex-row' onSubmit={search}>
              <Input value={query} onChange={e => setQuery(e.target.value)} placeholder='Ник, SteamID64 или Public ID' />
              <Button type='submit'><SearchIcon /> Найти</Button>
            </form>
          </CardContent>
        </Card>
        {error && <p role='alert' className='rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive'>{error}</p>}
        <Card>
          <CardHeader><CardTitle>Список аккаунтов</CardTitle><CardDescription>Найдено: {rows.length}. Действия проверяются сервером по Steam-сессии и роли.</CardDescription></CardHeader>
          <CardContent>
            <div className='overflow-x-auto'>
              <Table>
                <TableHeader><TableRow><TableHead>Игрок</TableHead><TableHead>SteamID64</TableHead><TableHead>Роль</TableHead><TableHead>Регистрация</TableHead><TableHead>Последний IP</TableHead><TableHead>Статус</TableHead><TableHead className='text-right'>Действия</TableHead></TableRow></TableHeader>
                <TableBody>
                  {rows.map(player => <TableRow key={player.uid}>
                    <TableCell><div className='font-medium'>{player.displayName || 'Без имени'}</div>{player.multiAccount > 1 && <div className='text-xs text-muted-foreground'>Связанных аккаунтов: {player.multiAccount}</div>}</TableCell>
                    <TableCell><a className='font-mono text-xs underline' href={'https://steamcommunity.com/profiles/' + player.steamId64} target='_blank' rel='noreferrer'>{player.steamId64}</a></TableCell>
                    <TableCell><Badge variant={player.role === 'owner' ? 'default' : player.role === 'admin' ? 'secondary' : 'outline'}>{player.role === 'owner' ? 'Владелец' : player.role === 'admin' ? 'Админ' : 'Игрок'}</Badge></TableCell>
                    <TableCell>{date(player.createdAt)}</TableCell>
                    <TableCell className='font-mono text-xs'>{player.lastIp || '—'}</TableCell>
                    <TableCell>{player.banned ? <Badge variant='destructive'>Заблокирован</Badge> : <Badge variant='outline'>Активен</Badge>}</TableCell>
                    <TableCell><div className='flex justify-end gap-1'>
                      <Button size='sm' variant='outline' disabled={!!busyUid || player.role === 'owner' || me?.role !== 'owner'} onClick={() => void changeRole(player)} title='Изменить роль'><ShieldCheck /></Button>
                      <Button size='sm' variant={player.banned ? 'secondary' : 'destructive'} disabled={!!busyUid || player.role === 'owner' || (player.role === 'admin' && me?.role !== 'owner')} onClick={() => void toggleBan(player)} title={player.banned ? 'Разблокировать' : 'Заблокировать'}>{player.banned ? <UserRoundCheck /> : <Ban />}</Button>
                    </div></TableCell>
                  </TableRow>)}
                  {!loading && !rows.length && <TableRow><TableCell colSpan={7} className='py-8 text-center text-muted-foreground'>Игроки не найдены.</TableCell></TableRow>}
                  {loading && <TableRow><TableCell colSpan={7} className='py-8 text-center text-muted-foreground'>Загружаем список…</TableCell></TableRow>}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
        {next !== null && <div className='flex justify-center'><Button variant='outline' disabled={loading} onClick={() => void load(appliedQuery, next, true)}>Показать ещё</Button></div>}
      </Main>
    </>
  )
}
