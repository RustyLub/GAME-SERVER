import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError, authedFetch } from "../lib/api";

type SupportStatus = "open" | "in_review" | "waiting_user" | "closed";
type SupportConversation = {
  id: string;
  conversation_type: "user" | "order";
  user_id: string;
  subject: string;
  status: SupportStatus;
  created_at: string;
  last_message_at: string;
  customer: { id: string; steam_id64: string; display_name: string | null } | null;
};
type SupportMessage = {
  id: string;
  sender_user_id: string | null;
  sender_role: "customer" | "owner" | "admin";
  message: string;
  internal_only: boolean;
  created_at: string;
};
type SupportDetail = SupportConversation & {
  messages: SupportMessage[];
  order: { id: string; status: string; product_type: string } | null;
};
type Props = { role: "owner" | "admin" | "moderator" };

const statusLabels: Record<SupportStatus, string> = {
  open: "Новое",
  in_review: "В работе",
  waiting_user: "Ожидает пользователя",
  closed: "Закрыто",
};
const formatTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("ru-RU", {
    day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit",
  });
};
const errorText = (cause: unknown) => cause instanceof ApiError
  ? cause.message === "unauthorized" ? "Сессия истекла. Войдите через Steam заново."
    : cause.message === "forbidden" ? "У вашей роли нет доступа к этому действию."
      : "Не удалось выполнить запрос (" + cause.message + ")."
  : "Нет связи с сервером. Повторите попытку.";

