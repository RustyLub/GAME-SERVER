import { useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { collection, getDocs, limit, orderBy, query, where } from "firebase/firestore/lite";
import { auth, db } from "../lib/firebase";
import { sanitizeInputValue } from "../lib/inputValidation";

const API_BASE = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");
const COUNTS = Array.from({ length: 6 }, (_, index) => (index + 1) * 2);
type BoostConfig = { enabled: boolean; price: number; currency: string; min: number; max: number; step: number; available?: number | null };
type BoostOrder = { id: string; amount?: number; boostAmount?: number; status?: string; boostStatus?: string; boostProgress?: number | null; createdAt?: { toDate?: () => Date } };

function label(status: string | undefined, en: boolean) {
  const values: Record<string, [string, string]> = {
    creating: ["Создаётся платёж", "Creating payment"], pending: ["Ожидает оплаты", "Awaiting payment"],
    SUBMITTING: ["Передаётся поставщику", "Submitting to provider"], PENDING: ["В очереди", "Queued"],
    PROCESSING: ["Выполняются бусты", "Boosts in progress"], COMPLETED: ["Выполнено", "Completed"],
    FAILED: ["Требуется проверка поддержки", "Support review required"], paid: ["Оплачено", "Paid"],
    canceled: ["Отменено", "Canceled"], refunded: ["Возвращено", "Refunded"],
  };
  const pair = values[status || ""];
  return pair ? pair[en ? 1 : 0] : status || "—";
}

export default function DiscordBoostCheckout({ language = "ru" }: { language?: "ru" | "en" }) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [config, setConfig] = useState<BoostConfig | null>(null);
  const [amount, setAmount] = useState(2);
  const [invite, setInvite] = useState("");
  const [orders, setOrders] = useState<BoostOrder[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    fetch(API_BASE + "/discord-boosts/config", { cache: "no-store" })
      .then((response) => response.json())
      .then((data: BoostConfig) => { if (active) setConfig(data); })
      .catch(() => { if (active) setConfig(null); });
    if (!auth) { setAuthReady(true); return () => { active = false; }; }
    return onAuthStateChanged(auth, (current) => {
      if (!active) return;
      setUser(current);
      setAuthReady(true);
    }, () => { if (active) setAuthReady(true); });
  }, []);

  useEffect(() => {
    const firestore = db;
    if (!user || !firestore) { setOrders([]); return; }
    let active = true;
    let loading = false;
    const refresh = async () => {
      if (loading) return;
      loading = true;
      try {
        const snapshot = await getDocs(query(collection(firestore, "orders"), where("userId", "==", user.uid), orderBy("createdAt", "desc"), limit(30)));
        const rows = snapshot.docs
          .filter((item) => item.data()?.product === "discord_boosts_month1")
          .map((item) => ({ id: item.id, ...item.data() } as BoostOrder));
        if (active) setOrders(rows);
        const token = await user.getIdToken();
        await Promise.all(rows.filter((item) => item.status === "paid" && !["COMPLETED", "FAILED"].includes(item.boostStatus || "")).slice(0, 5)
          .map((item) => fetch(API_BASE + "/discord-boosts/orders/" + encodeURIComponent(item.id), {
            headers: { Authorization: "Bearer " + token }, cache: "no-store",
          }).catch(() => null)));
        if (active && rows.length) {
          const latest = await getDocs(query(collection(firestore, "orders"), where("userId", "==", user.uid), orderBy("createdAt", "desc"), limit(30)));
          setOrders(latest.docs.filter((item) => item.data()?.product === "discord_boosts_month1")
            .map((item) => ({ id: item.id, ...item.data() } as BoostOrder)));
        }
      } catch {
        if (active) setOrders([]);
      } finally { loading = false; }
    };
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 20000);
    return () => { active = false; window.clearInterval(interval); };
  }, [user]);

  async function signIn() {
    setError("");
    if (!auth) { setError(t("Авторизация Steam пока недоступна.", "Steam sign-in is unavailable.")); return; }
    window.location.assign(API_BASE + "/auth/steam?origin=" + encodeURIComponent(window.location.origin));
  }

  async function purchase() {
    setError(""); setMessage("");
    if (!user) { setMessage(t("Сначала войди через Steam.", "Sign in with Steam first.")); return; }
    if (!config?.enabled) { setError(t("Заказы сейчас временно недоступны.", "Orders are temporarily unavailable.")); return; }
    if (!invite.trim()) { setError(t("Укажи ссылку-приглашение Discord-сервера.", "Enter your Discord server invite link.")); return; }
    setBusy(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch(API_BASE + "/discord-boosts/orders", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: window.crypto.randomUUID(), amount, guildInvite: invite }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.redirectUrl !== "string") {
        const errors: Record<string, string> = {
          invalid_boost_amount: t("Сейчас доступны только чётные количества от 2 до 12.", "Only even quantities from 2 to 12 are currently available."),
          invalid_discord_invite: t("Укажи действительную ссылку-приглашение Discord.", "Enter a valid Discord invite link."),
          boost_stock_unavailable: t("У поставщика недостаточно бустов для выбранного количества.", "The supplier does not have enough boosts for this quantity."),
          payment_already_pending: t("У тебя уже есть незавершённый платёж.", "You already have a pending payment."),
          holdboost_not_configured: t("Поставщик пока не подключён.", "The supplier is not configured yet."),
          payment_not_configured: t("Платёжная система пока не настроена.", "The payment provider is not configured yet."),
        };
        throw new Error(errors[payload.error] || t("Не удалось создать заказ.", "Could not create the order."));
      }
      window.location.assign(payload.redirectUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Ошибка создания заказа.", "Order creation failed."));
      setBusy(false);
    }
  }

  const total = amount * (config?.price || 36);
  return <section className="server-card store-product-card discord-boost-product">
    <div className="store-product-heading"><div><span className="store-product-eyebrow">RUSTY.LUB · COMMUNITY</span><h2>Discord Boosts</h2></div><span className="store-product-period">{t("1 месяц", "1 month")}</span></div>
    <p className="vip-shop-price"><span>{2 * (config?.price ?? 36)}<small> ₽</small></span> <small>{t("за 2 буста", "for 2 boosts")}</small></p>
    <p className="store-checkout-copy">{config?.price ?? 36} ₽ {t("за один буст", "per boost")}</p>
    <p className="store-product-description">{t("Поддержи Discord-сообщество бустами на один месяц. Выбери количество и укажи ссылку-приглашение — стоимость рассчитается автоматически. Выдача начинается после подтверждения оплаты.", "Support a Discord community with one month of boosts. Choose the amount and add an invite link — the total updates automatically. Fulfilment starts after payment is confirmed.")}</p>
    <label className="discord-boost-field">
      <span>{t("Количество бустов", "Number of boosts")}</span>
      <select value={amount} onChange={(event) => setAmount(Number(event.target.value))} disabled={busy}>
        {COUNTS.map((count) => <option key={count} value={count}>{count}</option>)}
      </select>
    </label>
    <label className="discord-boost-field">
      <span>{t("Ссылка-приглашение Discord", "Discord server invite")}</span>
      <input type="url" value={invite} onChange={(event) => setInvite(sanitizeInputValue(event.target.value, "url"))} placeholder="https://discord.gg/..." maxLength={256} disabled={busy} />
    </label>
    <div className="discord-boost-total"><span>{t("К оплате", "Total")}</span><strong>{total} ₽</strong></div>
    <p className="store-checkout-copy">{t("Сейчас доступны заказы от 2 до 12 бустов, только чётное количество. Цена за один буст — 36 ₽.", "Currently available: even quantities from 2 to 12. Duration: 1 month. Fixed price: 36 RUB per boost.")}</p>
    {!authReady
      ? <p className="store-checkout-copy">{t("Проверяем аккаунт…", "Checking account…")}</p>
      : user
        ? <button className="btn btn-red store-buy-button" type="button" onClick={purchase} disabled={busy || !config?.enabled}>{busy ? t("СОЗДАЁМ ЗАКАЗ…", "CREATING ORDER…") : t("ПЕРЕЙТИ К ОПЛАТЕ · ", "CONTINUE TO PAYMENT · ")}{total} ₽</button>
        : <button className="btn btn-steam store-buy-button" type="button" onClick={signIn}>{t("ВОЙТИ ЧЕРЕЗ STEAM", "SIGN IN WITH STEAM")}</button>}
    {config && !config.enabled && <p className="account-disclaimer">{t("Проверка наличия или оплата сейчас недоступна.", "Stock check or checkout is currently unavailable.")}</p>}
    {error && <p className="form-message form-error" role="alert">{error}</p>}
    {message && <p className="account-message" role="status">{message}</p>}
    {orders.length > 0 && <div className="store-order-history">
      <small>{t("ИСТОРИЯ ЗАКАЗОВ", "ORDER HISTORY")}</small>
      {orders.slice(0, 5).map((order) => <div className="account-order" key={order.id}>
        <span>#{order.id.slice(0, 10)}</span>
        <b>{order.boostAmount ?? order.amount ?? "—"} {t("бустов", "boosts")}</b>
        <em>{label(order.boostStatus || order.status, en)}</em>
        {order.boostProgress != null && <time>{t("Прогресс", "Progress")}: {order.boostProgress}</time>}
        {order.createdAt?.toDate && <time>{order.createdAt.toDate().toLocaleDateString(en ? "en-GB" : "ru-RU")}</time>}
      </div>)}
    </div>}
  </section>;
}
