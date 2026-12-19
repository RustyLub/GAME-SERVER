import { useCallback, useEffect, useState } from 'react'
import { IconBan, IconEye, IconRefresh, IconSearch, IconShieldCheck, IconUserCheck } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'
import { sanitizeInputValue } from '@/lib/input-validation'
import { useSite } from '@/context/site-provider'
import { useAdminAutoRefresh } from '@/hooks/use-admin-auto-refresh'

type Role = 'owner' | 'admin' | 'moderator' | 'user'
type Player = { uid:string; steamId64:string; displayName:string|null; avatarUrl:string|null; profileUrl:string; role:Role; createdAt:string|null; lastIp:string|null; lastIpAt:string|null; banned:boolean; activityPoints:number; playtimeSeconds:number; unrewardedPlaytimeSec:number; ban:{reason:string;expiresAt:string|null;at:string|null}|null }
type Detail = { user:Player; ips:{ip:string;firstAt:string|null;lastAt:string|null;count:number}[]; orders:{id:string;amount:number;status:string;createdAt:string|null}[] }
const date=(value:string|null)=>value?new Date(value).toLocaleString('ru-RU'):'—'
const roles:Role[]=['owner','admin','moderator','user']
const roleName:Record<Role,string>={owner:'Владелец',admin:'Администратор',moderator:'Модератор',user:'Пользователь'}

