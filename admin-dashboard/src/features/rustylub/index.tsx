import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { IconRefresh as RefreshCw, IconDeviceFloppy as Save, IconPlus as Plus, IconTrash as Trash2, IconPower as Power } from '@tabler/icons-react'
import { ApiError, apiBase, apiFetch } from '@/lib/api'
import { auth } from '@/lib/firebase'

type NativeProps = { children?: React.ReactNode; className?: string }
function Button({ children, className = '', variant = 'default', size, ...props }: NativeProps & React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default'|'outline'|'destructive'; size?: 'sm'|'default' }) {
  const color = variant === 'outline' ? 'btn-outline-secondary' : variant === 'destructive' ? 'btn-danger' : 'btn-primary'
  return <button className={`btn ${color} ${size === 'sm' ? 'btn-sm' : ''} ${className}`} {...props}>{children}</button>
}
function Input(props: React.InputHTMLAttributes<HTMLInputElement>) { return <input {...props} className={`form-control ${props.className || ''}`} /> }
function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) { return <textarea {...props} className={`form-control ${props.className || ''}`} /> }
function Badge({ children, variant = 'default' }: NativeProps & { variant?: 'default'|'secondary' }) { return <span className={`badge ${variant === 'default' ? 'bg-success-lt' : 'bg-secondary-lt'}`}>{children}</span> }
function Card({ children, className = '' }: NativeProps) { return <div className={`card ${className}`}>{children}</div> }
function CardHeader({ children, className = '' }: NativeProps) { return <div className={`card-header ${className}`}>{children}</div> }
function CardTitle({ children }: NativeProps) { return <h3 className="card-title">{children}</h3> }
function CardDescription({ children }: NativeProps) { return <div className="text-secondary small">{children}</div> }
function CardContent({ children, className = '' }: NativeProps) { return <div className={`card-body ${className}`}>{children}</div> }
function Table({ children }: NativeProps) { return <div className="table-responsive"><table className="table table-vcenter card-table">{children}</table></div> }
function TableHeader({ children }: NativeProps) { return <thead>{children}</thead> }
function TableBody({ children }: NativeProps) { return <tbody>{children}</tbody> }
function TableRow({ children, ...props }: NativeProps & React.HTMLAttributes<HTMLTableRowElement>) { return <tr {...props}>{children}</tr> }
function TableHead({ children, className = '' }: NativeProps) { return <th className={className}>{children}</th> }
function TableCell({ children, className = '', colSpan }: NativeProps & { colSpan?: number }) { return <td className={className} colSpan={colSpan}>{children}</td> }

function PageFrame({ title, description, children, refresh }: { title: string; description: string; children: React.ReactNode; refresh?: () => void }) {
  return <div className="rl-operations-module">
    <div className="page-header mb-3"><div className="row align-items-center"><div className="col"><div className="page-pretitle">Операции</div><h2 className="page-title">{title}</h2><div className="text-secondary">{description}</div></div>{refresh && <div className="col-auto"><Button variant="outline" onClick={refresh}><RefreshCw size={16}/> Обновить</Button></div>}</div></div>
    <div className="d-flex flex-column gap-3">{children}</div>
  </div>
}
function ErrorText({ value }: { value: string }) {
  return value ? <div role="alert" className="alert alert-danger">{value}</div> : null
}
const date = (value: string | null) => value ? new Date(value).toLocaleString('ru-RU') : '—'

