import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { IconRefresh as RefreshCw, IconDeviceFloppy as Save, IconPlus as Plus, IconTrash as Trash2, IconPower as Power } from '@tabler/icons-react'
import { ApiError, apiBase, apiFetch } from '@/lib/api'
import { auth } from '@/lib/firebase'
import { sanitizeInputValue, validationProfile } from '@/lib/input-validation'
import { useAdminAutoRefresh } from '@/hooks/use-admin-auto-refresh'
import { useLiveRefresh } from '@/lib/live-sync'
import { toast } from 'sonner'
import { RustModerationPanel } from './moderation'

type NativeProps = { children?: React.ReactNode; className?: string }
function Button({ children, className = '', variant = 'default', size, ...props }: NativeProps & React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default'|'outline'|'destructive'; size?: 'sm'|'default' }) {
  const color = variant === 'outline' ? 'btn-outline-secondary' : variant === 'destructive' ? 'btn-danger' : 'btn-primary'
  return <button className={`btn ${color} ${size === 'sm' ? 'btn-sm' : ''} ${className}`} {...props}>{children}</button>
}
function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const profile = validationProfile({ dataset: event.currentTarget.dataset, id: props.id, ariaLabel: typeof props['aria-label'] === 'string' ? props['aria-label'] : undefined, placeholder: props.placeholder, type: props.type });
    if (profile) event.currentTarget.value = sanitizeInputValue(event.currentTarget.value, profile);
    props.onChange?.(event);
  };
  return <input {...props} onChange={handleChange} className={'form-control ' + (props.className || '')} />;
}
function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const handleChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (!props.className?.includes('font-mono')) event.currentTarget.value = sanitizeInputValue(event.currentTarget.value, 'multilineText');
    props.onChange?.(event);
  };
  return <textarea {...props} onChange={handleChange} className={'form-control ' + (props.className || '')} />;
}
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
const remaining = (value: number | null | undefined) => {
  if (value == null) return '—'
  const total = Math.max(0, Math.floor(value / 1000))
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  return days > 0 ? `${days} дн. ${hours} ч.` : hours > 0 ? `${hours} ч. ${minutes} мин.` : `${minutes} мин.`
}

type Promo = { code: string; type: 'percent' | 'fixed_price'; value: number; maxUses: number; usedCount: number; active: boolean; expiresAt: string | null; note: string }
export function PromosPage() {
  const [rows, setRows] = useState<Promo[]>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [canManage, setCanManage] = useState(false)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<Promo | null>(null)
  const [editForm, setEditForm] = useState({ code: '', type: 'percent' as Promo['type'], value: '10', maxUses: '100', note: '', expiresAt: '', active: true })
  const [form, setForm] = useState({ code: '', type: 'percent' as Promo['type'], value: '10', maxUses: '100', note: '', expiresAt: '' })
  const load = useCallback(async () => { setError(''); try { setRows((await apiFetch<{promos:Promo[]}>('/cms/promos')).promos); setCanManage(true) } catch(e) { setCanManage(!(e instanceof ApiError && e.status === 403)); setRows([]); setError(e instanceof Error ? e.message : 'Не удалось загрузить промокоды') } }, [])
  useEffect(() => { void load() }, [load])
  useAdminAutoRefresh(load)
  function openEdit(row: Promo) {
    const expiry = row.expiresAt ? new Date(row.expiresAt) : null
    const localExpiry = expiry && !Number.isNaN(expiry.getTime())
      ? new Date(expiry.getTime() - expiry.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : ''
    setEditForm({ code: row.code, type: row.type, value: String(row.value), maxUses: String(row.maxUses), note: row.note || '', expiresAt: localExpiry, active: row.active })
    setEditing(row)
    setError('')
    setSuccess('')
  }
  async function create(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setSuccess('')
    try {
      await apiFetch('/cms/promos', { method: 'POST', body: {
        code: form.code, type: form.type, value: Number(form.value), maxUses: Number(form.maxUses),
        note: form.note, ...(form.expiresAt ? { expiresAt: new Date(form.expiresAt).toISOString() } : {}),
      } })
      setForm({ code: '', type: 'percent', value: '10', maxUses: '100', note: '', expiresAt: '' })
      setSuccess('Промокод создан.')
      await load()
    } catch(e) { setError(e instanceof Error ? e.message : 'Не удалось создать промокод') }
    finally { setBusy(false) }
  }
  async function saveEdit(event: FormEvent) {
    event.preventDefault()
    if (!editing) return
    setBusy(true); setError(''); setSuccess('')
    try {
      await apiFetch('/cms/promos/' + encodeURIComponent(editing.code), { method: 'PATCH', body: {
        code: editForm.code, type: editForm.type, value: Number(editForm.value), maxUses: Number(editForm.maxUses),
        note: editForm.note, expiresAt: editForm.expiresAt ? new Date(editForm.expiresAt).toISOString() : null,
        active: editForm.active,
      } })
      setEditing(null)
      setSuccess('Промокод обновлён.')
      await load()
    } catch(e) { setError(e instanceof Error ? e.message : 'Не удалось обновить промокод') }
    finally { setBusy(false) }
  }
  async function toggle(row: Promo) {
    setBusy(true); setError(''); setSuccess('')
    try { await apiFetch('/cms/promos/' + encodeURIComponent(row.code), { method: 'PATCH', body: { active: !row.active } }); setSuccess('Статус промокода изменён.'); await load() }
    catch(e) { setError(e instanceof Error ? e.message : 'Не удалось изменить промокод') }
    finally { setBusy(false) }
  }
  async function remove(row: Promo) {
    if (!window.confirm('Удалить промокод ' + row.code + '?')) return
    setBusy(true); setError(''); setSuccess('')
    try { await apiFetch('/cms/promos/' + encodeURIComponent(row.code), { method: 'DELETE' }); setSuccess('Промокод удалён.'); await load() }
    catch(e) { setError(e instanceof Error ? e.message : 'Не удалось удалить промокод') }
    finally { setBusy(false) }
  }
  return <PageFrame title='Промокоды' description='Управление кодами, скидками, лимитами и сроками действия.' refresh={() => void load()}>
    <ErrorText value={error} />
    {success && <div role='status' className='alert alert-success'>{success}</div>}
    {canManage && <Card><CardHeader><CardTitle>Новый промокод</CardTitle><CardDescription>Ограничения и срок действия проверяются backend.</CardDescription></CardHeader>
      <CardContent><form onSubmit={create} className='grid gap-3 sm:grid-cols-2 xl:grid-cols-3'>
        <Input data-validation='code' placeholder='Код (например, RUSTY10)' value={form.code} onChange={e=>setForm({...form,code:e.target.value})} required />
        <select aria-label='Тип скидки' className='h-9 rounded-md border bg-background px-3 text-sm' value={form.type} onChange={e=>setForm({...form,type:e.target.value as Promo['type']})}><option value='percent'>Скидка, %</option><option value='fixed_price'>Фиксированная цена, ₽</option></select>
        <Input aria-label='Размер скидки или цена' type='number' min='0' value={form.value} onChange={e=>setForm({...form,value:e.target.value})} required />
        <Input aria-label='Лимит активаций' type='number' min='1' max='100000' value={form.maxUses} onChange={e=>setForm({...form,maxUses:e.target.value})} required placeholder='Лимит использований' />
        <Input aria-label='Комментарий' value={form.note} onChange={e=>setForm({...form,note:e.target.value})} placeholder='Комментарий' />
        <Input aria-label='Срок действия' type='datetime-local' value={form.expiresAt} onChange={e=>setForm({...form,expiresAt:e.target.value})} />
        <div className='sm:col-span-2 xl:col-span-3'><Button disabled={busy}><Plus /> Создать промокод</Button></div>
      </form></CardContent>
    </Card>}
    <Card className='rl-promo-list-card'><CardHeader><CardTitle>Существующие промокоды</CardTitle><CardDescription>Использованные коды нельзя удалить — их можно только отключить. В столбце использования показан остаток активаций.</CardDescription></CardHeader>
      <CardContent><div className='rl-promo-table-wrap'><Table><TableHeader><TableRow><TableHead>Код</TableHead><TableHead>Условие</TableHead><TableHead>Использования</TableHead><TableHead>Статус</TableHead><TableHead>Окончание</TableHead>{canManage && <TableHead className='text-right'>Действия</TableHead>}</TableRow></TableHeader>
        <TableBody>{rows.map(row=><TableRow key={row.code}><TableCell className='font-mono font-semibold'>{row.code}</TableCell><TableCell>{row.type==='percent'?row.value+'%':'Цена '+row.value+' ₽'}</TableCell><TableCell><div className='rl-promo-usage'><div className='rl-promo-usage-label'><span>{row.usedCount} из {row.maxUses}</span><strong>{Math.max(0,row.maxUses-row.usedCount)} осталось</strong></div><div className='rl-promo-progress' role='progressbar' aria-valuemin={0} aria-valuemax={row.maxUses} aria-valuenow={Math.min(row.usedCount,row.maxUses)}><span style={{width:Math.min(100,row.maxUses>0?row.usedCount/row.maxUses*100:0)+'%'}} /></div></div></TableCell><TableCell><Badge variant={row.active?'default':'secondary'}>{row.active?'Активен':'Отключён'}</Badge></TableCell><TableCell>{date(row.expiresAt)}</TableCell>{canManage && <TableCell><div className='rl-promo-row-actions'><Button size='sm' variant='outline' disabled={busy} onClick={()=>openEdit(row)}>Изменить</Button><Button size='sm' variant='outline' disabled={busy} title={row.active?'Отключить промокод':'Включить промокод'} aria-label={row.active?'Отключить промокод':'Включить промокод'} onClick={()=>void toggle(row)}><Power /></Button><Button size='sm' variant='destructive' disabled={busy||row.usedCount>0} title='Удалить промокод' aria-label='Удалить промокод' onClick={()=>void remove(row)}><Trash2 /></Button></div></TableCell>}</TableRow>)}
        {!rows.length&&<TableRow><TableCell colSpan={6} className='py-8 text-center text-muted-foreground'>Промокодов пока нет.</TableCell></TableRow>}</TableBody>
      </Table></div></CardContent>
    </Card>
    {canManage && editing && <div className='rl-promo-modal' role='presentation' onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)setEditing(null)}}>
      <div className='rl-promo-dialog' role='dialog' aria-modal='true' aria-labelledby='promo-edit-title'>
        <form className='rl-promo-modal-content' onSubmit={saveEdit}>
          <div className='rl-promo-modal-header'><div><h3 id='promo-edit-title'>Редактирование промокода</h3><p>{editing.code} · использовано {editing.usedCount} из {editing.maxUses}, осталось {Math.max(0,editing.maxUses-editing.usedCount)}</p></div><button type='button' className='rl-promo-close' aria-label='Закрыть' disabled={busy} onClick={()=>setEditing(null)}>×</button></div>
          <div className='rl-promo-modal-body'>
            <label className='rl-promo-field'>Код<Input data-validation='code' value={editForm.code} onChange={e=>setEditForm({...editForm,code:e.target.value})} required /></label>
            <label className='rl-promo-field'>Тип скидки<select className='form-select' value={editForm.type} onChange={e=>setEditForm({...editForm,type:e.target.value as Promo['type']})}><option value='percent'>Процент</option><option value='fixed_price'>Фиксированная цена, ₽</option></select></label>
            <label className='rl-promo-field'>Размер скидки / цена<Input type='number' min='0' value={editForm.value} onChange={e=>setEditForm({...editForm,value:e.target.value})} required /></label>
            <div className='rl-promo-field'><label htmlFor='rl-promo-max-uses'>Лимит активаций</label><Input id='rl-promo-max-uses' type='number' min={editing.usedCount} max='100000' value={editForm.maxUses} onChange={e=>setEditForm({...editForm,maxUses:e.target.value})} required /><small>Не меньше уже использованного количества: {editing.usedCount}.</small></div>
            <label className='rl-promo-field'>Комментарий<Input value={editForm.note} onChange={e=>setEditForm({...editForm,note:e.target.value})} /></label>
            <label className='rl-promo-field'>Срок действия<Input type='datetime-local' value={editForm.expiresAt} onChange={e=>setEditForm({...editForm,expiresAt:e.target.value})} /></label>
            <label className='rl-promo-active'><input type='checkbox' checked={editForm.active} onChange={e=>setEditForm({...editForm,active:e.target.checked})}/><span>Промокод активен</span></label>
          </div>
          <div className='rl-promo-modal-footer'><Button type='button' variant='outline' disabled={busy} onClick={()=>setEditing(null)}>Отмена</Button><Button type='submit' disabled={busy}>{busy?'Сохранение…':'Сохранить изменения'}</Button></div>
        </form>
      </div>
    </div>}
  </PageFrame>
}