export function Users() {
 const {activeSiteId}=useSite()
 const [rows,setRows]=useState<Player[]>([])
 const [detail,setDetail]=useState<Detail|null>(null)
 const [query,setQuery]=useState('')
 const [role,setRole]=useState('')
 const [status,setStatus]=useState('')
 const [me,setMe]=useState<{role:'owner'|'admin'|'moderator';steamId64:string}|null>(null)
 const [loading,setLoading]=useState(false)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [modal,setModal]=useState<'profile'|'role'|'ban'|''>('')
 const [nextRole,setNextRole]=useState<Role>('user')
 const [reason,setReason]=useState('')
 const [days,setDays]=useState('0')
 const [notice,setNotice]=useState('')

 const load=useCallback(async()=>{
  setLoading(true);setError('')
  try{
   const params=new URLSearchParams({limit:'100'})
   if(query.trim())params.set('q',query.trim())
   if(role)params.set('role',role)
   if(status)params.set('status',status)
   const [result,current]=await Promise.all([apiFetch<{users:Player[]}>('/cms/users?'+params),apiFetch<typeof me>('/cms/me')])
   setRows(result.users);setMe(current)
  }catch(e){setError(e instanceof Error?e.message:'Не удалось загрузить пользователей')}
  finally{setLoading(false)}
 },[activeSiteId,query,role,status])
 useEffect(()=>{void load()},[load])
 useAdminAutoRefresh(load, true, 30_000, ['users'])
 useEffect(()=>{
  const uid=modal==='profile'?detail?.user.uid:null
  if(!uid)return
  const timer=window.setInterval(()=>{void apiFetch<Detail>('/cms/users/'+encodeURIComponent(uid)).then(setDetail).catch(()=>{})},30000)
  return()=>window.clearInterval(timer)
 },[modal,detail?.user.uid])

 async function open(uid:string){
  setBusy(true);setError('');setNotice('')
  try{setDetail(await apiFetch<Detail>('/cms/users/'+encodeURIComponent(uid)));setModal('profile')}
  catch(e){setError(e instanceof Error?e.message:'Не удалось загрузить профиль')}
  finally{setBusy(false)}
 }
 async function changeRole(){
  if(!detail)return
  setBusy(true);setError('')
  try{
   await apiFetch('/cms/users/'+encodeURIComponent(detail.user.uid)+'/role',{method:'POST',body:{role:nextRole}})
   setNotice('Роль обновлена.');setModal('');await load()
  }catch(e){setError(e instanceof Error?e.message:'Не удалось изменить роль')}
  finally{setBusy(false)}
 }
 async function changeBan(unban=false){
  if(!detail)return
  setBusy(true);setError('')
  try{
   await apiFetch('/cms/users/'+encodeURIComponent(detail.user.uid)+'/'+(unban?'unban':'ban'),{method:'POST',body:unban?{}:{reason,days:Number(days)}})
   setNotice(unban?'Блокировка снята.':'Пользователь заблокирован.');setModal('');await load()
  }catch(e){setError(e instanceof Error?e.message:'Операция не выполнена')}
  finally{setBusy(false)}
 }
 const canEditRole=!!detail&&detail.user.role!=='owner'&&detail.user.steamId64!==me?.steamId64&&(me?.role==='owner'||(me?.role==='admin'&&detail.user.role!=='admin'))
 return <div className="rl-users-module">
  <div className="page-header mb-3"><div className="row align-items-center"><div className="col"><div className="page-pretitle">Управление / {activeSiteId}</div><h2 className="page-title">Пользователи и роли</h2><div className="text-secondary">Глобальные Steam-аккаунты и модерация. Ролевые действия проверяются сервером.</div></div><div className="col-auto"><button className="btn btn-outline-secondary" onClick={()=>void load()} disabled={loading}><IconRefresh size={18}/> Обновить</button></div></div></div>
  {error&&<div className="alert alert-danger">{error}</div>}{notice&&<div className="alert alert-success">{notice}</div>}
  <div className="card mb-3"><div className="card-body"><form className="row g-2 align-items-end" onSubmit={e=>{e.preventDefault();void load()}}>
   <div className="col-12 col-lg-6"><label className="form-label">Поиск по нику или SteamID64</label><div className="input-group"><span className="input-group-text"><IconSearch size={18}/></span><input className="form-control" value={query} onChange={e=>setQuery(sanitizeInputValue(e.target.value))} placeholder="Ник, SteamID64, Public ID"/></div></div>
   <div className="col-6 col-lg-2"><label className="form-label">Роль</label><select className="form-select" value={role} onChange={e=>setRole(e.target.value)}><option value="">Все роли</option>{roles.map(r=><option key={r} value={r}>{roleName[r]}</option>)}</select></div>
   <div className="col-6 col-lg-2"><label className="form-label">Статус</label><select className="form-select" value={status} onChange={e=>setStatus(e.target.value)}><option value="">Все</option><option value="active">Активные</option><option value="banned">Заблокированные</option></select></div>
   <div className="col-12 col-lg-2 d-grid gap-2"><button className="btn btn-primary" type="submit" disabled={loading}><IconSearch size={18}/> Найти</button><button className="btn btn-outline-secondary" type="button" disabled={loading||(!query&&!role&&!status)} onClick={()=>{setQuery("");setRole("");setStatus("");}}>Сбросить фильтры</button></div>
  </form></div></div>
  <div className="card"><div className="card-header"><h3 className="card-title">Аккаунты</h3><div className="card-actions"><span className="badge bg-secondary-lt">{rows.length} найдено</span></div></div>
   <div className="table-responsive"><table className="table table-vcenter card-table"><thead><tr><th>Игрок</th><th>SteamID64</th><th>Роль</th><th>Статус</th><th>Регистрация</th><th>Последняя активность</th><th/></tr></thead><tbody>
    {rows.map(p=><tr key={p.uid}><td><div className="d-flex align-items-center gap-2">{p.avatarUrl?<span className="avatar" style={{backgroundImage:'url('+p.avatarUrl+')'}}/>:<span className="avatar">RL</span>}<div><div className="fw-semibold">{p.displayName||'Без имени'}</div><a className="text-secondary small" href={p.profileUrl} target="_blank" rel="noreferrer">Профиль Steam</a></div></div></td><td className="text-secondary font-monospace">{p.steamId64}</td><td><span className={'badge '+(p.role==='owner'?'bg-purple-lt':p.role==='admin'?'bg-blue-lt':p.role==='moderator'?'bg-azure-lt':'bg-secondary-lt')}>{roleName[p.role]}</span></td><td>{p.banned?<span className="badge bg-danger-lt">Заблокирован</span>:<span className="badge bg-success-lt">Активен</span>}</td><td>{date(p.createdAt)}</td><td>{date(p.lastIpAt)}</td><td className="text-end"><button className="btn btn-sm btn-outline-primary" onClick={()=>void open(p.uid)} disabled={busy}><IconEye size={16}/> Профиль</button></td></tr>)}
    {!rows.length&&<tr><td colSpan={7} className="text-center text-secondary py-4">{loading?'Загрузка…':'Пользователи не найдены.'}</td></tr>}
   </tbody></table></div>
  </div>
  {modal&&<div className="modal modal-blur fade show d-block" role="dialog" aria-modal="true" onMouseDown={e=>{if(e.target===e.currentTarget)setModal('')}}><div className="modal-dialog modal-dialog-centered modal-lg"><div className="modal-content">
   <div className="modal-header"><h5 className="modal-title">{modal==='profile'?'Профиль пользователя':modal==='role'?'Изменение роли':'Блокировка пользователя'}</h5><button className="btn-close" onClick={()=>setModal('')} aria-label="Закрыть"/></div>
   <div className="modal-body">
    {detail&&<><div className="d-flex align-items-center gap-3 mb-3">{detail.user.avatarUrl?<span className="avatar avatar-xl" style={{backgroundImage:'url('+detail.user.avatarUrl+')'}}/>:<span className="avatar avatar-xl">RL</span>}<div><h3 className="mb-1">{detail.user.displayName||'Без имени'}</h3><div className="text-secondary font-monospace">{detail.user.steamId64}</div><div className="text-secondary small">Последний IP: {detail.user.lastIp||"—"} · Активность: {date(detail.user.lastIpAt)}</div><div className="mt-1"><span className="badge bg-secondary-lt">{roleName[detail.user.role]}</span> {detail.user.banned&&<span className="badge bg-danger-lt">Бан</span>}</div></div></div>
    {modal==='profile'&&<><div className="row g-3 mb-3"><div className="col-sm-6"><div className="text-secondary small">Дата регистрации</div><strong>{date(detail.user.createdAt)}</strong></div><div className="col-sm-6"><div className="text-secondary small">Последний IP</div><strong>{detail.user.lastIp||'—'}</strong></div></div>{detail.user.ban&&<div className="alert alert-danger">Причина: {detail.user.ban.reason}<div className="small">Дата: {date(detail.user.ban.at)} · До: {date(detail.user.ban.expiresAt)}</div></div>}<div className="card card-sm mb-3"><div className="card-body"><div className="row"><div className="col"><div className="text-secondary small">Поинты активности</div><div className="h2">{detail.user.activityPoints??0}</div></div><div className="col"><div className="text-secondary small">Общее игровое время</div><div className="h2">{Math.floor((detail.user.playtimeSeconds||0)/3600)} ч.</div></div></div>{(me?.role==='owner'||me?.role==='admin')&&<div className="border-top pt-3"><div className="fw-semibold mb-2">Ручная корректировка поинтов</div><div className="row g-2"><div className="col-sm-3"><input id="rl-points-amount" className="form-control" type="number" defaultValue="100"/></div><div className="col-sm-6"><input id="rl-points-reason" className="form-control" placeholder="Причина" onChange={e=>{e.currentTarget.value=sanitizeInputValue(e.currentTarget.value)}}/></div><div className="col-sm-3 d-grid"><button className="btn btn-outline-primary" disabled={busy} onClick={async()=>{const amount=Number((document.getElementById('rl-points-amount') as HTMLInputElement).value),reason=(document.getElementById('rl-points-reason') as HTMLInputElement).value;setBusy(true);try{const r=await apiFetch<{activityPoints:number}>('/cms/users/'+encodeURIComponent(detail.user.uid)+'/activity-points',{method:'POST',body:{amount,reason}});setDetail(d=>d?({...d,user:{...d.user,activityPoints:r.activityPoints}}):d);setNotice('Баланс обновлён.')}catch(e){setError(e instanceof Error?e.message:'Ошибка корректировки')}finally{setBusy(false)}}}>Применить</button></div></div></div>}</div></div><h4>История IP</h4><div className="table-responsive mb-3"><table className="table table-sm"><thead><tr><th>IP</th><th>Первый вход</th><th>Последний вход</th><th>Событий</th></tr></thead><tbody>{detail.ips.map((ip,i)=><tr key={i}><td>{ip.ip}</td><td>{date(ip.firstAt)}</td><td>{date(ip.lastAt)}</td><td>{ip.count}</td></tr>)}{!detail.ips.length&&<tr><td colSpan={4}>Нет истории</td></tr>}</tbody></table></div><h4>Последние заказы</h4><div className="table-responsive"><table className="table table-sm"><thead><tr><th>Заказ</th><th>Сумма</th><th>Статус</th><th>Дата</th></tr></thead><tbody>{detail.orders.map(o=><tr key={o.id}><td>{o.id.slice(0,12)}</td><td>{o.amount??'—'}</td><td>{o.status}</td><td>{date(o.createdAt)}</td></tr>)}{!detail.orders.length&&<tr><td colSpan={4}>Нет заказов</td></tr>}</tbody></table></div></>}
    {modal==='role'&&<><label className="form-label">Новая роль</label><select className="form-select" value={nextRole} onChange={e=>setNextRole(e.target.value as Role)}>{(me?.role==='owner'?['admin','moderator','user']:['moderator','user']).map(r=><option key={r} value={r}>{roleName[r as Role]}</option>)}</select><p className="text-secondary small mt-2">Нельзя изменить собственную роль или снять права с владельца.</p></>}
    {modal==='ban'&&<><label className="form-label">Причина блокировки</label><textarea className="form-control mb-3" rows={3} value={reason} onChange={e=>setReason(sanitizeInputValue(e.target.value, 'multilineText'))}/><label className="form-label">Срок (дней, 0 — бессрочно)</label><input className="form-control" type="number" min="0" max="3650" value={days} onChange={e=>setDays(e.target.value)}/></>}
    </>}
   </div>
   <div className="modal-footer">{modal==='profile'&&detail&&<><button className="btn btn-outline-secondary me-auto" onClick={()=>{setNextRole(detail.user.role);setModal('role')}} disabled={!canEditRole}><IconShieldCheck size={17}/> Роль</button>{detail.user.banned?<button className="btn btn-success" onClick={()=>void changeBan(true)} disabled={busy||(me?.role==='moderator'&&detail.user.role!=='user')}><IconUserCheck size={17}/> Разблокировать</button>:<button className="btn btn-outline-danger" onClick={()=>{setReason('');setDays('0');setModal('ban')}} disabled={detail.user.role==='owner'||(detail.user.role==='admin'&&me?.role!=='owner')||(me?.role==='moderator'&&detail.user.role!=='user')}><IconBan size={17}/> Заблокировать</button>}</>}
    {modal==='role'&&<><button className="btn btn-outline-secondary" onClick={()=>setModal('profile')}>Назад</button><button className="btn btn-primary" onClick={()=>void changeRole()} disabled={busy}>Сохранить роль</button></>}
    {modal==='ban'&&<><button className="btn btn-outline-secondary" onClick={()=>setModal('profile')}>Отмена</button><button className="btn btn-danger" onClick={()=>void changeBan()} disabled={busy||reason.trim().length<3}>Подтвердить блокировку</button></>}
   </div>
  </div></div></div>}
 </div>
}