type Promo = { code: string; type: 'percent' | 'fixed_price'; value: number; maxUses: number; usedCount: number; active: boolean; expiresAt: string | null; note: string }
export function PromosPage() {
  const [rows, setRows] = useState<Promo[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ code: '', type: 'percent' as Promo['type'], value: '10', maxUses: '100', note: '', expiresAt: '' })
  const load = useCallback(async () => { setError(''); try { setRows((await apiFetch<{promos:Promo[]}>('/cms/promos')).promos) } catch(e) { setError(e instanceof Error ? e.message : 'Не удалось загрузить промокоды') } }, [])
  useEffect(() => { void load() }, [load])
  async function create(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      await apiFetch('/cms/promos', { method: 'POST', body: {
        code: form.code, type: form.type, value: Number(form.value), maxUses: Number(form.maxUses),
        note: form.note, ...(form.expiresAt ? { expiresAt: new Date(form.expiresAt).toISOString() } : {}),
      } })
      setForm({ code: '', type: 'percent', value: '10', maxUses: '100', note: '', expiresAt: '' })
      await load()
    } catch(e) { setError(e instanceof Error ? e.message : 'Не удалось создать промокод') }
    finally { setBusy(false) }
  }
  async function toggle(row: Promo) {
    setBusy(true); setError('')
    try { await apiFetch('/cms/promos/' + encodeURIComponent(row.code), { method: 'PATCH', body: { active: !row.active } }); await load() }
    catch(e) { setError(e instanceof Error ? e.message : 'Не удалось изменить промокод') }
    finally { setBusy(false) }
  }
  async function remove(row: Promo) {
    if (!window.confirm('Удалить промокод ' + row.code + '?')) return
    setBusy(true); setError('')
    try { await apiFetch('/cms/promos/' + encodeURIComponent(row.code), { method: 'DELETE' }); await load() }
    catch(e) { setError(e instanceof Error ? e.message : 'Не удалось удалить промокод') }
    finally { setBusy(false) }
  }
  return <PageFrame title='Промокоды' description='Управление промокодами из Firestore.' refresh={() => void load()}>
    <ErrorText value={error} />
    <Card><CardHeader><CardTitle>Новый промокод</CardTitle><CardDescription>Ограничения и срок действия проверяются backend.</CardDescription></CardHeader>
      <CardContent><form onSubmit={create} className='grid gap-3 sm:grid-cols-2 xl:grid-cols-3'>
        <Input placeholder='Код (например, RUSTY10)' value={form.code} onChange={e=>setForm({...form,code:e.target.value})} required />
        <select className='h-9 rounded-md border bg-background px-3 text-sm' value={form.type} onChange={e=>setForm({...form,type:e.target.value as Promo['type']})}><option value='percent'>Скидка, %</option><option value='fixed_price'>Фиксированная цена, ₽</option></select>
        <Input type='number' min='1' value={form.value} onChange={e=>setForm({...form,value:e.target.value})} required />
        <Input type='number' min='1' max='100000' value={form.maxUses} onChange={e=>setForm({...form,maxUses:e.target.value})} required placeholder='Лимит использований' />
        <Input value={form.note} onChange={e=>setForm({...form,note:e.target.value})} placeholder='Комментарий' />
        <Input type='datetime-local' value={form.expiresAt} onChange={e=>setForm({...form,expiresAt:e.target.value})} />
        <div className='sm:col-span-2 xl:col-span-3'><Button disabled={busy}><Plus /> Создать промокод</Button></div>
      </form></CardContent>
    </Card>
    <Card><CardHeader><CardTitle>Существующие промокоды</CardTitle><CardDescription>Использованные коды нельзя удалить — их можно только отключить.</CardDescription></CardHeader>
      <CardContent><div className='overflow-x-auto'><Table><TableHeader><TableRow><TableHead>Код</TableHead><TableHead>Условие</TableHead><TableHead>Использовано</TableHead><TableHead>Статус</TableHead><TableHead>Окончание</TableHead><TableHead className='text-right'>Действия</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map(row=><TableRow key={row.code}><TableCell className='font-mono font-semibold'>{row.code}</TableCell><TableCell>{row.type==='percent'?row.value+'%':'Цена '+row.value+' ₽'}</TableCell><TableCell>{row.usedCount}/{row.maxUses}</TableCell><TableCell><Badge variant={row.active?'default':'secondary'}>{row.active?'Активен':'Отключён'}</Badge></TableCell><TableCell>{date(row.expiresAt)}</TableCell><TableCell><div className='flex justify-end gap-1'><Button size='sm' variant='outline' disabled={busy} onClick={()=>void toggle(row)}><Power /></Button><Button size='sm' variant='destructive' disabled={busy||row.usedCount>0} onClick={()=>void remove(row)}><Trash2 /></Button></div></TableCell></TableRow>)}
        {!rows.length&&<TableRow><TableCell colSpan={6} className='py-8 text-center text-muted-foreground'>Промокодов пока нет.</TableCell></TableRow>}</TableBody>
      </Table></div></CardContent>
    </Card>
  </PageFrame>
}

