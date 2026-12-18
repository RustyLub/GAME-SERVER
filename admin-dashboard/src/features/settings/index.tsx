import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { IconDownload, IconKey, IconPlus, IconRefresh, IconDeviceFloppy, IconTrash, IconUpload } from '@tabler/icons-react'
import { apiFetch } from '@/lib/api'
import { sanitizeInputValue } from '@/lib/input-validation'
import { useSite } from '@/context/site-provider'
import { useAdminAutoRefresh } from '@/hooks/use-admin-auto-refresh'

type Settings={seo:{title:string;description:string;keywords:string;ogTitle:string;ogDescription:string;ogImage:string;favicon:string};public:{logoUrl:string;contactEmail:string;discordUrl:string;telegramUrl:string;battleMetricsUrl:string;rustMapsUrl:string;serverName:string;serverAddress:string;serverHost:string;serverPort:number;serverMode:string;teamLimit:number;maxPlayers:number;region:string;map:string};maintenanceMode:boolean;maintenanceMessage:string;webhooks:{id:string;name:string;url:string;enabled:boolean}[];activityPoints:{enabled:boolean;baseRate:number;multiplier:1|1.5|2}}
type ApiKey={id:string;name:string;prefix:string;createdAt:string|null;revoked:boolean}
const empty:Settings={seo:{title:'',description:'',keywords:'',ogTitle:'',ogDescription:'',ogImage:'',favicon:''},public:{logoUrl:'/brand/rustylub-logo.jpeg',contactEmail:'rusty.lub-slq@inbox.ru',discordUrl:'https://discord.gg/rustylub',telegramUrl:'https://t.me/rustylub',battleMetricsUrl:'https://battlemetrics.ru/game/rust/server/54724752?from=widget',rustMapsUrl:'https://rustmaps.com/map/3750_1016260499',serverName:'Rusty.Lub EU Medium',serverAddress:'202.36.95.233:26536',serverHost:'202.36.95.233',serverPort:26536,serverMode:'Vanilla x1',teamLimit:12,maxPlayers:200,region:'Europe',map:'Procedural'},maintenanceMode:false,maintenanceMessage:'Сайт временно на техническом обслуживании.',webhooks:[],activityPoints:{enabled:true,baseRate:100,multiplier:1}}
const date=(v:string|null)=>v?new Date(v).toLocaleString('ru-RU'):'—'
export function SettingsPage(){
 const {activeSiteId}=useSite()
 const [settings,setSettings]=useState<Settings>(empty)
 const [keys,setKeys]=useState<ApiKey[]>([])
 const [keyName,setKeyName]=useState('')
 const [newToken,setNewToken]=useState('')
 const [hookName,setHookName]=useState('')
 const [hookUrl,setHookUrl]=useState('')
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const [restoreFile,setRestoreFile]=useState<File|null>(null)
 const savedSettings=useRef(JSON.stringify(empty))
 const load=useCallback(async()=>{setError('');try{const r=await apiFetch<{settings:Settings;apiKeys:ApiKey[]}>('/cms/settings');const next={...empty,...r.settings,seo:{...empty.seo,...r.settings.seo},public:{...empty.public,...r.settings.public}};savedSettings.current=JSON.stringify(next);setSettings(next);setKeys(r.apiKeys)}catch(e){setError(e instanceof Error?e.message:'Не удалось загрузить настройки')}},[activeSiteId])
 useEffect(()=>{void load()},[load])
 useAdminAutoRefresh(load,!busy&&!restoreFile&&JSON.stringify(settings)===savedSettings.current)
 async function save(){
  setBusy(true);setError('');setNotice('')
  try{const r=await apiFetch<{settings:Settings}>('/cms/settings',{method:'PATCH',body:settings});savedSettings.current=JSON.stringify(r.settings);setSettings(r.settings);setNotice('Настройки сохранены.')}
  catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить настройки')}finally{setBusy(false)}
 }
 async function createKey(){
  setBusy(true);setError('');setNewToken('')
  try{const r=await apiFetch<{id:string;token:string}>('/cms/settings/api-keys',{method:'POST',body:{name:keyName}});setNewToken(r.token);setKeyName('');await load();setNotice('API-ключ создан. Скопируйте токен — повторно он не отображается.')}
  catch(e){setError(e instanceof Error?e.message:'Не удалось создать ключ')}finally{setBusy(false)}
 }
 async function revokeKey(id:string){
  if(!window.confirm('Отозвать API-ключ?'))return
  setBusy(true);setError('')
  try{await apiFetch('/cms/settings/api-keys/'+encodeURIComponent(id),{method:'DELETE'});await load();setNotice('API-ключ отозван.')}
  catch(e){setError(e instanceof Error?e.message:'Не удалось отозвать ключ')}finally{setBusy(false)}
 }
 async function exportBackup(){
  setBusy(true);setError('')
  try{
   const r=await apiFetch<{backup:unknown}>('/cms/backup/export',{method:'POST',body:{}})
   const blob=new Blob([JSON.stringify(r.backup,null,2)],{type:'application/json'})
   const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='rustylub-cms-'+activeSiteId+'-'+new Date().toISOString().slice(0,10)+'.json';a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice('Резервная копия подготовлена.')
  }catch(e){setError(e instanceof Error?e.message:'Не удалось создать резервную копию')}finally{setBusy(false)}
 }
 async function restoreBackup(){
  if(!restoreFile||!window.confirm('Восстановить резервную копию? Текущие страницы и настройки выбранного сайта будут заменены.'))return
  setBusy(true);setError('')
  try{const backup=JSON.parse(await restoreFile.text());const r=await apiFetch<{restoredPages:number}>('/cms/backup/restore',{method:'POST',body:{backup}});setNotice('Восстановлено страниц: '+r.restoredPages);setRestoreFile(null);await load()}
  catch(e){setError(e instanceof Error?e.message:'Файл не удалось восстановить')}finally{setBusy(false)}
 }
 function addWebhook(){
  if(!hookName.trim()||!/^https:\/\//i.test(hookUrl))return
  setSettings(s=>({...s,webhooks:[...s.webhooks,{id:crypto.randomUUID(),name:hookName.trim(),url:hookUrl.trim(),enabled:true}]}));setHookName('');setHookUrl('');setNotice('Вебхук добавлен в черновик настроек. Нажмите «Сохранить вебхуки».')
 }
 async function copyApiKey(){
  try{await navigator.clipboard.writeText(newToken);setNotice('API-ключ скопирован.')}
  catch{setError('Не удалось скопировать API-ключ. Выделите токен и скопируйте вручную.')}
 }
 const updateSeo=(key:keyof Settings['seo'],value:string)=>setSettings(s=>({...s,seo:{...s.seo,[key]:key==='ogImage'||key==='favicon'?value:sanitizeInputValue(value)}}))
 return <div className="rl-settings-module">
  <div className="page-header mb-3"><div className="row align-items-center"><div className="col"><div className="page-pretitle">Система / {activeSiteId}</div><h2 className="page-title">Настройки сайта и SEO</h2><div className="text-secondary">Конфигурация, интеграции и резервные копии выбранного сайта.</div></div><div className="col-auto"><button className="btn btn-outline-secondary" onClick={()=>void load()} disabled={busy}><IconRefresh size={18}/> Обновить</button></div></div></div>
  {error&&<div className="alert alert-danger">{error}</div>}{notice&&<div className="alert alert-success">{notice}</div>}
  <div className="card mb-3"><div className="card-header"><h3 className="card-title">Поинты активности (Геймификация)</h3></div><div className="card-body"><label className="form-check form-switch mb-3"><input className="form-check-input" type="checkbox" checked={settings.activityPoints.enabled} onChange={e=>setSettings(s=>({...s,activityPoints:{...s.activityPoints,enabled:e.target.checked}}))}/> Начислять поинты за онлайн</label><div className="row g-3"><div className="col-md-6"><label className="form-label">Базовая ставка за час</label><input className="form-control" type="number" min="0" value={settings.activityPoints.baseRate} onChange={e=>setSettings(s=>({...s,activityPoints:{...s.activityPoints,baseRate:Number(e.target.value)||0}}))}/></div><div className="col-md-6"><label className="form-label">Множитель</label><select className="form-select" value={settings.activityPoints.multiplier} onChange={e=>setSettings(s=>({...s,activityPoints:{...s.activityPoints,multiplier:Number(e.target.value) as 1|1.5|2}}))}><option value="1">x1</option><option value="1.5">x1.5</option><option value="2">x2</option></select></div></div><p className="text-secondary small mt-3">Сброс не затрагивает общее игровое время.</p><button className="btn btn-outline-danger" disabled={busy} onClick={async()=>{if(!window.confirm('Обнулить поинты всех игроков? Общее игровое время сохранится.'))return;setBusy(true);try{const r=await apiFetch<{players:number}>('/cms/activity-points/season-reset',{method:'POST',body:{}});setNotice('Сезонный сброс выполнен. Игроков: '+r.players)}catch(e){setError(e instanceof Error?e.message:'Сброс не выполнен')}finally{setBusy(false)}}}>Сезонный сброс поинтов (Вайп рейтинга)</button></div><div className="card-footer text-end"><button className="btn btn-primary" onClick={()=>void save()} disabled={busy}><IconDeviceFloppy size={18}/> Сохранить настройки</button></div></div>
  <div className="row row-cards"><div className="col-12 col-xl-8">
   <div className="card mb-3"><div className="card-header"><h3 className="card-title">Публичная конфигурация Rusty.Lub</h3></div><div className="card-body"><div className="row g-3">
    {([["serverName","Название сервера"],["serverAddress","Адрес подключения"],["serverHost","IP / Host"],["serverMode","Режим"],["region","Регион"],["map","Карта"],["contactEmail","Контактная почта"],["discordUrl","Discord"],["telegramUrl","Telegram"],["battleMetricsUrl","BattleMetrics"],["rustMapsUrl","RustMaps"],["logoUrl","Логотип"]] as const).map(([key,label])=><div className="col-12 col-md-6" key={key}><label className="form-label">{label}</label><input className="form-control" value={settings.public[key]} onChange={e=>setSettings(s=>({...s,public:{...s.public,[key]:key.endsWith("Url")?sanitizeInputValue(e.target.value,"url"):sanitizeInputValue(e.target.value)}}))}/></div>)}
    {([["serverPort","Порт"],["teamLimit","Лимит команды"],["maxPlayers","Слоты"]] as const).map(([key,label])=><div className="col-12 col-md-4" key={key}><label className="form-label">{label}</label><input className="form-control" type="number" min="1" value={settings.public[key]} onChange={e=>setSettings(s=>({...s,public:{...s.public,[key]:Math.max(1,Number(e.target.value)||1)}}))}/></div>)}
   </div><div className="text-secondary small mt-3">Эти значения публикуются через /public/site-config и используются публичным сайтом после сохранения.</div></div><div className="card-footer text-end"><button className="btn btn-primary" onClick={()=>void save()} disabled={busy}><IconDeviceFloppy size={18}/> Сохранить публичные настройки</button></div></div>
   <div className="card mb-3"><div className="card-header"><h3 className="card-title">SEO и Open Graph</h3></div><div className="card-body"><div className="row g-3">
    {([['title','Title'],['description','Description'],['keywords','Keywords'],['ogTitle','OG Title'],['ogDescription','OG Description'],['ogImage','OG Image URL'],['favicon','Favicon URL']] as const).map(([key,label])=><div className="col-12"><label className="form-label">{label}</label><input className="form-control" value={settings.seo[key]} onChange={e=>updateSeo(key,e.target.value)}/></div>)}
   </div></div></div>
   <div className="card mb-3"><div className="card-header"><h3 className="card-title">Режим технических работ</h3><div className="card-actions"><span className={'badge '+(settings.maintenanceMode?'bg-warning-lt':'bg-success-lt')}>{settings.maintenanceMode?'Включён':'Выключен'}</span></div></div><div className="card-body"><label className="form-check form-switch mb-3"><input className="form-check-input" type="checkbox" checked={settings.maintenanceMode} onChange={e=>setSettings(s=>({...s,maintenanceMode:e.target.checked}))}/><span className="form-check-label">Включить maintenance mode</span></label><label className="form-label">Сообщение посетителям</label><textarea className="form-control" rows={3} value={settings.maintenanceMessage} onChange={e=>setSettings(s=>({...s,maintenanceMessage:sanitizeInputValue(e.target.value, 'multilineText')}))}/><div className="text-secondary small mt-2">Флаг и сообщение передаются публичному API. Публичный интерфейс применяет режим техработ при загрузке CMS-страниц.</div></div><div className="card-footer text-end"><button className="btn btn-primary" onClick={()=>void save()} disabled={busy}><IconDeviceFloppy size={18}/> Сохранить настройки</button></div></div>
   <div className="card mb-3"><div className="card-header"><h3 className="card-title">Вебхуки</h3></div><div className="card-body"><div className="row g-2 mb-3"><div className="col-md-4"><input className="form-control" placeholder="Название" value={hookName} onChange={e=>setHookName(sanitizeInputValue(e.target.value))}/></div><div className="col-md-6"><input className="form-control" placeholder="https://…" value={hookUrl} onChange={e=>setHookUrl(e.target.value)}/></div><div className="col-md-2 d-grid"><button type="button" className="btn btn-outline-primary" onClick={addWebhook} disabled={!hookName.trim()||!/^https:\/\//i.test(hookUrl)}><IconPlus size={17}/> Добавить</button></div></div><div className="list-group list-group-flush">{settings.webhooks.map(h=><div className="list-group-item px-0" key={h.id}><div className="d-flex align-items-center gap-2"><div className="flex-fill min-w-0"><div className="fw-semibold">{h.name}</div><div className="text-secondary small text-truncate">{h.url}</div></div><label className="form-check form-switch mb-0"><input className="form-check-input" type="checkbox" checked={h.enabled} onChange={e=>setSettings(s=>({...s,webhooks:s.webhooks.map(x=>x.id===h.id?{...x,enabled:e.target.checked}:x)}))}/></label><button className="btn btn-sm btn-outline-danger" onClick={()=>setSettings(s=>({...s,webhooks:s.webhooks.filter(x=>x.id!==h.id)}))}><IconTrash size={16}/></button></div></div>)}{!settings.webhooks.length&&<div className="text-secondary py-2">Вебхуки не настроены.</div>}</div></div><div className="card-footer text-end"><button className="btn btn-primary" onClick={()=>void save()} disabled={busy}><IconDeviceFloppy size={18}/> Сохранить вебхуки</button></div></div>
  </div><div className="col-12 col-xl-4">
   <div className="card mb-3"><div className="card-header"><h3 className="card-title"><IconKey size={18}/> API-ключи</h3></div><div className="card-body"><div className="input-group mb-3"><input className="form-control" placeholder="Название ключа" value={keyName} onChange={e=>setKeyName(sanitizeInputValue(e.target.value))}/><button className="btn btn-primary" onClick={()=>void createKey()} disabled={busy||!keyName.trim()}><IconPlus size={17}/></button></div>{newToken&&<div className="alert alert-warning"><strong>Скопируйте ключ сейчас.</strong><div className="font-monospace text-break mt-2">{newToken}</div><button type="button" className="btn btn-sm btn-outline-warning mt-2" onClick={()=>void copyApiKey()}>Скопировать токен</button><div className="small mt-1">Полный токен больше не будет показан.</div></div>}<div className="list-group list-group-flush">{keys.map(k=><div className="list-group-item px-0" key={k.id}><div className="d-flex justify-content-between align-items-center gap-2"><div><div className="fw-semibold">{k.name}</div><div className="font-monospace small text-secondary">{k.prefix}•••••• · {date(k.createdAt)}</div><span className={'badge mt-1 '+(k.revoked?'bg-secondary-lt':'bg-success-lt')}>{k.revoked?'Отозван':'Активен'}</span></div>{!k.revoked&&<button className="btn btn-sm btn-outline-danger" onClick={()=>void revokeKey(k.id)} disabled={busy}><IconTrash size={16}/></button>}</div></div>)}{!keys.length&&<div className="text-secondary">Ключей пока нет.</div>}</div><div className="text-secondary small mt-3">Полный токен показывается только при создании; в Firestore хранится SHA-256-хеш.</div></div></div>
   <div className="card"><div className="card-header"><h3 className="card-title">Резервное копирование</h3></div><div className="card-body"><p className="text-secondary small">JSON содержит страницы, секции и настройки выбранного сайта. API-ключи и секреты вебхуков не экспортируются.</p><button className="btn btn-outline-primary w-100 mb-3" onClick={()=>void exportBackup()} disabled={busy}><IconDownload size={18}/> Скачать JSON-бэкап</button><label className="form-label">Восстановить из JSON</label><input className="form-control mb-3" type="file" accept="application/json,.json" onChange={(e:ChangeEvent<HTMLInputElement>)=>setRestoreFile(e.target.files?.[0]||null)}/><button className="btn btn-danger w-100" onClick={()=>void restoreBackup()} disabled={busy||!restoreFile}><IconUpload size={18}/> Восстановить бэкап</button><div className="text-secondary small mt-2">Восстановление заменяет страницы и настройки текущего сайта. Операция доступна владельцу.</div></div></div>
  </div></div>
 </div>
}
