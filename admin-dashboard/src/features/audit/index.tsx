import { useCallback, useEffect, useState } from 'react'
import { IconRefresh, IconSearch } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'
import { sanitizeInputValue } from '@/lib/input-validation'
import { useSite } from '@/context/site-provider'
import { useAdminAutoRefresh } from '@/hooks/use-admin-auto-refresh'
type Entry={id:string;at:string|null;action:string;target:string;role:string;actor:string;siteId?:string;details:Record<string,unknown>}
const date=(v:string|null)=>v?new Date(v).toLocaleString('ru-RU'):'—'
const actionNames:Record<string,string>={vip_auto_expired:'Автоматическое снятие VIP по истечении срока'}
export function AuditPage(){
 const {activeSiteId}=useSite()
 const [rows,setRows]=useState<Entry[]>([])
 const [action,setAction]=useState('')
 const [actor,setActor]=useState('')
 const [from,setFrom]=useState('')
 const [to,setTo]=useState('')
 const [loading,setLoading]=useState(false)
 const [error,setError]=useState('')
 const [page,setPage]=useState(1)
 const pageSize=20
 const load=useCallback(async()=>{
  setLoading(true);setError('')
  try{
   const params=new URLSearchParams({siteId:activeSiteId})
   if(action)params.set('action',action)
   if(actor.trim())params.set('actor',actor.trim())
   const r=await apiFetch<{entries:Entry[]}>('/cms/audit?'+params)
   setRows(r.entries.filter(x=>(!from||new Date(x.at||0)>=new Date(from+'T00:00:00'))&&(!to||new Date(x.at||0)<=new Date(to+'T23:59:59'))))
   setPage(1)
  }catch(e){setError(e instanceof Error?e.message:'Не удалось загрузить журнал')}
  finally{setLoading(false)}
 },[activeSiteId,action,actor,from,to])
 useEffect(()=>{void load()},[load])
 useAdminAutoRefresh(load)
 const pageCount=Math.max(1,Math.ceil(rows.length/pageSize))
 const visibleRows=rows.slice((page-1)*pageSize,page*pageSize)
 return <div className="rl-audit-module">
  <div className="page-header mb-3"><div className="row align-items-center"><div className="col"><div className="page-pretitle">Система / {activeSiteId}</div><h2 className="page-title">Журнал аудита</h2><div className="text-secondary">Серверные записи административных действий.</div></div><div className="col-auto"><button className="btn btn-outline-secondary" onClick={()=>void load()} disabled={loading}><IconRefresh size={18}/> Обновить</button></div></div></div>
  {error&&<div className="alert alert-danger">{error}</div>}
  <div className="card mb-3"><div className="card-body"><form className="row g-2 align-items-end" onSubmit={e=>{e.preventDefault();void load()}}>
   <div className="col-12 col-md-3"><label className="form-label">Сайт</label><input className="form-control" value={activeSiteId} readOnly/></div>
   <div className="col-12 col-md-3"><label className="form-label">Действие</label><input className="form-control" value={action} onChange={e=>setAction(sanitizeInputValue(e.target.value))} placeholder="например, page_update"/></div>
   <div className="col-12 col-md-3"><label className="form-label">Администратор (UID)</label><input className="form-control" value={actor} onChange={e=>setActor(sanitizeInputValue(e.target.value))} placeholder="Steam UID"/></div>
   <div className="col-6 col-md-1"><label className="form-label">С</label><input className="form-control" type="date" value={from} onChange={e=>setFrom(e.target.value)}/></div>
   <div className="col-6 col-md-1"><label className="form-label">По</label><input className="form-control" type="date" value={to} onChange={e=>setTo(e.target.value)}/></div>
   <div className="col-12 col-md-1 d-grid"><button className="btn btn-primary"><IconSearch size={17}/></button></div>
  </form></div></div>
  <div className="card"><div className="card-header"><h3 className="card-title">События</h3><div className="card-actions"><span className="badge bg-secondary-lt">{rows.length}</span></div></div><div className="table-responsive"><table className="table table-vcenter card-table"><thead><tr><th>Дата</th><th>Сайт</th><th>Действие</th><th>Объект</th><th>Администратор</th><th>Роль</th><th>Детали</th></tr></thead><tbody>{visibleRows.map(row=><tr key={row.id}><td className="text-secondary">{date(row.at)}</td><td className="text-secondary small">{row.siteId||'—'}</td><td><span className="badge bg-blue-lt">{actionNames[row.action]||row.action}</span></td><td className="font-monospace small">{row.target}</td><td className="font-monospace small">{row.actor}</td><td>{row.role}</td><td className="small"><details><summary>Показать</summary><pre className="small text-wrap mt-2">{JSON.stringify(row.details,null,2)}</pre></details></td></tr>)}{!rows.length&&<tr><td colSpan={7} className="text-center text-secondary py-4">{loading?'Загрузка…':'События не найдены.'}</td></tr>}</tbody></table></div><div className="card-footer d-flex justify-content-between align-items-center"><span className="text-secondary small">Страница {page} из {pageCount} · показано {visibleRows.length} из {rows.length} записей (сервер возвращает максимум 200)</span><div className="btn-list"><button type="button" className="btn btn-sm btn-outline-secondary" disabled={loading||page<=1} onClick={()=>setPage(value=>Math.max(1,value-1))}>Назад</button><button type="button" className="btn btn-sm btn-outline-secondary" disabled={loading||page>=pageCount} onClick={()=>setPage(value=>Math.min(pageCount,value+1))}>Вперёд</button></div></div></div>
 </div>
}