export function ContentPage() {
  const [json,setJson] = useState('')
  const [updatedAt,setUpdatedAt] = useState<string|null>(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const load=useCallback(async()=>{setError('');try{const r=await apiFetch<{content:unknown;updatedAt:string|null}>('/cms/content');setJson(JSON.stringify(r.content,null,2));setUpdatedAt(r.updatedAt)}catch(e){setError(e instanceof Error?e.message:'Не удалось загрузить контент')}},[])
  useEffect(()=>{void load()},[load])
  async function save(){let content:unknown;try{content=JSON.parse(json)}catch{setError('Некорректный JSON. Исправьте формат перед сохранением.');return}
    setBusy(true);setError('');try{await apiFetch('/cms/content',{method:'PUT',body:content});await load()}catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить контент')}finally{setBusy(false)}}
  return <PageFrame title='Контент сайта' description='Редактирование siteContent/main. Сервер очищает и проверяет данные перед записью.' refresh={()=>void load()}>
    <ErrorText value={error}/>
    <Card><CardHeader><CardTitle>Публичный контент</CardTitle><CardDescription>Последнее обновление: {date(updatedAt)}</CardDescription></CardHeader>
      <CardContent className='space-y-3'><Textarea value={json} onChange={e=>setJson(e.target.value)} rows={22} className='font-mono text-xs' spellCheck={false}/><Button onClick={()=>void save()} disabled={busy}><Save/> {busy?'Сохранение…':'Сохранить контент'}</Button></CardContent>
    </Card>
  </PageFrame>
}

type AuditEntry={id:string;at:string|null;action:string;target:string;role:string;details:Record<string,unknown>}
export function AuditPage() {
  const [rows,setRows]=useState<AuditEntry[]>([])
  const [error,setError]=useState('')
  const load=useCallback(async()=>{setError('');try{setRows((await apiFetch<{entries:AuditEntry[]}>('/cms/audit')).entries)}catch(e){setError(e instanceof ApiError&&e.status===403?'Журнал доступен только владельцу проекта.':e instanceof Error?e.message:'Не удалось загрузить журнал')}},[])
  useEffect(()=>{void load()},[load])
  const names:Record<string,string>={ban:'Блокировка',unban:'Снятие блокировки',role:'Изменение роли',promo_create:'Создание промокода',promo_toggle:'Изменение промокода',promo_delete:'Удаление промокода',content_update:'Изменение контента'}
  return <PageFrame title='Журнал действий' description='Аудит административных операций.' refresh={()=>void load()}>
    <ErrorText value={error}/>
    <Card><CardHeader><CardTitle>Последние действия</CardTitle><CardDescription>Записи из коллекции adminAudit.</CardDescription></CardHeader>
      <CardContent><div className='overflow-x-auto'><Table><TableHeader><TableRow><TableHead>Время</TableHead><TableHead>Действие</TableHead><TableHead>Объект</TableHead><TableHead>Роль</TableHead><TableHead>Подробности</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map(row=><TableRow key={row.id}><TableCell>{date(row.at)}</TableCell><TableCell>{names[row.action]||row.action}</TableCell><TableCell className='font-mono text-xs'>{row.target}</TableCell><TableCell>{row.role}</TableCell><TableCell className='max-w-sm break-all text-xs'>{JSON.stringify(row.details)}</TableCell></TableRow>)}
        {!rows.length&&<TableRow><TableCell colSpan={5} className='py-8 text-center text-muted-foreground'>Нет записей или доступ ограничен.</TableCell></TableRow>}</TableBody>
      </Table></div></CardContent>
    </Card>
  </PageFrame>
}

type VipUser={steamId64:string;nickname:string;registeredAt:string|null;lastAuthorizedAt:string|null;vipStatus:string|null;vipExpiresAt:string|null;vipPermanent?:boolean;vipProcessingUntil?:string|null;vipDeliveryError?:string|null}
export function VipPage() {
  const [rows,setRows]=useState<VipUser[]>([])
  const [cursor,setCursor]=useState<string|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState('')
  const load=useCallback(async(next:string|null=null,append=false)=>{setError('');try{const url=new URL(apiBase+'/admin/users');if(next)url.searchParams.set('cursor',next);const token=await auth.currentUser?.getIdToken();if(!token)throw new Error('unauthorized');const response=await fetch(url,{headers:{Authorization:'Bearer '+token},cache:'no-store'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(response.status===403?'Доступ к VIP-разделу есть только у владельца.':data.error||'Не удалось загрузить игроков');setRows(old=>append?[...old,...(data.users||[])]:data.users||[]);setCursor(data.nextCursor||null)}catch(e){setError(e instanceof Error?e.message:'Ошибка загрузки')}},[])
  useEffect(()=>{void load()},[load])
  async function action(row:VipUser,kind:'grant'|'revoke',duration:'10d'|'permanent'='10d'){
    const reason=window.prompt(kind==='grant'?'Причина выдачи VIP:':'Причина отзыва VIP:')?.trim()||''
    if(reason.length<3)return
    if(!window.confirm((kind==='grant'?'Выдать VIP '+(duration==='permanent'?'навсегда':'на 10 дней')+' игроку ':'Отозвать VIP у ')+row.nickname+'?'))return
    setBusy(row.steamId64);setError('')
    try{const token=await auth.currentUser?.getIdToken();if(!token)throw new Error('unauthorized');const response=await fetch(apiBase+'/admin/users/'+encodeURIComponent(row.steamId64)+'/vip-'+(kind==='grant'?'grant':'revoke'),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(kind==='grant'?{duration,reason}:{reason})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error==='carbon_bridge_offline'?'Carbon/RCON-мост недоступен. VIP не изменён.':data.error||'Операция не выполнена');await load()}catch(e){setError(e instanceof Error?e.message:'Ошибка VIP-операции')}finally{setBusy('')}
  }
  return <PageFrame title='VIP' description='Ручная выдача и отзыв VIP через существующий Carbon bridge.' refresh={()=>void load()}>
    <ErrorText value={error}/>
    <Card><CardHeader><CardTitle>Игроки и VIP-статусы</CardTitle><CardDescription>Изменения доступны только владельцу и выполняются через защищённые backend endpoints.</CardDescription></CardHeader>
      <CardContent><div className='overflow-x-auto'><Table><TableHeader><TableRow><TableHead>Игрок</TableHead><TableHead>SteamID64</TableHead><TableHead>Статус</TableHead><TableHead>Истекает</TableHead><TableHead>Ошибка доставки</TableHead><TableHead className='text-right'>Действия</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map(row=><TableRow key={row.steamId64}><TableCell className='font-medium'>{row.nickname}</TableCell><TableCell className='font-mono text-xs'>{row.steamId64}</TableCell><TableCell>{row.vipPermanent?'Навсегда':row.vipStatus||'Нет VIP'}</TableCell><TableCell>{row.vipPermanent?'—':date(row.vipExpiresAt)}</TableCell><TableCell className='max-w-xs text-xs text-destructive'>{row.vipDeliveryError||'—'}</TableCell><TableCell><div className='flex justify-end gap-1'><Button size='sm' disabled={!!busy} onClick={()=>void action(row,'grant','10d')}>10 дней</Button><Button size='sm' variant='outline' disabled={!!busy} onClick={()=>void action(row,'grant','permanent')}>Навсегда</Button><Button size='sm' variant='destructive' disabled={!!busy||!row.vipStatus} onClick={()=>void action(row,'revoke')}>Отозвать</Button></div></TableCell></TableRow>)}
        {!rows.length&&<TableRow><TableCell colSpan={6} className='py-8 text-center text-muted-foreground'>Нет данных или доступ ограничен.</TableCell></TableRow>}</TableBody></Table></div>
        {cursor&&<div className='mt-4'><Button variant='outline' onClick={()=>void load(cursor,true)} disabled={!!busy}>Загрузить ещё</Button></div>}
      </CardContent>
    </Card>
  </PageFrame>
}

type Order={id:string;steamId64:string|null;displayName:string;product:string;amount:number|null;currency:string;status:string;paymentMode:string;isTest:boolean;paymentMethod:string|null;createdAt:string|null;paidAt:string|null;vipStatus:string|null;vipExpiresAt:string|null;vipPermanent:boolean}
export function OrdersPage() {
  const [rows,setRows]=useState<Order[]>([])
  const [error,setError]=useState('')
  const load=useCallback(async()=>{setError('');try{const token=await auth.currentUser?.getIdToken();if(!token)throw new Error('unauthorized');const response=await fetch(apiBase+'/admin/orders',{headers:{Authorization:'Bearer '+token},cache:'no-store'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(response.status===403?'Заказы доступны только владельцу проекта.':data.error||'Не удалось загрузить заказы');setRows(data.orders||[])}catch(e){setError(e instanceof Error?e.message:'Ошибка загрузки заказов')}},[])
  useEffect(()=>{void load()},[load])
  return <PageFrame title='Заказы' description='История заказов и статусы VIP-доставки. Реальные платежи не инициируются из этого раздела.' refresh={()=>void load()}>
    <ErrorText value={error}/>
    <Card><CardHeader><CardTitle>Заказы</CardTitle><CardDescription>Последние 100 записей из Firestore.</CardDescription></CardHeader>
      <CardContent><div className='overflow-x-auto'><Table><TableHeader><TableRow><TableHead>Покупатель</TableHead><TableHead>SteamID64</TableHead><TableHead>Товар</TableHead><TableHead>Дата</TableHead><TableHead>Сумма</TableHead><TableHead>Статус</TableHead><TableHead>VIP</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map(row=><TableRow key={row.id}><TableCell>{row.displayName}</TableCell><TableCell className='font-mono text-xs'>{row.steamId64||'—'}</TableCell><TableCell>{row.product}</TableCell><TableCell>{date(row.createdAt)}</TableCell><TableCell>{row.amount==null?'—':row.amount+' '+row.currency}</TableCell><TableCell><Badge variant={row.status==='paid'?'default':'secondary'}>{row.status}</Badge>{row.isTest&&<div className='text-xs text-muted-foreground'>Тестовый</div>}</TableCell><TableCell>{row.vipPermanent?'Навсегда':row.vipStatus||'—'}</TableCell></TableRow>)}
        {!rows.length&&<TableRow><TableCell colSpan={7} className='py-8 text-center text-muted-foreground'>Нет заказов или доступ ограничен.</TableCell></TableRow>}</TableBody></Table></div>
      </CardContent>
    </Card>
  </PageFrame>
}


type ServerStatus = { online: boolean | null; available?: boolean; players?: number; maxPlayers?: number }
export function ServerPage() {
  const [status,setStatus]=useState<ServerStatus|null>(null)
  const [error,setError]=useState('')
  const load=useCallback(async()=>{setError('');try{setStatus(await apiFetch<ServerStatus>('/public/server-status'))}catch(e){setError(e instanceof Error?e.message:'Статус сервера недоступен')}},[])
  useEffect(()=>{void load()},[load])
  const online=status?.online===true
  return <PageFrame title='Сервер' description='Текущее состояние игрового сервера из backend status cache.' refresh={()=>void load()}>
    <ErrorText value={error}/>
    <div className='grid gap-4 sm:grid-cols-2'>
      <Card><CardHeader><CardTitle>Состояние</CardTitle><CardDescription>Последнее доступное состояние сервера.</CardDescription></CardHeader><CardContent><div className='flex items-center gap-3'><span className={'size-3 rounded-full '+(online?'bg-emerald-500':status?.online===false?'bg-destructive':'bg-muted-foreground/40')}/><span className='text-xl font-semibold'>{online?'В сети':status?.online===false?'Не в сети':'Нет данных'}</span></div></CardContent></Card>
      <Card><CardHeader><CardTitle>Игроки онлайн</CardTitle><CardDescription>Текущее количество подключённых игроков.</CardDescription></CardHeader><CardContent><div className='text-3xl font-bold tabular-nums'>{typeof status?.players==='number'&&typeof status?.maxPlayers==='number'?status.players+' / '+status.maxPlayers:'—'}</div></CardContent></Card>
    </div>
    <p className='text-xs text-muted-foreground'>Это мониторинг статуса. Перезапуск, RCON-команды и изменение настроек сервера здесь не включены.</p>
  </PageFrame>
}

type WipeRow={wipeId:string;kind:'global'|'map'|string;label:string;startedAt:string|null}
export function WipesPage() {
  const [rows,setRows]=useState<WipeRow[]>([])
  const [error,setError]=useState('')
  const load=useCallback(async()=>{setError('');try{setRows((await apiFetch<{wipes:WipeRow[]}>('/public/player-stats/wipes')).wipes)}catch(e){setError(e instanceof ApiError&&e.status===403?'История вайпов доступна только владельцу проекта.':e instanceof Error?e.message:'Не удалось загрузить историю вайпов')}},[])
  useEffect(()=>{void load()},[load])
  return <PageFrame title='История вайпов' description='История глобальных и обычных вайпов из статистики Rust.' refresh={()=>void load()}>
    <ErrorText value={error}/>
    <Card><CardHeader><CardTitle>Последние вайпы</CardTitle><CardDescription>Сохранённые периоды статистики. Текущий период не показывается в архиве.</CardDescription></CardHeader>
      <CardContent><div className='overflow-x-auto'><Table><TableHeader><TableRow><TableHead>Название</TableHead><TableHead>Тип</TableHead><TableHead>Дата начала</TableHead><TableHead>ID</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map(row=><TableRow key={row.wipeId}><TableCell className='font-medium'>{row.label}</TableCell><TableCell><Badge variant={row.kind==='global'?'default':'secondary'}>{row.kind==='global'?'Глобальный':'Карта'}</Badge></TableCell><TableCell>{date(row.startedAt)}</TableCell><TableCell className='font-mono text-xs'>{row.wipeId}</TableCell></TableRow>)}
        {!rows.length&&<TableRow><TableCell colSpan={4} className='py-8 text-center text-muted-foreground'>Архив вайпов пуст.</TableCell></TableRow>}</TableBody></Table></div>
      </CardContent>
    </Card>
  </PageFrame>
}