export function ContentPage() {
  const [json,setJson] = useState('')
  const savedJson = useRef('')
  const [updatedAt,setUpdatedAt] = useState<string|null>(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const load=useCallback(async()=>{setError('');try{const r=await apiFetch<{content:unknown;updatedAt:string|null}>('/cms/content');const next=JSON.stringify(r.content,null,2);savedJson.current=next;setJson(next);setUpdatedAt(r.updatedAt)}catch(e){setError(e instanceof Error?e.message:'Не удалось загрузить контент')}},[])
  useEffect(()=>{void load()},[load])
  useAdminAutoRefresh(load,!busy&&json===savedJson.current)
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
  useAdminAutoRefresh(load)
  const names:Record<string,string>={ban:'Блокировка',unban:'Снятие блокировки',role:'Изменение роли',promo_create:'Создание промокода',promo_toggle:'Изменение промокода',promo_delete:'Удаление промокода',content_update:'Изменение контента',vip_auto_expired:'Автоматическое снятие VIP по истечении срока'}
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

type VipUser={steamId64:string;nickname:string;registeredAt:string|null;lastAuthorizedAt:string|null;vipStatus:string|null;vipExpiresAt:string|null;vipActive?:boolean;vipRemainingMs?:number|null;expiresAt?:string|null;vipPermanent?:boolean;vipProcessingUntil?:string|null;vipDeliveryError?:string|null}
type VipProfile={
  user:{uid:string;steamId64:string;displayName:string|null;avatarUrl:string|null;role:string;createdAt:string|null;vip:{status:string;permanent:boolean;expiresAt:string|null;remainingMs:number|null;active:boolean;canRevoke:boolean;lastDeliveryError:string|null}|null}
  orders:{id:string;amount:number|null;status:string;createdAt:string|null;vipStatus:string|null;vipExpiresAt:string|null;vipActive?:boolean;vipRemainingMs?:number|null}[]
  ips:{ip:string;firstAt:string|null;lastAt:string|null;count:number}[]
}
export function VipPage() {
  const [rows,setRows]=useState<VipUser[]>([])
  const [cursor,setCursor]=useState<string|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState('')
  const [profile,setProfile]=useState<VipProfile|null>(null)
  const [profileLoading,setProfileLoading]=useState(false)
  const [revokeTarget,setRevokeTarget]=useState<VipUser|null>(null)
  const [revokeReason,setRevokeReason]=useState('')
  const load=useCallback(async(next:string|null=null,append=false)=>{setError('');try{const params=new URLSearchParams();if(next)params.set('cursor',next);const token=await auth.currentUser?.getIdToken();if(!token)throw new Error('unauthorized');const url=new URL(apiBase+'/admin/users');params.forEach((value,key)=>url.searchParams.set(key,value));const response=await fetch(url,{headers:{Authorization:'Bearer '+token,'X-Site-Id':new URLSearchParams(window.location.search).get('siteId')||'rusty-lub-online'},cache:'no-store'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new ApiError(response.status===403?'Доступ к VIP-разделу есть только у владельца.':data.error||'Не удалось загрузить игроков',response.status);setRows(old=>append?[...old,...(data?.users||[])]:data?.users||[]);setCursor(data?.nextCursor||null)}catch(e){setError(e instanceof Error?e.message:'Ошибка загрузки')}},[])
  useEffect(()=>{void load()},[load])
  useAdminAutoRefresh(load)
  useEffect(()=>{const steamId64=profile?.user.steamId64;if(!steamId64)return;const timer=window.setInterval(()=>{void apiFetch<VipProfile>('/cms/users/steam_'+encodeURIComponent(steamId64)).then(setProfile).catch(()=>{})},30000);return()=>window.clearInterval(timer)},[profile?.user.steamId64])
  async function openProfile(row:VipUser) {
    setProfileLoading(true);setError('')
    try { setProfile(await apiFetch<VipProfile>('/cms/users/steam_'+encodeURIComponent(row.steamId64))) }
    catch(e) { toast.error(e instanceof Error?e.message:'Не удалось загрузить профиль игрока') }
    finally { setProfileLoading(false) }
  }
  async function action(row:VipUser,kind:'grant'|'revoke',duration:'14d'|'permanent'='14d'){
    if(kind==='revoke'){setRevokeTarget(row);setRevokeReason('');return}
    const reason=window.prompt('Причина выдачи VIP:')?.trim()||''
    if(reason.length<3)return
    if(!window.confirm('Выдать VIP '+(duration==='permanent'?'навсегда':'на 14 дней')+' игроку '+row.nickname+'?'))return
    setBusy(row.steamId64);setError('')
    try{
      const token=await auth.currentUser?.getIdToken()
      if(!token)throw new Error('unauthorized')
      const response=await fetch(apiBase+'/admin/users/'+encodeURIComponent(row.steamId64)+'/vip-grant',{
        method:'POST',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Site-Id':new URLSearchParams(window.location.search).get('siteId')||'rusty-lub-online'},
        body:JSON.stringify({duration,reason}),
      })
      const data=await response.json().catch(()=>({}))
      if(!response.ok)throw new Error(data.error==='carbon_bridge_offline'?'Carbon/RCON-мост недоступен. VIP не выдан.':data.error||'Не удалось выдать VIP')
      toast.success('Заявка на выдачу VIP отправлена')
      await load()
    }catch(e){toast.error(e instanceof Error?e.message:'Ошибка VIP-операции')}finally{setBusy('')}
  }
  async function submitRevoke(event:FormEvent) {
    event.preventDefault()
    if(!revokeTarget||revokeReason.trim().length<3)return
    setBusy(revokeTarget.steamId64);setError('')
    try {
      await apiFetch('/admin/users/'+encodeURIComponent(revokeTarget.steamId64)+'/vip-revoke',{method:'POST',body:{reason:revokeReason.trim()}})
      toast.success('Снятие VIP поставлено в очередь Carbon')
      setRevokeTarget(null);setRevokeReason('')
      if(profile?.user.steamId64===revokeTarget.steamId64)setProfile(null)
      await load()
    } catch(e) { toast.error(e instanceof Error?e.message:'Не удалось снять VIP') }
    finally { setBusy('') }
  }
  const vipStatus=(row:VipUser)=>{
    const expiresAt=row.expiresAt||row.vipExpiresAt
    const active=row.vipActive??(row.vipStatus==='active'&&(row.vipPermanent===true||(!expiresAt||Date.parse(expiresAt)>Date.now())))
    if(row.vipPermanent&&row.vipStatus==='active')return <span className='badge bg-success-lt'>VIP Queue Pass активен · навсегда</span>
    if(active)return <div className='d-flex flex-column align-items-start gap-1'><span className='badge bg-success-lt'>VIP Queue Pass активен</span><span className='small text-secondary'>Действует до {date(expiresAt)}</span><span className='small text-secondary'>Осталось: {remaining(row.vipRemainingMs??(expiresAt?Date.parse(expiresAt)-Date.now():null))}</span></div>
    if(row.vipStatus==='expired'||(row.vipStatus!=='revoked'&&row.vipStatus!=='revoke_pending'&&expiresAt&&Date.parse(expiresAt)<=Date.now()))return <span className='badge bg-secondary-lt'>Истёк</span>
    return <span className='badge bg-secondary-lt'>{row.vipStatus==='revoked'?'Отозван':row.vipStatus||'Нет VIP'}</span>
  }
  return <PageFrame title='VIP' description='Ручная выдача и отзыв VIP через существующий Carbon bridge.' refresh={()=>void load()}>
    <ErrorText value={error}/>
    <Card><CardHeader><CardTitle>Игроки и VIP-статусы</CardTitle><CardDescription>Срок привилегии, история покупок и досрочное снятие через защищённые backend endpoints.</CardDescription></CardHeader>
      <CardContent><div className='overflow-x-auto'><Table><TableHeader><TableRow><TableHead>Игрок</TableHead><TableHead>SteamID64</TableHead><TableHead>Статус VIP</TableHead><TableHead>Ошибка доставки</TableHead><TableHead className='text-right'>Действия</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map(row=><TableRow key={row.steamId64}><TableCell className='font-medium'><button type='button' className='btn btn-link p-0 text-reset text-decoration-none' onClick={()=>void openProfile(row)}>{row.nickname}</button><div className='small text-secondary'>Регистрация: {date(row.registeredAt)}</div></TableCell><TableCell className='font-mono text-xs'>{row.steamId64}</TableCell><TableCell>{vipStatus(row)}</TableCell><TableCell className='max-w-xs text-xs text-danger'>{row.vipDeliveryError||'—'}</TableCell><TableCell><div className='d-flex flex-wrap justify-content-end gap-1'><Button size='sm' variant='outline' onClick={()=>void openProfile(row)} disabled={!!busy||profileLoading}>Профиль</Button><Button size='sm' disabled={!!busy} onClick={()=>void action(row,'grant','14d')}>14 дней</Button><Button size='sm' variant='outline' disabled={!!busy} onClick={()=>void action(row,'grant','permanent')}>Навсегда</Button><Button size='sm' variant='destructive' disabled={!!busy||!row.vipStatus||row.vipStatus==='expired'||row.vipStatus==='revoked'} onClick={()=>void action(row,'revoke')}>Снять VIP</Button></div></TableCell></TableRow>)}
        {!rows.length&&<TableRow><TableCell colSpan={5} className='py-8 text-center text-muted-foreground'>Нет данных или доступ ограничен.</TableCell></TableRow>}</TableBody></Table></div>
        {cursor&&<div className='mt-4'><Button variant='outline' onClick={()=>void load(cursor,true)} disabled={!!busy}>Загрузить ещё</Button></div>}
      </CardContent>
    </Card>
    {profile&&<div className='modal modal-blur show d-block' role='presentation' onMouseDown={event=>{if(event.target===event.currentTarget)setProfile(null)}}>
      <div className='modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable' role='dialog' aria-modal='true' aria-labelledby='vip-profile-title'>
        <div className='modal-content'>
          <div className='modal-header'><div><div className='text-secondary small'>Профиль игрока</div><h3 id='vip-profile-title' className='modal-title'>{profile.user.displayName||'Без имени'}</h3></div><button type='button' className='btn-close' aria-label='Закрыть' onClick={()=>setProfile(null)}/></div>
          <div className='modal-body'>
            <div className='d-flex flex-wrap align-items-center gap-3 mb-3'>{profile.user.avatarUrl&&<img src={profile.user.avatarUrl} alt='' className='avatar avatar-lg'/>}<div><div className='font-monospace'>{profile.user.steamId64}</div><div className='small text-secondary'>Роль: {profile.user.role} · Регистрация: {date(profile.user.createdAt)}</div></div></div>
            <Card><CardHeader><CardTitle>VIP Queue Pass</CardTitle></CardHeader><CardContent>
              {profile.user.vip?.active?<><span className='badge bg-success-lt'>VIP Queue Pass активен</span><div className='mt-2'>Действует до: <strong>{profile.user.vip.permanent?'Навсегда':date(profile.user.vip.expiresAt)}</strong></div>{!profile.user.vip.permanent&&<div className='text-secondary small'>Осталось: {remaining(profile.user.vip.remainingMs)}</div>}</>:<span className='badge bg-secondary-lt'>{profile.user.vip?.status==='expired'?'Истёк':profile.user.vip?.status||'VIP отсутствует'}</span>}
              {profile.user.vip?.lastDeliveryError&&<div className='alert alert-danger mt-2 mb-0'>{profile.user.vip.lastDeliveryError}</div>}
              {profile.user.vip?.canRevoke&&<div className='mt-3'><Button variant='destructive' size='sm' onClick={()=>{setProfile(null);setRevokeTarget({steamId64:profile.user.steamId64,nickname:profile.user.displayName||profile.user.steamId64,registeredAt:null,lastAuthorizedAt:null,vipStatus:profile.user.vip?.status||'active',vipExpiresAt:profile.user.vip?.expiresAt||null})}}>Снять VIP</Button></div>}
            </CardContent></Card>
            <Card className='mt-3'><CardHeader><CardTitle>Последние заказы</CardTitle></CardHeader><CardContent><Table><TableHeader><TableRow><TableHead>Заказ</TableHead><TableHead>Сумма</TableHead><TableHead>Статус оплаты</TableHead><TableHead>VIP</TableHead><TableHead>Дата</TableHead></TableRow></TableHeader><TableBody>{profile.orders.map(order=><TableRow key={order.id}><TableCell className='font-mono text-xs'>{order.id.slice(0,12)}</TableCell><TableCell>{order.amount??'—'}</TableCell><TableCell>{order.status}</TableCell><TableCell>{order.vipStatus==='active'?<span className='badge bg-success-lt'>Активен</span>:<span className='badge bg-secondary-lt'>{order.vipStatus==='expired'?'Истёк':order.vipStatus||'—'}</span>}{order.vipExpiresAt&&<div className='small text-secondary'>До {date(order.vipExpiresAt)}</div>}{order.vipActive&&<div className='small text-secondary'>Осталось: {remaining(order.vipRemainingMs??(Date.parse(order.vipExpiresAt||'')-Date.now()))}</div>}</TableCell><TableCell>{date(order.createdAt)}</TableCell></TableRow>)}{!profile.orders.length&&<TableRow><TableCell colSpan={5} className='text-center text-secondary'>Заказов нет.</TableCell></TableRow>}</TableBody></Table></CardContent></Card>
            <Card className='mt-3'><CardHeader><CardTitle>История IP</CardTitle></CardHeader><CardContent>{profile.ips.map(ip=><div key={ip.ip} className='border-bottom py-2 small'><span className='font-monospace'>{ip.ip}</span> · {ip.count} входов · {date(ip.lastAt)}</div>)}{!profile.ips.length&&<div className='text-secondary small'>Нет истории IP.</div>}</CardContent></Card>
          </div>
          <div className='modal-footer'><Button variant='outline' onClick={()=>setProfile(null)}>Закрыть</Button></div>
        </div>
      </div>
    </div>}
    {revokeTarget&&<div className='modal modal-blur show d-block' role='presentation' onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)setRevokeTarget(null)}}>
      <div className='modal-dialog modal-dialog-centered' role='dialog' aria-modal='true' aria-labelledby='vip-revoke-title'>
        <form className='modal-content' onSubmit={submitRevoke}>
          <div className='modal-header'><h3 id='vip-revoke-title' className='modal-title'>Досрочное снятие VIP</h3><button type='button' className='btn-close' aria-label='Закрыть' disabled={!!busy} onClick={()=>setRevokeTarget(null)}/></div>
          <div className='modal-body'><div className='fw-semibold'>{revokeTarget.nickname}</div><div className='font-monospace small text-secondary'>{revokeTarget.steamId64}</div><label className='form-label mt-3' htmlFor='vip-revoke-reason'>Причина снятия</label><Textarea id='vip-revoke-reason' rows={3} minLength={3} maxLength={300} required value={revokeReason} onChange={event=>setRevokeReason(event.target.value)} placeholder='Укажите причину…'/></div>
          <div className='modal-footer'><Button type='button' variant='outline' disabled={!!busy} onClick={()=>setRevokeTarget(null)}>Отмена</Button><Button type='submit' variant='destructive' disabled={!!busy||revokeReason.trim().length<3}>{busy?'Отправка…':'Подтвердить снятие'}</Button></div>
        </form>
      </div>
    </div>}
  </PageFrame>
}


