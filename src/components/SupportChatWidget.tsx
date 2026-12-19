import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { auth, onAuthStateChanged, type User } from "../lib/auth";

type Conversation = {
  id: string;
  subject: string;
  status: "open" | "in_review" | "waiting_user" | "closed" | string;
  last_message_at: string;
};
type ChatMessage = {
  id: string;
  sender_role: "customer" | "owner" | "admin" | string;
  message: string;
  created_at: string;
};

const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");

function getMessageDateKey(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  return [date.getFullYear(), date.getMonth(), date.getDate()].join("-");
}

function getMessageDateLabel(value: string, language: "ru" | "en") {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const messageDay = new Date(date);
  messageDay.setHours(0, 0, 0, 0);
  const dayOffset = Math.round((today.getTime() - messageDay.getTime()) / 86400000);
  if (dayOffset === 0) return language === "en" ? "Today" : "Сегодня";
  if (dayOffset === 1) return language === "en" ? "Yesterday" : "Вчера";
  return date.toLocaleDateString(language === "en" ? "en-GB" : "ru-RU", {
    day: "numeric", month: "long", year: "numeric",
  });
}

export function SupportChatWidget({ language = "ru" }: { language?: "ru" | "en" }) {
  const [user, setUser] = useState<User | null>(null);
  const [opened, setOpened] = useState(false);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [loadedUserId, setLoadedUserId] = useState<string | null>(null);
  const userIdRef = useRef<string | null>(null);
  const loadSequenceRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const isEnglish = language === "en";
  const t = useCallback((ru: string, en: string) => isEnglish ? en : ru, [isEnglish]);

  useEffect(() => onAuthStateChanged(auth, nextUser => {
    userIdRef.current = nextUser?.uid ?? null;
    loadSequenceRef.current += 1;
    setUser(nextUser);
    setConversation(null);
    setMessages([]);
    setDraft("");
    setError("");
    setLoadedUserId(null);
    setLoading(false);
    setSending(false);
  }), []);

  const request = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    if (!user) throw new Error("unauthorized");
    const token = await user.getIdToken();
    const response = await fetch(apiBase + path, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        Authorization: "Bearer " + token,
        ...init.headers,
      },
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) throw new Error(t("Сессия истекла. Войди через Steam ещё раз.", "Your session expired. Sign in with Steam again."));
      if (response.status === 409) throw new Error(t("Это обращение закрыто. Создай новое, если нужна помощь.", "This conversation is closed. Start a new one if you need help."));
      throw new Error(payload.error === "support_chats_unavailable"
        ? t("Чат временно недоступен. Попробуй позже.", "Chat is temporarily unavailable. Please try again later.")
        : t("Не удалось выполнить запрос. Попробуй ещё раз.", "The request failed. Please try again."));
    }
    return payload as T;
  }, [user, t]);

  const loadChat = useCallback(async () => {
    if (!user || userIdRef.current !== user.uid) return;
    const sequence = ++loadSequenceRef.current;
    const isCurrent = () => sequence === loadSequenceRef.current && userIdRef.current === user.uid;
    try {
      const list = await request<{ conversations: Conversation[] }>("/me/support/chats?type=user");
      if (!isCurrent()) return;
      const latest = list.conversations?.[0] || null;
      if (!latest) {
        setConversation(null);
        setMessages([]);
        setError("");
        setLoadedUserId(user.uid);
        return;
      }
      const detail = await request<{ conversation: Conversation; messages: ChatMessage[] }>(
        "/me/support/chats/" + encodeURIComponent(latest.id)
      );
      if (!isCurrent()) return;
      setConversation(detail.conversation);
      setMessages(detail.messages || []);
      setError("");
      setLoadedUserId(user.uid);
    } catch (reason) {
      if (!isCurrent()) return;
      setError(reason instanceof Error ? reason.message : t("Не удалось загрузить чат.", "Could not load chat."));
    }
  }, [user, request, t]);

  useEffect(() => {
    if (!opened || !user) return;
    let active = true;
    setLoading(true);
    void loadChat().finally(() => { if (active) setLoading(false); });
    const timer = window.setInterval(() => { void loadChat(); }, 6000);
    return () => {
      active = false;
      window.clearInterval(timer);
      loadSequenceRef.current += 1;
    };
  }, [opened, user, loadChat]);

  useEffect(() => {
    if (opened && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [opened, messages.length]);

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    const message = draft.trim();
    const senderId = user?.uid;
    if (!user || userIdRef.current !== senderId || loadedUserId !== senderId || loading || !message || sending || (error && !conversation)) return;
    setSending(true);
    setError("");
    try {
      if (!conversation || conversation.status === "closed") {
        const created = await request<{ conversationId: string }>("/me/support/chats", {
          method: "POST",
          body: JSON.stringify({ subject: t("Обращение с сайта", "Website support"), message }),
        });
        if (userIdRef.current !== senderId) return;
        if (!created.conversationId) throw new Error(t("Не удалось создать обращение.", "Could not create conversation."));
        setDraft("");
        await loadChat();
      } else {
        await request("/me/support/chats/" + encodeURIComponent(conversation.id) + "/messages", {
          method: "POST",
          body: JSON.stringify({ message }),
        });
        if (userIdRef.current !== senderId) return;
        setDraft("");
        await loadChat();
      }
    } catch (reason) {
      if (userIdRef.current === senderId) setError(reason instanceof Error ? reason.message : t("Не удалось отправить сообщение.", "Could not send message."));
    } finally {
      if (userIdRef.current === senderId) setSending(false);
    }
  }

  if (!user) return null;

  const messageGroups = messages.reduce<Array<{ dateKey: string; label: string; items: ChatMessage[] }>>((groups, item) => {
    const dateKey = getMessageDateKey(item.created_at);
    let group = groups[groups.length - 1];
    if (!group || group.dateKey !== dateKey) {
      group = { dateKey, label: getMessageDateLabel(item.created_at, language), items: [] };
      groups.push(group);
    }
    group.items.push(item);
    return groups;
  }, []);

  return <div className="rl-support-widget">
    {opened && <section className="rl-support-window" aria-label={t("Чат поддержки Rusty.Lub", "Rusty.Lub support chat")}>
      <header className="rl-support-head">
        <div className="rl-support-brand">
          <span className="rl-support-mark" aria-hidden="true">RL</span>
          <span><strong>{t("Поддержка", "Support")}</strong><small>Rusty.Lub</small></span>
        </div>
        <button type="button" className="rl-support-close" onClick={() => setOpened(false)} aria-label={t("Свернуть чат", "Close chat")}>×</button>
      </header>
      <div className="rl-support-status">
        <span className="rl-support-status-dot" />
        {t("Обычно отвечаем в ближайшее время", "We usually reply shortly")}
      </div>
      <div className="rl-support-messages" ref={scrollRef} aria-live="polite">
        {loading && (loadedUserId !== user.uid || !messages.length) && <p className="rl-support-empty">{t("Загружаем переписку…", "Loading conversation…")}</p>}
        {!loading && loadedUserId === user.uid && !conversation && !error && <div className="rl-support-welcome">
          <strong>{t("Чем можем помочь?", "How can we help?")}</strong>
          <p>{t("Напиши сообщение — администрация увидит его в панели поддержки, а ответ появится здесь.", "Send us a message. The staff will see it in the support inbox and reply here.")}</p>
        </div>}
        {loadedUserId === user.uid && messageGroups.map(group => <div className="rl-support-message-group" key={group.dateKey}>
          <div className="rl-support-date-divider"><span>{group.label}</span></div>
          {group.items.map(item => <article key={item.id} className={"rl-support-message " + (item.sender_role === "customer" ? "is-customer" : "is-staff")}>
            {item.sender_role !== "customer" && <strong>{item.sender_role === "owner" ? t("Владелец", "Owner") : t("Администратор", "Administrator")}</strong>}
            <p>{item.message}</p>
            <time>{new Date(item.created_at).toLocaleTimeString(isEnglish ? "en-GB" : "ru-RU", { hour: "2-digit", minute: "2-digit" })}</time>
          </article>)}
        </div>)}
        {loadedUserId === user.uid && conversation?.status === "closed" && <p className="rl-support-closed">{t("Обращение закрыто. Можно отправить новое сообщение, чтобы создать новый чат.", "This conversation is closed. Send a new message to start another chat.")}</p>}
      </div>
      {error && <p className="rl-support-error" role="alert">{error}</p>}
      {error && !conversation && <button type="button" className="rl-support-retry" disabled={loading} onClick={() => {
        const expectedUserId = user.uid;
        setLoading(true);
        void loadChat().finally(() => { if (userIdRef.current === expectedUserId) setLoading(false); });
      }}>{t("Повторить загрузку", "Retry loading")}</button>}
      <form className="rl-support-compose" onSubmit={sendMessage}>
        <textarea value={draft} onChange={event => setDraft(event.target.value)} maxLength={2000} rows={2} placeholder={t("Написать сообщение…", "Write a message…")} aria-label={t("Сообщение", "Message")} />
        <button type="submit" disabled={!draft.trim() || sending || loading || loadedUserId !== user.uid || (!!error && !conversation)} aria-label={t("Отправить", "Send")}>{sending ? "…" : "↑"}</button>
      </form>
      <div className="rl-support-foot">{t("Сообщения видны только тебе и администрации.", "Messages are visible only to you and the staff.")}</div>
    </section>}
    <button type="button" className={"rl-support-launcher " + (opened ? "is-open" : "")} onClick={() => setOpened(value => !value)} aria-expanded={opened} aria-label={opened ? t("Свернуть поддержку", "Close support") : t("Открыть поддержку", "Open support")}>
      {opened ? <span aria-hidden="true">×</span> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 5.5h15v11h-9l-5 3v-14Z" /><path d="M8 10h8M8 13.5h5" /></svg>}
      {!opened && <span className="rl-support-launcher-label">{t("Поддержка", "Support")}</span>}
    </button>
  </div>;
}
