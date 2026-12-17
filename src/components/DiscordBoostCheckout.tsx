import { useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { collection, getDocs, limit, orderBy, query, where } from "firebase/firestore/lite";
import { auth, db } from "../lib/firebase";
import { sanitizeInputValue } from "../lib/inputValidation";

const API_BASE = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");
const COUNTS = Array.from({ length: 6 }, (_, index) => (index + 1) * 2);
const TERMS_VERSION = "store-terms-2026-12-16-v1";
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
  const [inviteDetails, setInviteDetails] = useState<{ invite: string; guildName: string; channelName: string; memberCount: number | null; onlineCount: number | null } | null>(null);
  const [checkingInvite, setCheckingInvite] = useState(false);
  const [inviteConfirmed, setInviteConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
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

  async function validateInvite() {
    setError(""); setMessage(""); setInviteDetails(null); setInviteConfirmed(false);
    if (!invite.trim()) { setError(t("Сначала укажи ссылку-приглашение Discord.", "Enter a Discord invite link first.")); return; }
    setCheckingInvite(true);
    try {
      const response = await fetch(API_BASE + "/discord-boosts/validate-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guildInvite: invite }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.guildName !== "string" || typeof payload.channelName !== "string") {
        throw new Error(payload.error === "invalid_discord_invite"
          ? t("Ссылка недействительна или приглашение больше не доступно.", "The invite is invalid or no longer available.")
          : t("Не удалось проверить приглашение Discord. Попробуй позже.", "Could not verify the Discord invite. Please try again later."));
      }
      setInviteDetails({
        invite: invite.trim(),
        guildName: payload.guildName,
        channelName: payload.channelName,
        memberCount: Number.isFinite(payload.memberCount) ? payload.memberCount : null,
        onlineCount: Number.isFinite(payload.onlineCount) ? payload.onlineCount : null,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Не удалось проверить приглашение Discord.", "Could not verify the Discord invite."));
    } finally { setCheckingInvite(false); }
  }

  async function purchase() {
    setError(""); setMessage("");
    if (!user) { setMessage(t("Сначала войди через Steam.", "Sign in with Steam first.")); return; }
    if (!config?.enabled) { setMessage(t("Оплата временно недоступна на этапе подключения платёжной системы.", "Checkout is temporarily unavailable while the payment system is being connected.")); return; }
    if (!termsAccepted) { setError(t("Перед оформлением нужно принять условия покупки.", "Please accept the purchase terms before checkout.")); return; }
    if (!inviteDetails || inviteDetails.invite !== invite.trim() || !inviteConfirmed) { setError(t("Проверь ссылку и подтверди, что сервер и канал указаны верно.", "Verify the invite and confirm that the server and channel are correct.")); return; }
    setBusy(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch(API_BASE + "/discord-boosts/orders", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: window.crypto.randomUUID(), amount, guildInvite: invite, termsVersion: TERMS_VERSION }),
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
      <input type="url" value={invite} onChange={(event) => { setInvite(sanitizeInputValue(event.target.value, "url")); setInviteDetails(null); setInviteConfirmed(false); setError(""); setMessage(""); }} placeholder="https://discord.gg/..." maxLength={256} disabled={busy || checkingInvite} />
      <button className="btn btn-ghost discord-invite-check" type="button" onClick={validateInvite} disabled={busy || checkingInvite}>{checkingInvite ? t("ПРОВЕРЯЕМ…", "CHECKING…") : t("ПРОВЕРИТЬ СЕРВЕР", "VERIFY SERVER")}</button>
    </label>
    <div className="discord-boost-total"><span>{t("К оплате", "Total")}</span><strong>{total} ₽</strong></div>
    <p className="store-checkout-copy">{t("Сейчас доступны заказы от 2 до 12 бустов, только чётное количество. Цена за один буст — 36 ₽.", "Currently available: even quantities from 2 to 12. Duration: 1 month. Fixed price: 36 RUB per boost.")}</p>
    {inviteDetails && <><div className="discord-invite-result" role="status"><strong>{t("Приглашение проверено", "Invite verified")}</strong><span>{t("Сервер:", "Server:")} {inviteDetails.guildName}</span><span>{t("Канал:", "Channel:")} #{inviteDetails.channelName}</span>{inviteDetails.memberCount != null && <small>{t("Участников:", "Members:")} {inviteDetails.memberCount.toLocaleString(en ? "en-US" : "ru-RU")}{inviteDetails.onlineCount != null ? " · " + t("в сети:", "online:") + " " + inviteDetails.onlineCount.toLocaleString(en ? "en-US" : "ru-RU") : ""}</small>}</div><label className="discord-invite-confirm"><input type="checkbox" checked={inviteConfirmed} onChange={(event) => setInviteConfirmed(event.target.checked)} /><span>{t("Подтверждаю, что это нужный Discord-сервер и канал.", "I confirm this is the correct Discord server and channel.")}</span></label></>}
    <label className="store-terms-acceptance"><input type="checkbox" checked={termsAccepted} onChange={(event) => setTermsAccepted(event.target.checked)} /><span>{t("Принимаю", "I accept")} <a href="/terms#store" target="_blank" rel="noreferrer">{t("условия покупки", "the purchase terms")}</a>.</span></label>
    {!authReady
      ? <p className="store-checkout-copy">{t("Проверяем аккаунт…", "Checking account…")}</p>
      : user
        ? <button className="btn btn-red store-buy-button" type="button" onClick={purchase} disabled={busy}>{busy ? t("СОЗДАЁМ ЗАКАЗ…", "CREATING ORDER…") : t("ПЕРЕЙТИ К ОПЛАТЕ · ", "CONTINUE TO PAYMENT · ")}{total} ₽</button>
        : <button className="btn btn-steam store-buy-button" type="button" onClick={signIn}>{t("ВОЙТИ ЧЕРЕЗ STEAM", "SIGN IN WITH STEAM")}</button>}
    {config && !config.enabled && <p className="account-disclaimer">{t("Оплата временно недоступна на этапе подключения платёжной системы.", "Checkout is temporarily unavailable while the payment system is being connected.")}</p>}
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