type Order={id:string;steamId64:string|null;displayName:string;product:string;amount:number|null;currency:string;status:string;fulfillmentStatus:string|null;paymentMode:string;isTest:boolean;paymentMethod:string|null;createdAt:string|null;paidAt:string|null;vipStatus:string|null;vipExpiresAt:string|null;vipRemainingMs?:number|null;vipActive?:boolean;vipPermanent:boolean;promoCode?:string|null;customerReplies?:{message:string;role?:string;type?:string}[]}
type OrderDetail={order:Order & {customer:{uid:string|null;displayName:string;avatarUrl:string|null;steamId64:string|null;profileUrl:string|null;adminUrl:string|null};payment:{provider:string|null;method:string|null;methodId:string|null;transactionId:string|null;mode:string};entitlement:{status:string|null;permanent:boolean;expiresAt:string|null;deliveryAttempts:number;lastDeliveryError:string|null;lastDeliveryAt:string|null}|null;deliveryLogs?:unknown[];customerReplies?:{message:string;createdAt:string|null}[]};messages:{id:string;type:'public'|'internal';message:string;author:string;role:string;createdAt:string|null}[];technicalLogs:{at:string|null;source:string;status:string;message:string}[];permissions:{canReply:boolean;canManage:boolean;role:string}}
export function OrdersPage() {
  const [rows,setRows]=useState<Order[]>([])
  const [selected,setSelected]=useState<OrderDetail|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [reply,setReply]=useState('')
  const [replyType,setReplyType]=useState<'public'|'internal'>('public')
  const [status,setStatus]=useState('paid')
  const load=useCallback(async()=>{setError('');try{const data=await apiFetch<{orders:Order[]}>('/cms/orders');setRows(data.orders||[])}catch(e){setError(e instanceof Error?e.message:'Ошибка загрузки заказов')}},[])
  useEffect(()=>{void load();const timer=window.setInterval(()=>void load(),15000);return()=>window.clearInterval(timer)},[load])
  useLiveRefresh(['orders','support'],load)
  useEffect(()=>{const id=selected?.order.id;if(!id)return;const timer=window.setInterval(()=>{void apiFetch<OrderDetail>('/cms/orders/'+encodeURIComponent(id)).then(setSelected).catch(()=>{})},15000);return()=>window.clearInterval(timer)},[selected?.order.id])
  async function openOrder(id:string){setError('');setBusy(true);try{const detail=await apiFetch<OrderDetail>('/cms/orders/'+encodeURIComponent(id));setSelected(detail);setStatus(detail.order.status)}catch(e){setError(e instanceof Error?e.message:'Не удалось открыть заказ')}finally{setBusy(false)}}
  async function sendReply(event:FormEvent){event.preventDefault();if(!selected||!reply.trim())return;setBusy(true);setError('');try{await apiFetch('/cms/orders/'+encodeURIComponent(selected.order.id)+'/reply',{method:'POST',body:{type:replyType,message:reply.trim()}});setReply('');await openOrder(selected.order.id);await load()}catch(e){setError(e instanceof Error?e.message:'Не удалось отправить ответ')}finally{setBusy(false)}}
  async function updateOrder(body:Record<string,unknown>,confirmText:string){if(!selected||!window.confirm(confirmText))return;setBusy(true);setError('');try{await apiFetch('/cms/orders/'+encodeURIComponent(selected.order.id),{method:'PATCH',body});await openOrder(selected.order.id);await load()}catch(e){setError(e instanceof Error?e.message:'Не удалось изменить заказ')}finally{setBusy(false)}}
  const order=selected?.order
  return <PageFrame title='Заказы' description='Подробности оплаты, покупателя, VIP-доставки и обращения по каждому заказу.' refresh={()=>void load()}>
    <ErrorText value={error}/>
    <Card><CardHeader><CardTitle>Заказы</CardTitle><CardDescription>Последние 100 записей. Нажмите на заказ, чтобы открыть полную карточку.</CardDescription></CardHeader>
      <CardContent><Table><TableHeader><TableRow><TableHead>Покупатель</TableHead><TableHead>Обращения</TableHead><TableHead>Товар</TableHead><TableHead>Дата</TableHead><TableHead>Сумма</TableHead><TableHead>Оплата</TableHead><TableHead>Выдача</TableHead><TableHead/></TableRow></TableHeader>
        <TableBody>{rows.map(row=><TableRow key={row.id} className='cursor-pointer' onClick={()=>void openOrder(row.id)}><TableCell><div className='fw-medium'>{row.displayName}</div><div className='text-secondary small font-monospace'>{row.steamId64||'—'}</div></TableCell><TableCell>{(row.customerReplies||[]).filter(message=>message.role==='customer').length>0?<Badge variant='secondary'>Обращение · {(row.customerReplies||[]).filter(message=>message.role==='customer').length}</Badge>:'—'}</TableCell><TableCell>{row.product}</TableCell><TableCell>{date(row.createdAt)}</TableCell><TableCell>{row.amount==null?'—':row.amount+' '+row.currency}</TableCell><TableCell><Badge variant={row.status==='paid'?'default':'secondary'}>{row.status}</Badge></TableCell><TableCell>{row.vipActive?<><span className='badge bg-success-lt'>VIP Queue Pass активен</span>{row.vipPermanent?<div className='small text-secondary'>Навсегда</div>:<><div className='small text-secondary'>До {date(row.vipExpiresAt)}</div><div className='small text-secondary'>Осталось: {remaining(row.vipRemainingMs??(row.vipExpiresAt?Date.parse(row.vipExpiresAt)-Date.now():null))}</div></>}</>:row.vipStatus==='expired'||(row.vipStatus==='active'&&row.vipExpiresAt&&Date.parse(row.vipExpiresAt)<=Date.now())?<span className='badge bg-secondary-lt'>Истёк</span>:row.vipStatus==='revoked'?<span className='badge bg-secondary-lt'>Отозван</span>:row.fulfillmentStatus||row.vipStatus||'—'}</TableCell><TableCell><Button size='sm' variant='outline' onClick={event=>{event.stopPropagation();void openOrder(row.id)}}>Подробнее</Button></TableCell></TableRow>)}
        {!rows.length&&<TableRow><TableCell colSpan={8} className='py-8 text-center text-muted-foreground'>Заказов пока нет.</TableCell></TableRow>}</TableBody></Table>
      </CardContent>
    </Card>
    {order&&selected&&<div className='modal modal-blur show d-block' role='dialog' aria-modal='true' aria-label={'Заказ '+order.id} onMouseDown={event=>{if(event.target===event.currentTarget)setSelected(null)}}>
      <div className='modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable'><div className='modal-content'>
        <div className='modal-header'><div><div className='text-secondary small'>Детали заказа</div><h3 className='modal-title font-monospace'>{order.id}</h3></div><button type='button' className='btn-close' aria-label='Закрыть' onClick={()=>setSelected(null)}/></div>
        <div className='modal-body'><div className='row g-3'>
          <div className='col-lg-7'><Card><CardHeader><CardTitle>Основная информация</CardTitle></CardHeader><CardContent><dl className='row mb-0'>
            <dt className='col-sm-4'>Статус оплаты</dt><dd className='col-sm-8'>{order.status}</dd><dt className='col-sm-4'>Создан</dt><dd className='col-sm-8'>{date(order.createdAt)}</dd><dt className='col-sm-4'>Оплачен</dt><dd className='col-sm-8'>{date(order.paidAt)}</dd><dt className='col-sm-4'>Сумма</dt><dd className='col-sm-8'>{order.amount==null?'—':order.amount+' '+order.currency}</dd><dt className='col-sm-4'>Промокод</dt><dd className='col-sm-8'>{order.promoCode||'—'}</dd><dt className='col-sm-4'>Товар</dt><dd className='col-sm-8'>{order.product}</dd><dt className='col-sm-4'>Сервер</dt><dd className='col-sm-8'>{(order as Order & {server?:string|null}).server||'—'}</dd><dt className='col-sm-4'>Платёж</dt><dd className='col-sm-8'>{selected.order.payment.provider||'—'} / {selected.order.payment.method||'—'}</dd><dt className='col-sm-4'>ID транзакции</dt><dd className='col-sm-8 font-monospace'>{selected.order.payment.transactionId||'—'}</dd>
          </dl></CardContent></Card>
          <Card className='mt-3'><CardHeader><CardTitle>VIP и выдача</CardTitle></CardHeader><CardContent><dl className='row mb-0'><dt className='col-sm-4'>Статус VIP</dt><dd className='col-sm-8'>{order.vipActive?<span className='badge bg-success-lt'>VIP Queue Pass активен</span>:order.vipStatus==='expired'||(order.vipExpiresAt&&Date.parse(order.vipExpiresAt)<=Date.now())?<span className='badge bg-secondary-lt'>Истёк</span>:order.vipStatus||'—'}</dd><dt className='col-sm-4'>Срок</dt><dd className='col-sm-8'>{order.vipPermanent?'Навсегда':date(order.vipExpiresAt)}{order.vipActive&&!order.vipPermanent&&<div className='small text-secondary'>Осталось: {remaining(order.vipRemainingMs??(order.vipExpiresAt?Date.parse(order.vipExpiresAt)-Date.now():null))}</div>}</dd><dt className='col-sm-4'>Entitlement</dt><dd className='col-sm-8'>{selected.order.entitlement?.status||'—'}</dd><dt className='col-sm-4'>Попытки</dt><dd className='col-sm-8'>{selected.order.entitlement?.deliveryAttempts??0}</dd><dt className='col-sm-4'>Ошибка</dt><dd className='col-sm-8 text-danger'>{selected.order.entitlement?.lastDeliveryError||'—'}</dd></dl></CardContent></Card></div>
          <div className='col-lg-5'><Card><CardHeader><CardTitle>Покупатель</CardTitle></CardHeader><CardContent><div className='d-flex align-items-center gap-3 mb-3'>{selected.order.customer.avatarUrl&&<img src={selected.order.customer.avatarUrl} alt='' className='avatar avatar-lg'/>}<div className='fw-semibold'>{selected.order.customer.displayName}</div></div><div className='font-monospace small mb-2'>{selected.order.customer.steamId64||'—'}</div><div className='d-flex flex-wrap gap-2'>{selected.order.customer.steamId64&&<Button size='sm' variant='outline' onClick={()=>void navigator.clipboard.writeText(selected.order.customer.steamId64!)}>Копировать SteamID</Button>}{selected.order.customer.profileUrl&&<a className='btn btn-sm btn-outline-secondary' href={selected.order.customer.profileUrl} target='_blank' rel='noreferrer'>Профиль Steam</a>}{selected.order.customer.adminUrl&&<a className='btn btn-sm btn-outline-secondary' href={selected.order.customer.adminUrl}>Карточка пользователя</a>}</div></CardContent></Card>
          <Card className='mt-3'><CardHeader><CardTitle>Технический журнал</CardTitle></CardHeader><CardContent>{selected.technicalLogs.length?selected.technicalLogs.map((log,index)=><div key={index} className='border-bottom py-2'><div className='d-flex justify-content-between small text-secondary'><span>{log.source} · {log.status}</span><span>{date(log.at)}</span></div><div className='small'>{log.message}</div></div>):<div className='text-secondary small'>Технических ошибок или логов пока нет.</div>}</CardContent></Card></div>
          <div className='col-12'><Card><CardHeader><CardTitle>Переписка по заказу</CardTitle><CardDescription>Публичные ответы попадут в историю заказа покупателя. Внутренние заметки доступны только персоналу.</CardDescription></CardHeader><CardContent><div className='d-flex flex-column gap-2 mb-3'>{selected.messages.map(message=><div key={message.id} className='border rounded p-3'><div className='d-flex justify-content-between small text-secondary'><span>{message.role==='customer'?'Обращение покупателя':message.type==='public'?'Ответ клиенту':'Внутренняя заметка'} · {message.role}</span><span>{date(message.createdAt)}</span></div><div className='mt-1'>{message.message}</div></div>)}{!selected.messages.length&&<div className='text-secondary small'>Сообщений пока нет.</div>}</div>
            {selected.permissions.canReply&&<form onSubmit={sendReply} className='d-flex flex-column gap-2'><select className='form-select' value={replyType} onChange={event=>setReplyType(event.target.value as 'public'|'internal')}><option value='public'>Публичный ответ клиенту</option><option value='internal'>Внутренняя заметка</option></select><Textarea rows={3} value={reply} onChange={event=>setReply(event.target.value)} placeholder='Введите ответ или заметку…' maxLength={2000}/><div><Button type='submit' disabled={busy||!reply.trim()}>Отправить</Button></div></form>}
          </CardContent></Card></div>
        </div></div>
        <div className='modal-footer d-flex justify-content-between'><Button variant='outline' onClick={()=>setSelected(null)}>Закрыть</Button>{selected.permissions.canManage&&<div className='d-flex flex-wrap gap-2'><select className='form-select w-auto' value={status} onChange={event=>setStatus(event.target.value)}><option value='pending'>Ожидает оплаты</option><option value='paid'>Оплачен</option><option value='cancelled'>Отменён</option><option value='expired'>Истёк</option><option value='refunded'>Возврат отмечен</option></select><Button variant='outline' disabled={busy||status===order.status} onClick={()=>void updateOrder({status},'Изменить статус заказа?')}>Сохранить статус</Button><Button variant='outline' disabled={busy||order.status!=='paid'} onClick={()=>void updateOrder({fulfillmentStatus:'issued_manual'},'Отметить заказ как выданный вручную?')}>Выдан вручную</Button><Button disabled={busy||order.status!=='paid'} onClick={()=>void updateOrder({retryDelivery:true},'Повторно поставить VIP-выдачу в очередь Carbon?')}>Повторить выдачу</Button></div>}</div>
      </div></div>
    </div>}
  </PageFrame>
}

