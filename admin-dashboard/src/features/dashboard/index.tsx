import { useCallback, useEffect, useState } from 'react'
import { IconRefresh, IconFileText, IconUsers, IconBan, IconActivity, IconHistory } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'
import { useSite } from '@/context/site-provider'

type Overview={siteId:string;counts:Record<string,number>;recentActivity:{id:string;at:string|null;action:string;target:string;role:string;actor:string;details:Record<string,unknown>}[];recentUsers:{uid:string;name:string|null;steamId64:string|null;at:string|null}[];recentOrders:{id:string;amount:number|null;status:string;at:string|null}[]}
const date=(v:string|null)=>v?new Date(v).toLocaleString('ru-RU'):'—'
const metrics=[['pages','Страницы',IconFileText],['drafts','Черновики',IconFileText],['activeUsers','Активные пользователи',IconUsers],['banned','Блокировки',IconBan],['events24h','События за 24 часа',IconActivity]] as const
export function Dashboard(){
 const {activeSiteId}=useSite()
 const [data,setData]=useState<Overview|null>(null)
 const [error,setError]=useState('')
 const [loading,setLoading]=useState(false)
 const load=useCallback(async()=>{setLoading(true);setError('');try{setData(await apiFetch<Overview>('/cms/overview'))}catch(e){setError(e instanceof Error?e.message:'Не удалось загрузить аналитику')}finally{setLoading(false)}},[activeSiteId])
 useEffect(()=>{void load()},[load])
 return <div className="rl-dashboard">
  <div className="page-header mb-3"><div className="row align-items-center"><div className="col"><div className="page-pretitle">Аналитика / {activeSiteId}</div><h2 className="page-title">Дашборд</h2><div className="text-secondary">Актуальные показатели выбранного сайта и общие данные аккаунтов.</div></div><div className="col-auto"><button className="btn btn-outline-secondary" onClick={()=>void load()} disabled={loading}><IconRefresh size={18}/> Обновить</button></div></div></div>
  {error&&<div className="alert alert-danger">{error}</div>}
  <div className="row row-cards mb-3">{metrics.map(([key,label,Icon])=><div className="col-12 col-sm-6 col-xl"><div className="card"><div className="card-body"><div className="d-flex align-items-center"><div className="subheader">{label}</div><div className="ms-auto text-secondary"><Icon size={20}/></div></div><div className="h1 mb-0 mt-2 tabular-nums">{data?.counts[key]?.toLocaleString('ru-RU')??'—'}</div></div></div></div>)}</div>
  <div className="row row-cards"><div className="col-12 col-xl-8"><div className="card"><div className="card-header"><h3 className="card-title">Последние действия</h3><div className="card-actions"><span className="badge bg-secondary-lt">{data?.recentActivity.length||0}</span></div></div><div className="table-responsive"><table className="table table-vcenter card-table"><thead><tr><th>Время</th><th>Действие</th><th>Объект</th><th>Роль</th></tr></thead><tbody>{data?.recentActivity.map(item=><tr key={item.id}><td className="text-secondary">{date(item.at)}</td><td><span className="badge bg-blue-lt">{item.action}</span></td><td className="text-truncate" style={{maxWidth:220}}>{item.target}</td><td>{item.role}</td></tr>)}{!data?.recentActivity.length&&<tr><td colSpan={4} className="text-center text-secondary py-4">Зафиксированных действий пока нет.</td></tr>}</tbody></table></div></div></div>
   <div className="col-12 col-xl-4"><div className="card mb-3"><div className="card-header"><h3 className="card-title">Страницы</h3></div><div className="card-body"><div className="d-flex justify-content-between mb-2"><span>Опубликовано</span><strong>{data?.counts.publishedPages??'—'}</strong></div><div className="progress progress-sm"><div className="progress-bar bg-success" style={{width:(data&&data.counts.pages?Math.round(data.counts.publishedPages/data.counts.pages*100):0)+'%'}}/></div><div className="d-flex justify-content-between mt-3"><span>Черновики</span><strong>{data?.counts.drafts??'—'}</strong></div></div></div>
    <div className="card"><div className="card-header"><h3 className="card-title">Сводка активности</h3></div><div className="card-body"><div className="d-flex justify-content-between"><span>Пользователи</span><strong>{data?.counts.users??'—'}</strong></div><div className="d-flex justify-content-between mt-2"><span>Заказы</span><strong>{data?.counts.orders??'—'}</strong></div><div className="d-flex justify-content-between mt-2"><span>Оплачено</span><strong>{data?.counts.paid??'—'}</strong></div><div className="d-flex justify-content-between mt-2"><span>Активные VIP</span><strong>{data?.counts.activeVip??'—'}</strong></div><div className="d-flex justify-content-between mt-2"><span>Вайпы в истории</span><strong>{data?.counts.wipes??'—'}</strong></div></div></div>
   </div></div>
 </div>
}
