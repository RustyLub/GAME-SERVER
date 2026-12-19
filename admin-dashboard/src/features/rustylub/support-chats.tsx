import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'
import { useLiveRefresh } from '@/lib/live-sync'

type ChatRow = { id:string; conversation_type:string; user_id:string; order_id:string|null; subject:string; status:string; last_message_at:string; customer?:{id:string;steam_id64:string;display_name:string}|null }
type ChatMessage = { id:string; sender_role:string; message:string; internal_only:boolean; created_at:string }
type ChatDetail = ChatRow & { messages:ChatMessage[]; order?:{id:string;status:string;product_type:string;amount:number;currency:string}|null }

const statusLabels: Record<string,string> = { open:'Открыт', in_review:'На рассмотрении', waiting_user:'Ожидает ответа', closed:'Закрыт' }
const roleLabels: Record<string,string> = { customer:'Пользователь', owner:'Владелец', admin:'Администратор' }

export function SupportChatsPage({ type, role = 'admin' }: { type:'order'|'user'; role?:'owner'|'admin'|'moderator' }) {
  const canManage = role === 'owner' || role === 'admin'
  const [rows,setRows] = useState<ChatRow[]>([])
  const [selected,setSelected] = useState<ChatDetail|null>(null)
  const [status,setStatus] = useState('all')
  const [message,setMessage] = useState('')
  const [internal,setInternal] = useState(false)
  const [loading,setLoading] = useState(false)
  const [opening,setOpening] = useState(false)
  const [creating,setCreating] = useState(false)
  const [replying,setReplying] = useState(false)
  const [changingStatus,setChangingStatus] = useState(false)
  const [newUserId,setNewUserId] = useState('')
  const [newSubject,setNewSubject] = useState('')
  const [newMessage,setNewMessage] = useState('')
  const listRequestRef = useRef(0)
  const openRequestRef = useRef(0)
  const selectedIdRef = useRef<string | null>(null)

  const loadList = useCallback(async () => {
    const requestId = ++listRequestRef.current
    setLoading(true)
    try {
      const result = await apiFetch<{conversations:ChatRow[]}>('/cms/support/chats?type='+type+'&status='+status)
      if (requestId === listRequestRef.current) setRows(result.conversations || [])
    } catch (error) {
      if (requestId === listRequestRef.current) toast.error(error instanceof Error ? error.message : 'Не удалось загрузить чаты')
    } finally {
      if (requestId === listRequestRef.current) setLoading(false)
    }
  },[type,status])

  const openChat = useCallback(async (id:string, quiet = false) => {
    const requestId = ++openRequestRef.current
    selectedIdRef.current = id
    if (!quiet) { setOpening(true); setSelected(null) }
    try {
      const result = await apiFetch<{conversation:ChatDetail}>('/cms/support/chats/'+encodeURIComponent(id))
      if (requestId === openRequestRef.current && selectedIdRef.current === id) setSelected(result.conversation)
    } catch (error) {
      if (requestId === openRequestRef.current && selectedIdRef.current === id) toast.error(error instanceof Error ? error.message : 'Не удалось открыть чат')
    } finally {
      if (!quiet && requestId === openRequestRef.current && selectedIdRef.current === id) setOpening(false)
    }
  },[])

  useEffect(() => { void loadList() },[loadList])
  useEffect(() => {
    const timer = window.setInterval(() => { void loadList(); if (selected) void openChat(selected.id,true) },5000)
    return () => window.clearInterval(timer)
  },[loadList,openChat,selected?.id])
  useLiveRefresh(['support','messages'],() => { void loadList(); if (selected) void openChat(selected.id,true) })

  async function sendReply(event:FormEvent) {
    event.preventDefault()
    if (!selected || !message.trim() || replying || selected.status === 'closed') return
    const chatId = selected.id
    setReplying(true)
    try {
      await apiFetch('/cms/support/chats/'+encodeURIComponent(chatId)+'/reply',{method:'POST',body:{message:message.trim(),internalOnly:internal}})
      if (selectedIdRef.current !== chatId) return
      setMessage('')
      await openChat(chatId,true)
      await loadList()
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось отправить сообщение') }
    finally { setReplying(false) }
  }

  async function changeStatus(next:string) {
    if (!selected || changingStatus) return
    const chatId = selected.id
    setChangingStatus(true)
    try {
      await apiFetch('/cms/support/chats/'+encodeURIComponent(chatId),{method:'PATCH',body:{status:next}})
      if (selectedIdRef.current !== chatId) return
      await openChat(chatId,true); await loadList()
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось изменить статус') }
    finally { setChangingStatus(false) }
  }

  async function createChat(event:FormEvent) {
    event.preventDefault()
    if (type !== 'user' || !newUserId.trim() || newSubject.trim().length<3 || !newMessage.trim()) return
    setCreating(true)
    try {
      const result=await apiFetch<{conversationId:string}>('/cms/support/chats',{method:'POST',body:{userId:newUserId.trim(),subject:newSubject.trim(),message:newMessage.trim()}})
      setNewUserId('');setNewSubject('');setNewMessage('')
      await loadList();await openChat(result.conversationId)
    } catch(error) { toast.error(error instanceof Error ? error.message : 'Не удалось создать обращение') }
    finally { setCreating(false) }
  }

  return <div className="rl-operations-module">
    <div className="page-header mb-3"><div className="page-pretitle">Поддержка</div><h2 className="page-title">{type==='order'?'Чаты заказов':'Чаты пользователей'}</h2><div className="text-secondary">Переписка с пользователями и управление обращениями.</div></div>
    {type==='user' && canManage && <form className="card mb-3" onSubmit={createChat}><div className="card-header"><h3 className="card-title">Создать обращение</h3></div><div className="card-body row g-2"><div className="col-md-4"><input className="form-control" value={newUserId} onChange={e=>setNewUserId(e.target.value)} placeholder="UUID пользователя из app_users" required /></div><div className="col-md-4"><input className="form-control" value={newSubject} onChange={e=>setNewSubject(e.target.value)} placeholder="Тема" minLength={3} required /></div><div className="col-md-12"><textarea className="form-control" value={newMessage} onChange={e=>setNewMessage(e.target.value)} placeholder="Первое сообщение пользователю" required /></div><div className="col-auto"><button className="btn btn-primary" disabled={creating}>Создать чат</button></div></div></form>}
    <div className="row g-3">
      <div className="col-xl-4"><div className="card"><div className="card-header d-flex justify-content-between"><h3 className="card-title">Обращения</h3><div className="d-flex gap-2"><select className="form-select form-select-sm" value={status} onChange={e=>setStatus(e.target.value)}><option value="all">Все статусы</option><option value="open">Открытые</option><option value="in_review">На рассмотрении</option><option value="waiting_user">Ожидают ответа</option><option value="closed">Закрытые</option></select><button className="btn btn-sm btn-outline-secondary" onClick={()=>void loadList()}>↻</button></div></div><div className="list-group list-group-flush">{loading&&!rows.length?<div className="p-3 text-secondary">Загрузка…</div>:rows.map(row=><button key={row.id} type="button" className={'list-group-item list-group-item-action text-start '+(selected?.id===row.id?'active':'')} onClick={()=>void openChat(row.id)}><div className="d-flex justify-content-between gap-2"><strong>{row.subject}</strong><small>{statusLabels[row.status]||row.status}</small></div><div className="small">{row.customer?.display_name||row.customer?.steam_id64||row.user_id}</div><div className="small text-secondary">{row.order_id?'Заказ '+row.order_id.slice(0,8):'Без заказа'} · {new Date(row.last_message_at).toLocaleString('ru-RU')}</div></button>)}{!rows.length&&!loading&&<div className="p-3 text-secondary">Обращений пока нет.</div>}</div></div></div>
      <div className="col-xl-8"><div className="card"><div className="card-header d-flex justify-content-between align-items-center"><div><h3 className="card-title">{selected?.subject||'Выберите обращение'}</h3>{selected&&<div className="text-secondary small">{selected.customer?.display_name||selected.customer?.steam_id64||selected.user_id}{selected.order?' · Заказ '+selected.order.id:''}</div>}</div>{selected&&canManage&&<select aria-label="Статус обращения" className="form-select form-select-sm" style={{width:190}} value={selected.status} disabled={changingStatus} onChange={e=>void changeStatus(e.target.value)}><option value="open">Открыт</option><option value="in_review">На рассмотрении</option><option value="waiting_user">Ожидает ответа</option><option value="closed">Закрыт</option></select>}</div>
        <div className="card-body" style={{minHeight:360,maxHeight:560,overflowY:'auto'}}>{selected?selected.messages.map(item=><div key={item.id} className="border rounded p-3 mb-2"><div className="d-flex justify-content-between small text-secondary"><strong>{roleLabels[item.sender_role]||item.sender_role}{item.internal_only?' · Внутренняя заметка':''}</strong><time>{new Date(item.created_at).toLocaleString('ru-RU')}</time></div><div style={{whiteSpace:'pre-wrap'}}>{item.message}</div></div>):<div className="text-secondary">{opening?'Загрузка переписки…':'Переписка появится здесь.'}</div>}</div>
        {selected&&canManage&&<form className="card-footer" onSubmit={sendReply}><textarea className="form-control mb-2" value={message} onChange={e=>setMessage(e.target.value)} rows={3} maxLength={2000} placeholder="Ответить пользователю…" required disabled={selected.status==='closed'||replying}/><label className="form-check mb-2"><input className="form-check-input" type="checkbox" checked={internal} disabled={replying} onChange={e=>setInternal(e.target.checked)}/><span className="form-check-label">Внутренняя заметка (не видна пользователю)</span></label><button className="btn btn-primary" disabled={!message.trim()||selected.status==='closed'||replying}>{replying?'Отправка…':'Отправить'}</button></form>}{selected&&!canManage&&<div className="card-footer text-secondary small">У вашей роли есть доступ только к просмотру переписки.</div>}
      </div></div>
    </div>
  </div>
}