export default function AdminSupportChats({ role }: Props) {
  const [conversations, setConversations] = useState<SupportConversation[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<SupportDetail | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | SupportStatus>("all");
  const [draft, setDraft] = useState("");
  const [internalOnly, setInternalOnly] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const canManage = role !== "moderator";

  const loadList = useCallback(async () => {
    try {
      const data = await authedFetch<{ conversations: SupportConversation[] }>(
        "/cms/support/chats?type=user&status=" + statusFilter
      );
      setConversations(Array.isArray(data.conversations) ? data.conversations : []);
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoadingList(false);
    }
  }, [statusFilter]);

  const loadDetail = useCallback(async (id: string, quiet = false) => {
    if (!id) return;
    if (!quiet) setLoadingDetail(true);
    try {
      const data = await authedFetch<{ conversation: SupportDetail }>(
        "/cms/support/chats/" + encodeURIComponent(id)
      );
      setDetail(data.conversation);
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      if (!quiet) setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
    const timer = window.setInterval(() => { void loadList(); }, 12000);
    return () => window.clearInterval(timer);
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) { setDetail(null); return; }
    void loadDetail(selectedId);
    const timer = window.setInterval(() => { void loadDetail(selectedId, true); }, 6000);
    return () => window.clearInterval(timer);
  }, [selectedId, loadDetail]);

  async function sendReply(event: FormEvent) {
    event.preventDefault();
    const message = draft.trim();
    if (!selectedId || !message || sending || !canManage) return;
    setSending(true);
    setError("");
    setNotice("");
    try {
      await authedFetch("/cms/support/chats/" + encodeURIComponent(selectedId) + "/reply", {
        method: "POST",
        body: { message, internalOnly },
      });
      setDraft("");
      setNotice(internalOnly ? "Внутренняя заметка сохранена." : "Ответ отправлен пользователю.");
      await Promise.all([loadDetail(selectedId, true), loadList()]);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSending(false);
    }
  }

  async function changeStatus(status: SupportStatus) {
    if (!selectedId || !canManage) return;
    setError("");
    setNotice("");
    try {
      await authedFetch("/cms/support/chats/" + encodeURIComponent(selectedId), {
        method: "PATCH",
        body: { status },
      });
      setNotice("Статус обращения обновлён.");
      await Promise.all([loadDetail(selectedId, true), loadList()]);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  const openCount = conversations.filter((item) => item.status === "open").length;

  return <section className="admin-support">
    <div className="admin-support-heading">
      <div>
        <h3>Чаты пользователей</h3>
        <p className="admin-note">Общие обращения с сайта. Чаты заказов остаются в карточках соответствующих заказов.</p>
      </div>
      <div className="admin-support-tools">
        <label>Статус
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as "all" | SupportStatus)}>
            <option value="all">Все обращения</option>
            <option value="open">Новые</option>
            <option value="in_review">В работе</option>
            <option value="waiting_user">Ожидают пользователя</option>
            <option value="closed">Закрытые</option>
          </select>
        </label>
        <button className="btn btn-ghost" type="button" onClick={() => { void loadList(); if (selectedId) void loadDetail(selectedId); }}>Обновить</button>
      </div>
    </div>
    <div className="admin-support-summary">В списке: {conversations.length} · Новых: {openCount}</div>
    <Notice error={error} ok={notice} />
    <div className="admin-support-layout">
      <aside className="admin-support-list" aria-label="Список обращений">
        {loadingList && !conversations.length && <p className="admin-note">Загружаем обращения…</p>}
        {!loadingList && !conversations.length && <p className="admin-note">Обращений с таким статусом пока нет.</p>}
        {conversations.map((item) => <button
          key={item.id}
          type="button"
          className={"admin-support-item" + (selectedId === item.id ? " is-active" : "")}
          onClick={() => { setSelectedId(item.id); setNotice(""); }}
        >
          <span className="admin-support-item-top">
            <strong>{item.customer?.display_name || item.customer?.steam_id64 || "Пользователь"}</strong>
            <time>{formatTime(item.last_message_at)}</time>
          </span>
          <span className="admin-support-item-subject">{item.subject}</span>
          <span className="admin-support-item-bottom">
            <span>{item.customer?.steam_id64 || "Steam ID недоступен"}</span>
            <span className={"admin-pill" + (item.status === "open" ? " is-bad" : "")}>{statusLabels[item.status] || item.status}</span>
          </span>
        </button>)}
      </aside>
      <section className="admin-support-thread" aria-label="Переписка">
        {!selectedId && <p className="admin-note">Выберите обращение, чтобы открыть переписку.</p>}
        {selectedId && loadingDetail && !detail && <p className="admin-note">Загружаем переписку…</p>}
        {detail && detail.id === selectedId && <>
          <header className="admin-support-thread-head">
            <div>
              <h4>{detail.subject}</h4>
              <p>{detail.customer?.display_name || "Пользователь"} · <code>{detail.customer?.steam_id64 || "—"}</code></p>
              <p>Создано: {formatTime(detail.created_at)} · Последнее сообщение: {formatTime(detail.last_message_at)}</p>
            </div>
            <span className="admin-pill">{statusLabels[detail.status] || detail.status}</span>
          </header>
          {canManage && <div className="admin-support-status-actions">
            {(["open", "in_review", "waiting_user", "closed"] as SupportStatus[]).map((status) =>
              <button key={status} className="btn btn-ghost" type="button" disabled={detail.status === status} onClick={() => void changeStatus(status)}>{statusLabels[status]}</button>
            )}
          </div>}
          <div className="admin-support-messages">
            {detail.messages.map((item) => <article key={item.id} className={"admin-support-message " + (item.sender_role === "customer" ? "is-customer" : item.internal_only ? "is-internal" : "is-staff")}>
              <div className="admin-support-message-meta">
                <strong>{item.internal_only ? "Внутренняя заметка" : item.sender_role === "customer" ? (detail.customer?.display_name || "Пользователь") : item.sender_role === "owner" ? "Владелец" : "Администратор"}</strong>
                <time>{formatTime(item.created_at)}</time>
              </div>
              <p>{item.message}</p>
            </article>)}
            {!detail.messages.length && <p className="admin-note">Сообщений пока нет.</p>}
          </div>
          {canManage
            ? <form className="admin-support-compose" onSubmit={sendReply}>
                <label className="admin-check"><input type="checkbox" checked={internalOnly} onChange={(event) => setInternalOnly(event.target.checked)} /> Внутренняя заметка (не видна пользователю)</label>
                <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={2000} placeholder={internalOnly ? "Заметка для администрации…" : "Ответ пользователю…"} />
                <button className="btn btn-red" type="submit" disabled={!draft.trim() || sending}>{sending ? "Отправляем…" : internalOnly ? "Сохранить заметку" : "Отправить ответ"}</button>
              </form>
            : <p className="admin-note">У вашей роли есть доступ только к просмотру переписки.</p>}
        </>}
      </section>
    </div>
  </section>;
}

function Notice({ error, ok }: { error: string; ok: string }) {
  return <>{error && <p className="admin-note admin-error" role="alert">{error}</p>}{ok && <p className="admin-note admin-ok" role="status">{ok}</p>}</>;
}
