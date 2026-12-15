import { useCallback, useEffect, useState } from "react";
import type { User } from "firebase/auth";

type Order = {
  id: string; steamId64: string | null; displayName: string; product: string;
  amount: number | null; currency: string; status: string; paymentMode: string;
  isTest: boolean; paymentMethod: string | null; createdAt: string | null;
  paidAt: string | null; vipStatus: string | null; vipExpiresAt: string | null;
  vipPeriodStartsAt?: string | null; vipPeriodEndsAt?: string | null;
  vipPermanent?: boolean; vipReason?: string | null; vipRevocationReason?: string | null;
};

export default function AdminOrdersPanel({ user, apiBase, language }: {
  user: User; apiBase: string; language: "ru" | "en";
}) {
  const en = language === "en";
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(apiBase + "/admin/orders", {
        headers: { Authorization: "Bearer " + token }, cache: "no-store",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(en ? "Could not load client orders." : "Не удалось загрузить заказы клиентов.");
      setOrders(Array.isArray(payload.orders) ? payload.orders : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (en ? "Request failed." : "Ошибка запроса."));
    } finally { setLoading(false); }
  }, [apiBase, en, user]);

  useEffect(() => { void load(); }, [load]);
  const date = (value: string | null) => value
    ? new Date(value).toLocaleString(en ? "en-GB" : "ru-RU") : "—";
  const statusLabels: Record<string, string> = {
    paid: en ? "Paid" : "Оплачено",
    pending: en ? "Awaiting payment" : "Ожидает оплаты",
    creating: en ? "Creating" : "Создаётся",
    grant_pending: en ? "VIP delivery pending" : "Ожидает выдачи VIP",
    retry_pending: en ? "VIP delivery retry" : "Повтор выдачи VIP",
    active: en ? "VIP active" : "VIP активен",
    expired: en ? "Expired" : "Истёк",
    creation_failed: en ? "Creation failed" : "Ошибка создания",
    delivery_review_required: en ? "Manual review required" : "Требуется проверка",
  };
  const status = (value: string) => statusLabels[value] || value || "—";

  return <section className="admin-users-panel">
    <div className="admin-users-heading">
      <div>
        <small>{en ? "OWNER AREA" : "РАЗДЕЛ ВЛАДЕЛЬЦА"}</small>
        <h2>{en ? "Client orders" : "Заказы клиентов"}</h2>
        <p>{en ? "Payments, customers and VIP delivery history." : "Покупатели, платежи и история выдачи VIP."}</p>
      </div>
      <span className="admin-users-count">{orders.length}</span>
    </div>
    {error && <div className="admin-users-error" role="alert">{error}</div>}
    {loading ? <p className="admin-users-empty">{en ? "Loading orders…" : "Загружаем заказы…"}</p> :
      orders.length === 0 ? <p className="admin-users-empty">{en ? "No orders yet." : "Заказов пока нет."}</p> :
      <div className="admin-users-table-wrap">
        <table className="admin-users-table">
          <thead><tr>
            <th>{en ? "Customer" : "Покупатель"}</th>
            <th>Steam ID</th>
            <th>{en ? "Product" : "Товар"}</th>
            <th>{en ? "Order date" : "Дата заказа"}</th>
            <th>{en ? "Amount" : "Сумма"}</th>
            <th>{en ? "Order status" : "Статус заказа"}</th>
            <th>{en ? "VIP delivery" : "Выдача VIP"}</th>
          </tr></thead>
          <tbody>{orders.map((order) => <tr key={order.id}>
            <td data-label={en ? "Customer" : "Покупатель"}>
              <b>{order.displayName}</b>
              {order.isTest && <small>{en ? "TEST ORDER · NO CHARGE" : "ТЕСТОВЫЙ ЗАКАЗ · БЕЗ СПИСАНИЯ"}</small>}
            </td>
            <td data-label="Steam ID">{order.steamId64
              ? <a href={"https://steamcommunity.com/profiles/" + encodeURIComponent(order.steamId64)} target="_blank" rel="noreferrer">{order.steamId64}</a>
              : "—"}</td>
            <td data-label={en ? "Product" : "Товар"}>{order.vipPermanent ? (en ? "VIP Queue Pass · permanent" : "VIP Queue Pass · навсегда") : "VIP Queue Pass · 10 days"}</td>
            <td data-label={en ? "Order date" : "Дата заказа"}>{date(order.createdAt)}</td>
            <td data-label={en ? "Amount" : "Сумма"}>{order.amount != null ? order.amount + " " + order.currency : "—"}</td>
            <td data-label={en ? "Order status" : "Статус заказа"}>{status(order.status)}</td>
            <td data-label={en ? "VIP delivery" : "Выдача VIP"}>
              {status(order.vipStatus || "—")}
              {order.vipPermanent && <small>{en ? "Permanent" : "Навсегда"}</small>}
              {!order.vipPermanent && (order.vipPeriodStartsAt || order.vipPeriodEndsAt)
                ? <small>{(en ? "Period: " : "Период: ") + date(order.vipPeriodStartsAt || null) + " — " + date(order.vipPeriodEndsAt || order.vipExpiresAt)}</small>
                : !order.vipPermanent && order.vipExpiresAt && <small>{(en ? "Until " : "До ") + date(order.vipExpiresAt)}</small>}
              {(order.vipRevocationReason || order.vipReason) && <small>{(en ? "Reason: " : "Причина: ") + (order.vipRevocationReason || order.vipReason)}</small>}
            </td>
          </tr>)}</tbody>
        </table>
      </div>}
    <button className="admin-users-refresh" type="button" onClick={() => void load()} disabled={loading}>
      {en ? "Refresh orders" : "Обновить заказы"}
    </button>
  </section>;
}