type RustServerInfo = {
  online: boolean
  hostname: string
  fps: number | null
  players: number
  maxPlayers: number
  queued: number
  joining: number
  map: string
  worldSize: number | null
  worldSeed: number | null
  saveCreatedTime: string | number | null
  entityCount: number | null
}
type RustPlayer = {
  steamId64: string
  displayName: string
  ping: number | null
  connectedSeconds: number
  address?: string
}
type RustMonitor = {
  server: RustServerInfo
  players: RustPlayer[]
  capabilities: { canViewIp: boolean; canUseConsole: boolean; canModerate: boolean; canMuteTemporary: boolean }
  updatedAt: string
}
type RustAction = { player: RustPlayer; kind: 'kick' | 'ban' | 'mute' }

const rustDurations = [
  { value: 0, label: 'Навсегда' },
  { value: 3600, label: '1 час' },
  { value: 86400, label: '1 день' },
  { value: 604800, label: '7 дней' },
  { value: 2592000, label: '30 дней' },
]
const formatSession = (seconds: number) => {
  const total = Math.max(0, Math.floor(seconds || 0))
  return String(Math.floor(total / 3600)).padStart(2, '0') + ':' + String(Math.floor((total % 3600) / 60)).padStart(2, '0')
}
const formatWipeTime = (value: string | number | null) => {
  if (value == null || value === '') return '—'
  const numeric = typeof value === 'number' ? value : /^\d+(?:\\.\d+)?$/.test(value) ? Number(value) : NaN
  const parsed = Number.isFinite(numeric) ? new Date(numeric < 10_000_000_000 ? numeric * 1000 : numeric) : new Date(value)
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString('ru-RU')
}
const displayMetric = (value: number | null, suffix = '') => value == null ? '—' : value.toLocaleString('ru-RU') + suffix

