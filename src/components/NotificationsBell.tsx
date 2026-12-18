import { useCallback, useEffect, useRef, useState } from "react";
import { auth } from "../lib/auth";

type NotificationItem = {
  id: string;
  category: "support" | "order" | "vip" | "news" | "update" | "clan" | "system";
  titleRu: string; bodyRu: string; titleEn: string; bodyEn: string;
  href: string; createdAt: string; read: boolean;
};

export function NotificationsBell({ language }: { language: "ru" | "en" }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const en = language === "en";
  const api = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");

  const load = useCallback(async () => {
    const user = auth?.currentUser;
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const response = await fetch(api + "/me/notifications?limit=40", { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      setItems(Array.isArray(data.notifications) ? data.notifications : []);
      setUnread(Math.max(0, Number(data.unreadCount) || 0));
    } catch { /* retain last successful state */ }
  }, [api]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (open) void load(); }, [open, load]);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(refresh, 20000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event instanceof KeyboardEvent || !root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [open]);

  const markRead = async (id: string) => {
    const user = auth?.currentUser;
    if (!user) return;
    const token = await user.getIdToken();
    const response = await fetch(api + "/me/notifications/" + encodeURIComponent(id) + "/read", { method: "POST", headers: { Authorization: "Bearer " + token } });
    if (response.ok) {
      setItems((current) => current.map((item) => item.id === id ? { ...item, read: true } : item));
      setUnread((current) => Math.max(0, current - (items.some((item) => item.id === id && !item.read) ? 1 : 0)));
    }
  };
  const markAll = async () => {
    const user = auth?.currentUser;
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const response = await fetch(api + "/me/notifications/read-all", { method: "POST", headers: { Authorization: "Bearer " + token } });
      if (response.ok) { setItems((current) => current.map((item) => ({ ...item, read: true }))); setUnread(0); }
    } catch { /* keep the current state; the next refresh will retry */ }
  };
  const visit = async (item: NotificationItem) => {
    if (!item.read) await markRead(item.id).catch(() => {});
    const href = item.href.startsWith("/") && !item.href.startsWith("//")
      ? (en && !item.href.startsWith("/en/") && item.href !== "/en" ? "/en" + item.href : item.href)
      : (en ? "/en" : "/");
    window.location.assign(href);
  };
  const category = (value: NotificationItem["category"]) => {
    const labels = en
      ? { support: "Support", order: "Order", vip: "VIP", news: "News", update: "Update", clan: "Clan", system: "Site" }
      : { support: "Поддержка", order: "Заказ", vip: "VIP", news: "Новости", update: "Обновление", clan: "Кланы", system: "Сайт" };
    return labels[value] || labels.system;
  };

  return <div className="notifications-root" ref={root}>
    <button type="button" className={"notifications-trigger" + (open ? " is-open" : "")} onClick={() => setOpen((v) => !v)}
      aria-label={en ? "Notifications" : "Уведомления"} aria-expanded={open} aria-haspopup="dialog">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
      {unread > 0 && <span className="notifications-count">{unread > 99 ? "99+" : unread}</span>}
    </button>
    {open && <section className="notifications-popover" role="dialog" aria-label={en ? "Notifications" : "Уведомления"}>
      <div className="notifications-heading">
        <div><strong>{en ? "Notifications" : "Уведомления"}</strong><span>{unread ? (en ? unread + " unread" : "Непрочитанных: " + unread) : (en ? "You're all caught up" : "Новых уведомлений нет")}</span></div>
        {unread > 0 && <button type="button" onClick={() => void markAll()}>{en ? "Read all" : "Прочитать все"}</button>}
      </div>
      <div className="notifications-list">
        {items.length === 0 && <div className="notifications-empty">{en ? "No notifications yet." : "Пока уведомлений нет."}</div>}
        {items.map((item) => <button type="button" key={item.id} className={"notification-item" + (item.read ? "" : " is-unread")} onClick={() => void visit(item)}>
          <span className={"notification-icon notification-icon-" + item.category} aria-hidden="true">{({ support: "↗", order: "▤", vip: "◆", news: "◉", update: "＋", clan: "♧", system: "•" })[item.category]}</span>
          <span className="notification-copy">
            <span className="notification-meta"><span>{category(item.category)}</span><time dateTime={item.createdAt}>{new Intl.DateTimeFormat(en ? "en-GB" : "ru-RU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(item.createdAt))}</time></span>
            <strong>{en ? item.titleEn : item.titleRu}</strong><span>{en ? item.bodyEn : item.bodyRu}</span>
          </span>
          {!item.read && <i className="notification-unread-dot" />}
        </button>)}
      </div>
    </section>}
  </div>;
}