export function ServerPage() {
  const [monitor, setMonitor] = useState<RustMonitor | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [revealedIps, setRevealedIps] = useState<Record<string, boolean>>({})
  const [action, setAction] = useState<RustAction | null>(null)
  const [reason, setReason] = useState('')
  const [durationSeconds, setDurationSeconds] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [quickForm, setQuickForm] = useState({ steamId64: '', nickname: '', reason: '', durationSeconds: 0 })
  const [quickBusy, setQuickBusy] = useState(false)
  const [consoleEvents, setConsoleEvents] = useState<{id:string;type:string;message:string;at:string}[]>([])
  const [consoleOutput, setConsoleOutput] = useState<{command:string;output:string;at:string}[]>([])
  const [consoleCommand, setConsoleCommand] = useState('')
  const [consoleBusy, setConsoleBusy] = useState(false)
  const consoleCursor = useRef(0)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setMonitor(await apiFetch<RustMonitor>('/cms/rust/monitor'))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось получить данные Rust-сервера')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const timer = window.setInterval(() => { void load() }, 8000)
    return () => window.clearInterval(timer)
  }, [load])

  const canUseConsole = monitor?.capabilities.canUseConsole === true
  const loadConsoleEvents = useCallback(async () => {
    const result = await apiFetch<{events:{id:string;type:string;message:string;at:string}[]}>('/cms/rust/console/events?after=' + consoleCursor.current)
    if (result.events?.length) {
      setConsoleEvents(current => [...current, ...result.events].slice(-100))
      consoleCursor.current = Math.max(consoleCursor.current, ...result.events.map(event => Date.parse(event.at) || 0))
    }
  }, [])
  useEffect(() => {
    if (!canUseConsole) return
    void loadConsoleEvents().catch(() => {})
    const timer = window.setInterval(() => { void loadConsoleEvents().catch(() => {}) }, 5000)
    return () => window.clearInterval(timer)
  }, [canUseConsole, loadConsoleEvents])

  const server = monitor?.server
  const canViewIp = monitor?.capabilities.canViewIp === true
  const canMuteTemporary = monitor?.capabilities.canMuteTemporary === true
  const filteredPlayers = (monitor?.players || []).filter(player => {
    const needle = search.trim().toLocaleLowerCase()
    return !needle || player.displayName.toLocaleLowerCase().includes(needle) || player.steamId64.includes(needle)
  })

  async function copyValue(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(label + ' скопирован')
    } catch {
      toast.error('Не удалось скопировать ' + label.toLocaleLowerCase())
    }
  }

  function openAction(player: RustPlayer, kind: RustAction['kind']) {
    setAction({ player, kind })
    setReason('')
    setDurationSeconds(0)
  }

  async function submitAction(event: FormEvent) {
    event.preventDefault()
    if (!action || reason.trim().length < 3) return
    setSubmitting(true)
    try {
      const suffix = action.kind === 'kick' ? 'kick' : action.kind === 'ban' ? 'ban' : 'mute'
      await apiFetch('/cms/rust/players/' + encodeURIComponent(action.player.steamId64) + '/' + suffix, {
        method: 'POST',
        body: action.kind === 'ban'
          ? { nickname: action.player.displayName, reason: reason.trim(), durationSeconds }
          : action.kind === 'mute'
            ? { nickname: action.player.displayName, reason: reason.trim(), durationSeconds }
            : { nickname: action.player.displayName, reason: reason.trim() },
      })
      toast.success(action.kind === 'kick' ? 'Игрок кикнут' : action.kind === 'ban' ? 'Игрок забанен' : 'Игрок заглушён')
      setAction(null)
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Не удалось выполнить команду RCON')
    } finally {
      setSubmitting(false)
    }
  }

  async function submitQuickBan(event: FormEvent) {
    event.preventDefault()
    const steamId64 = quickForm.steamId64.trim()
    if (!/^7656119\d{10}$/.test(steamId64) || quickForm.nickname.trim().length < 1 || quickForm.reason.trim().length < 3) {
      toast.error('Проверь SteamID64, ник и причину.')
      return
    }
    setQuickBusy(true)
    try {
      await apiFetch('/cms/rust/players/' + encodeURIComponent(steamId64) + '/ban', {
        method: 'POST',
        body: { nickname: quickForm.nickname.trim(), reason: quickForm.reason.trim(), durationSeconds: quickForm.durationSeconds },
      })
      toast.success('Игрок забанен')
      setQuickForm({ steamId64: '', nickname: '', reason: '', durationSeconds: 0 })
      await load()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Не удалось забанить игрока') }
    finally { setQuickBusy(false) }
  }

  async function submitQuickUnban() {
    const steamId64 = quickForm.steamId64.trim()
    if (!/^7656119\d{10}$/.test(steamId64)) { toast.error('Укажи корректный SteamID64.'); return }
    if (!window.confirm('Разбанить SteamID64 ' + steamId64 + '?')) return
    setQuickBusy(true)
    try {
      await apiFetch('/cms/rust/bans/' + encodeURIComponent(steamId64) + '/unban', {
        method: 'POST', body: { nickname: quickForm.nickname.trim() },
      })
      toast.success('Бан снят')
      await load()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Не удалось снять бан') }
    finally { setQuickBusy(false) }
  }

  async function sendConsoleCommand(event: FormEvent) {
    event.preventDefault()
    const command = consoleCommand.trim()
    if (!command) return
    setConsoleBusy(true)
    try {
      const result = await apiFetch<{output:string;executedAt:string}>('/cms/rust/console', { method: 'POST', body: { command } })
      setConsoleOutput(current => [...current, { command, output: result.output || '(пустой ответ)', at: result.executedAt }].slice(-50))
      setConsoleCommand('')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Команда RCON не выполнена') }
    finally { setConsoleBusy(false) }
  }

  async function unmute(player: RustPlayer) {
    if (!window.confirm('Снять мут с игрока ' + player.displayName + '?')) return
    setSubmitting(true)
    try {
      await apiFetch('/cms/rust/players/' + encodeURIComponent(player.steamId64) + '/unmute', { method: 'POST', body: { nickname: player.displayName } })
      toast.success('Мут снят')
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Не удалось снять мут')
    } finally {
      setSubmitting(false)
    }
  }

  const modalTitle = action?.kind === 'kick' ? 'Кик игрока' : action?.kind === 'ban' ? 'Бан игрока' : 'Мут игрока'

  return <PageFrame title='Мониторинг Rust' description='Состояние сервера и управление игроками через WebRCON.' refresh={() => void load()}>
    <ErrorText value={error}/>
    <div className='row row-cards'>
      <div className='col-12 col-sm-6 col-lg-3'>
        <Card className='h-100'>
          <CardHeader className='d-block'><CardTitle>Статус и FPS</CardTitle><CardDescription>Доступность игрового сервера</CardDescription></CardHeader>
          <CardContent>
            <div className='d-flex align-items-center gap-2 flex-wrap'>
              <span aria-hidden='true' className={'d-inline-block rounded-circle '+(server?.online ? 'bg-success' : 'bg-danger')} style={{ width: '.65rem', height: '.65rem' }}/>
              <span className='h2 mb-0 text-nowrap'>{server?.online ? 'В сети' : 'Офлайн'}</span>
            </div>
            <div className='text-secondary small mt-2'>FPS: <span className='fw-semibold text-body text-nowrap'>{displayMetric(server?.fps ?? null)}</span></div>
          </CardContent>
        </Card>
      </div>
      <div className='col-12 col-sm-6 col-lg-3'>
        <Card className='h-100'>
          <CardHeader className='d-block'><CardTitle>Онлайн</CardTitle><CardDescription>Игроки и очередь подключения</CardDescription></CardHeader>
          <CardContent>
            <div className='h2 mb-1 text-nowrap tabular-nums'>{server ? server.players + ' / ' + server.maxPlayers : '—'}</div>
            <div className='text-secondary small'>Очередь: {server?.queued ?? '—'} · Подключаются: {server?.joining ?? '—'}</div>
          </CardContent>
        </Card>
      </div>
      <div className='col-12 col-sm-6 col-lg-3'>
        <Card className='h-100'>
          <CardHeader className='d-block'><CardTitle>Карта и вайп</CardTitle><CardDescription>Параметры текущего мира</CardDescription></CardHeader>
          <CardContent>
            <div className='fw-semibold text-break'>{server?.map || '—'}</div>
            <div className='text-secondary small mt-1'>Размер: {server?.worldSize ?? '—'} · Сид: {server?.worldSeed ?? '—'}</div>
            <div className='text-secondary small mt-1'>Вайп: {formatWipeTime(server?.saveCreatedTime ?? null)}</div>
          </CardContent>
        </Card>
      </div>
      <div className='col-12 col-sm-6 col-lg-3'>
        <Card className='h-100'>
          <CardHeader className='d-block'><CardTitle>Нагрузка</CardTitle><CardDescription>Количество сущностей в мире</CardDescription></CardHeader>
          <CardContent>
            <div className='h2 mb-0 text-nowrap tabular-nums'>{displayMetric(server?.entityCount ?? null)}</div>
            <div className='text-secondary small mt-1'>Entities</div>
          </CardContent>
        </Card>
      </div>
    </div>

    <Card>
      <CardHeader className='d-flex flex-wrap align-items-center justify-content-between gap-2'>
        <div><CardTitle>Игроки онлайн</CardTitle><CardDescription>Список подключённых игроков, поиск и действия модерации.</CardDescription></div>
        <div className='d-flex flex-wrap align-items-center gap-2'>
          <Input aria-label='Поиск игроков' placeholder='Ник или SteamID64' value={search} onChange={event => setSearch(event.target.value)} className='w-auto'/>
          <Button variant='outline' onClick={() => void load()} disabled={loading}><RefreshCw size={16}/> Обновить</Button>
        </div>
      </CardHeader>
      <CardContent className='p-0'>
        <div className='table-responsive'>
          <table className='table table-vcenter card-table'>
            <thead><tr><th>Ник</th><th>SteamID64</th><th>Пинг</th><th>Время в сети</th><th>IP</th><th className='w-1'>Действия</th></tr></thead>
            <tbody>
              {filteredPlayers.map(player => <tr key={player.steamId64}>
                <td><div className='fw-semibold text-break'>{player.displayName}</div></td>
                <td>
                  <div className='d-flex flex-wrap align-items-center gap-1 small'>
                    <span className='font-monospace text-secondary'>{player.steamId64}</span>
                    <button type='button' className='btn btn-sm btn-ghost-secondary p-1' aria-label={'Копировать SteamID ' + player.steamId64} onClick={() => void copyValue(player.steamId64, 'SteamID')}><span aria-hidden='true'>⧉</span></button>
                    <a href={'https://steamcommunity.com/profiles/' + encodeURIComponent(player.steamId64)} target='_blank' rel='noreferrer' className='link-secondary'>Steam</a>
                  </div>
                </td>
                <td className='text-nowrap'>{player.ping == null ? '—' : player.ping + ' мс'}</td>
                <td className='text-nowrap'>{formatSession(player.connectedSeconds)}</td>
                <td>
                  {canViewIp && player.address
                    ? <div className='d-flex flex-wrap align-items-center gap-1'>
                        {revealedIps[player.steamId64] ? <span className='font-monospace text-nowrap'>{player.address}</span> : <span className='text-secondary small'>Скрыт</span>}
                        <Button size='sm' variant='outline' onClick={() => setRevealedIps(current => ({ ...current, [player.steamId64]: !current[player.steamId64] }))}>{revealedIps[player.steamId64] ? 'Скрыть' : 'Показать'}</Button>
                        {revealedIps[player.steamId64] && <Button size='sm' variant='outline' onClick={() => void copyValue(player.address!, 'IP')} aria-label={'Копировать IP ' + player.steamId64}>Копировать</Button>}
                      </div>
                    : <span className='text-secondary small'>{canViewIp ? '—' : 'Только администраторы'}</span>}
                </td>
                <td>
                  <div className='d-flex flex-wrap gap-1'>
                    <Button size='sm' variant='outline' disabled={submitting} onClick={() => openAction(player, 'kick')}>Кик</Button>
                    <Button size='sm' variant='outline' disabled={submitting} onClick={() => openAction(player, 'ban')}>Бан</Button>
                    <Button size='sm' variant='outline' disabled={submitting} onClick={() => openAction(player, 'mute')}>Мут</Button>
                    <Button size='sm' variant='outline' disabled={submitting} onClick={() => void unmute(player)}>Размут</Button>
                  </div>
                </td>
              </tr>)}
              {!filteredPlayers.length && <tr><td colSpan={6} className='py-5 text-center text-secondary'>{loading ? 'Загрузка списка игроков…' : search ? 'Игроки не найдены.' : 'Сейчас на сервере нет игроков.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </CardContent>
      <div className='card-footer text-secondary small d-flex flex-wrap justify-content-between gap-2'>
        <span>Игроков: {monitor?.players.length ?? 0}</span>
        <span>Обновлено: {monitor?.updatedAt ? new Date(monitor.updatedAt).toLocaleTimeString('ru-RU') : '—'} · Автообновление 8 сек.</span>
      </div>
    </Card>

    <Card>
      <CardHeader><CardTitle>Быстрый бан / разбан по SteamID64</CardTitle><CardDescription>Работает и для игроков, которых сейчас нет на сервере. Бан выполняется через WebRCON и сохраняется в журнале наказаний.</CardDescription></CardHeader>
      <CardContent>
        <form onSubmit={submitQuickBan} className='row g-3'>
          <div className='col-12 col-md-6'><label className='form-label' htmlFor='quick-steamid'>SteamID64</label><Input data-validation='steamId' id='quick-steamid' inputMode='numeric' maxLength={17} value={quickForm.steamId64} onChange={event=>setQuickForm(current=>({...current,steamId64:event.target.value.replace(/\D/g,'').slice(0,17)}))} placeholder='7656119…' required /></div>
          <div className='col-12 col-md-6'><label className='form-label' htmlFor='quick-nickname'>Ник</label><Input id='quick-nickname' maxLength={64} value={quickForm.nickname} onChange={event=>setQuickForm(current=>({...current,nickname:event.target.value}))} placeholder='Ник игрока' /></div>
          <div className='col-12 col-md-8'><label className='form-label' htmlFor='quick-reason'>Причина</label><Input id='quick-reason' maxLength={200} minLength={3} value={quickForm.reason} onChange={event=>setQuickForm(current=>({...current,reason:event.target.value}))} placeholder='Причина бана' required /></div>
          <div className='col-12 col-md-4'><label className='form-label' htmlFor='quick-duration'>Срок бана</label><select id='quick-duration' className='form-select' value={quickForm.durationSeconds} onChange={event=>setQuickForm(current=>({...current,durationSeconds:Number(event.target.value)}))}>{rustDurations.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></div>
          <div className='col-12 d-flex flex-wrap gap-2'><Button type='submit' variant='destructive' disabled={quickBusy}>{quickBusy?'Выполнение…':'Забанить'}</Button><Button type='button' variant='outline' disabled={quickBusy||!/^7656119\d{10}$/.test(quickForm.steamId64)} onClick={()=>void submitQuickUnban()}>Разбанить по SteamID64</Button></div>
        </form>
      </CardContent>
    </Card>

    <RustModerationPanel canMuteTemporary={canMuteTemporary} />

    {canUseConsole && <Card>
      <CardHeader><CardTitle>Live RCON-консоль</CardTitle><CardDescription>События, которые сервер передаёт через WebRCON, и выполнение команд от имени администратора.</CardDescription></CardHeader>
      <CardContent>
        <div className='rounded border bg-dark text-light p-3 mb-3' style={{minHeight:'150px',maxHeight:'280px',overflowY:'auto',fontFamily:'monospace',fontSize:'.82rem'}}>
          {consoleEvents.map(event=><div key={event.id} className='mb-1'><span className='text-secondary'>{new Date(event.at).toLocaleTimeString('ru-RU')} [{event.type}]</span> {event.message}</div>)}
          {consoleOutput.map((item,index)=><div key={'cmd-'+index} className='mb-2'><div className='text-info'>{'>'} {item.command}</div><div className='text-light' style={{whiteSpace:'pre-wrap'}}>{item.output}</div></div>)}
          {!consoleEvents.length&&!consoleOutput.length&&<div className='text-secondary'>Ожидание событий WebRCON…</div>}
        </div>
        <form onSubmit={sendConsoleCommand} className='d-flex flex-wrap gap-2'>
          <Input data-validation='rconCommand' aria-label='RCON-команда' value={consoleCommand} onChange={event=>setConsoleCommand(event.target.value)} placeholder='Введите RCON-команду…' className='flex-fill font-monospace' maxLength={500} required />
          <Button type='submit' disabled={consoleBusy||!consoleCommand.trim()}>{consoleBusy?'Отправка…':'Отправить'}</Button>
        </form>
      </CardContent>
    </Card>}

    {action && <div className='modal modal-blur show d-block' role='presentation' onMouseDown={event => { if (event.target === event.currentTarget && !submitting) setAction(null) }}>
      <div className='modal-dialog modal-dialog-centered' role='dialog' aria-modal='true' aria-labelledby='rust-action-title'>
        <form className='modal-content' onSubmit={submitAction}>
          <div className='modal-header'>
            <h3 id='rust-action-title' className='modal-title'>{modalTitle}</h3>
            <button type='button' className='btn-close' aria-label='Закрыть' disabled={submitting} onClick={() => setAction(null)}/>
          </div>
          <div className='modal-body'>
            <div className='mb-3'><div className='fw-semibold'>{action.player.displayName}</div><div className='text-secondary small font-monospace'>{action.player.steamId64}</div></div>
            <label className='form-label' htmlFor='rust-action-reason'>Причина</label>
            <Textarea id='rust-action-reason' value={reason} onChange={event => setReason(event.target.value)} required minLength={3} maxLength={200} rows={3} placeholder='Укажите причину…'/>
            {(action.kind === 'ban' || action.kind === 'mute') && <>
              <label className='form-label mt-3' htmlFor='rust-action-duration'>Срок</label>
              <select id='rust-action-duration' className='form-select' value={durationSeconds} onChange={event => setDurationSeconds(Number(event.target.value))}>
                {rustDurations.filter(item => action.kind === 'ban' || canMuteTemporary || item.value === 0).map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
              {action.kind === 'mute' && !canMuteTemporary && <div className='form-hint'>Для временного мута настрой шаблон RCON_MUTE_COMMAND_TEMPLATE с параметром {'{durationSeconds}'}.</div>}
            </>}
            <div className='alert alert-warning mt-3 mb-0'>Действие будет отправлено на игровой сервер через WebRCON и записано в журнал модерации.</div>
          </div>
          <div className='modal-footer'>
            <Button type='button' variant='outline' disabled={submitting} onClick={() => setAction(null)}>Отмена</Button>
            <Button type='submit' variant={action.kind === 'ban' ? 'destructive' : 'default'} disabled={submitting || reason.trim().length < 3}>{submitting ? 'Отправка…' : 'Подтвердить'}</Button>
          </div>
        </form>
      </div>
    </div>}
  </PageFrame>
}

type WipeRow={wipeId:string;kind:'global'|'map'|string;label:string;startedAt:string|null;isCurrent:boolean}
export function WipesPage() {
  const [rows,setRows]=useState<WipeRow[]>([])
  const [error,setError]=useState('')
  const [success,setSuccess]=useState('')
  const [canManage,setCanManage]=useState(false)
  const [busy,setBusy]=useState(false)
  const [form,setForm]=useState({label:'',kind:'map' as 'global'|'map'})
  const [editing,setEditing]=useState<WipeRow|null>(null)
  const [editForm,setEditForm]=useState({label:'',kind:'map' as 'global'|'map'})
  const load=useCallback(async()=>{setError('');try{setRows((await apiFetch<{wipes:WipeRow[]}>('/cms/wipes')).wipes);setCanManage(true)}catch(e){setCanManage(false);setRows([]);setError(e instanceof ApiError&&e.status===403?'Управление историей вайпов доступно только владельцу проекта.':e instanceof Error?e.message:'Не удалось загрузить историю вайпов')}},[])
  useEffect(()=>{void load()},[load])
  useAdminAutoRefresh(load)
  async function create(event:FormEvent){
    event.preventDefault();setBusy(true);setError('');setSuccess('')
    try{await apiFetch('/cms/wipes',{method:'POST',body:form});setForm({label:'',kind:'map'});setSuccess('Новый вайп создан и назначен текущим.');await load()}
    catch(e){setError(e instanceof Error?e.message:'Не удалось создать вайп')}finally{setBusy(false)}
  }
  function openEdit(row:WipeRow){setEditing(row);setEditForm({label:row.label,kind:row.kind==='global'?'global':'map'});setError('');setSuccess('')}
  async function saveEdit(event:FormEvent){
    event.preventDefault();if(!editing)return;setBusy(true);setError('');setSuccess('')
    try{await apiFetch('/cms/wipes/'+encodeURIComponent(editing.wipeId),{method:'PATCH',body:editForm});setEditing(null);setSuccess('Запись вайпа обновлена.');await load()}
    catch(e){setError(e instanceof Error?e.message:'Не удалось изменить вайп')}finally{setBusy(false)}
  }
  async function remove(row:WipeRow){
    if(row.isCurrent||!window.confirm('Удалить запись вайпа «'+row.label+'» и связанные записи статистики игроков?'))return
    setBusy(true);setError('');setSuccess('')
    try{await apiFetch('/cms/wipes/'+encodeURIComponent(row.wipeId),{method:'DELETE'});setSuccess('Запись вайпа и связанная статистика удалены.');await load()}
    catch(e){setError(e instanceof Error?e.message:'Не удалось удалить вайп')}finally{setBusy(false)}
  }
  return <PageFrame title='История вайпов' description='Управление периодами статистики Rust. Текущий вайп защищён от удаления.' refresh={()=>void load()}>
    <ErrorText value={error}/>
    {success&&<div role='status' className='alert alert-success'>{success}</div>}
    {canManage && <Card><CardHeader><CardTitle>Создать вайп</CardTitle><CardDescription>Новый период станет текущим; предыдущий останется в архиве.</CardDescription></CardHeader>
      <CardContent><form onSubmit={create} className='grid gap-3 sm:grid-cols-[1fr_220px_auto]'>
        <Input aria-label='Название вайпа' placeholder='Название вайпа' value={form.label} onChange={e=>setForm({...form,label:e.target.value})} required maxLength={120}/>
        <select aria-label='Тип вайпа' className='form-select' value={form.kind} onChange={e=>setForm({...form,kind:e.target.value as 'global'|'map'})}><option value='map'>Карта</option><option value='global'>Глобальный</option></select>
        <Button type='submit' disabled={busy||!form.label.trim()}><Plus/> Создать вайп</Button>
      </form></CardContent>
    </Card>}
    <Card><CardHeader><CardTitle>Записи вайпов</CardTitle><CardDescription>Удаление архивной записи также удаляет её подколлекцию статистики игроков. Текущий период нельзя удалить.</CardDescription></CardHeader>
      <CardContent><div className='overflow-x-auto'><Table><TableHeader><TableRow><TableHead>Название</TableHead><TableHead>Тип</TableHead><TableHead>Дата начала</TableHead><TableHead>ID</TableHead><TableHead>Состояние</TableHead>{canManage && <TableHead className='text-right'>Действия</TableHead>}</TableRow></TableHeader>
        <TableBody>{rows.map(row=><TableRow key={row.wipeId}><TableCell className='font-medium'>{row.label}</TableCell><TableCell><Badge variant={row.kind==='global'?'default':'secondary'}>{row.kind==='global'?'Глобальный':'Карта'}</Badge></TableCell><TableCell>{date(row.startedAt)}</TableCell><TableCell className='font-mono text-xs'>{row.wipeId}</TableCell><TableCell>{row.isCurrent?<Badge>Текущий</Badge>:<Badge variant='secondary'>Архив</Badge>}</TableCell>{canManage && <TableCell><div className='flex justify-end gap-1'><Button size='sm' variant='outline' disabled={busy} onClick={()=>openEdit(row)}>Изменить</Button><Button size='sm' variant='destructive' disabled={busy||row.isCurrent} onClick={()=>void remove(row)} aria-label={'Удалить вайп '+row.label}><Trash2/></Button></div></TableCell>}</TableRow>)}
        {!rows.length&&<TableRow><TableCell colSpan={6} className='py-8 text-center text-muted-foreground'>Записей вайпов пока нет.</TableCell></TableRow>}</TableBody></Table></div>
      </CardContent>
    </Card>
    {canManage&&editing&&<div className='modal modal-blur show d-block' role='presentation' onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)setEditing(null)}}>
      <div className='modal-dialog modal-dialog-centered' role='dialog' aria-modal='true' aria-labelledby='wipe-edit-title'>
        <form className='modal-content' onSubmit={saveEdit}>
          <div className='modal-header'><h3 id='wipe-edit-title' className='modal-title'>Изменить запись вайпа</h3><button type='button' className='btn-close' aria-label='Закрыть' disabled={busy} onClick={()=>setEditing(null)}/></div>
          <div className='modal-body grid gap-3'>
            <label className='form-label'>Название<Input value={editForm.label} onChange={e=>setEditForm({...editForm,label:e.target.value})} required maxLength={120}/></label>
            <label className='form-label'>Тип<select className='form-select' value={editForm.kind} onChange={e=>setEditForm({...editForm,kind:e.target.value as 'global'|'map'})}><option value='map'>Карта</option><option value='global'>Глобальный</option></select></label>
          </div>
          <div className='modal-footer'><Button type='button' variant='outline' disabled={busy} onClick={()=>setEditing(null)}>Отмена</Button><Button type='submit' disabled={busy||!editForm.label.trim()}>{busy?'Сохранение…':'Сохранить'}</Button></div>
        </form>
      </div>
    </div>}
  </PageFrame>
}

