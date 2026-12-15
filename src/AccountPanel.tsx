import { useEffect, useState } from "react";
import { onAuthStateChanged, signInWithCustomToken, signOut, type User } from "firebase/auth";
import { collection, getDocs, limit, orderBy, query, where } from "firebase/firestore/lite";
import { auth, db } from "./lib/firebase";
import MyStats from "./components/MyStats";

type SteamProfile = { displayName?: string; steamId?: string; avatarUrl?: string; discordId?: string; discordUsername?: string; discordAvatarUrl?: string };
type OrderRow = { id: string; status?: string; amount?: number; currency?: string; createdAt?: { toDate?: () => Date } };
type VipConfig = { enabled: boolean; price: number | null; currency: string; durationDays: number };
type VipEntitlement = { id: string; status: string; expiresAt: string | null };
function statusLabel(status: string | undefined, english: boolean) {
  const labels: Record<string, [string, string]> = {
    creating: ["Создаётся", "Creating"], pending: ["Ожидает оплаты", "Awaiting payment"],
    paid: ["Оплачен", "Paid"], canceled: ["Отменён", "Canceled"], expired: ["Истёк", "Expired"],
    refunded: ["Возвращён", "Refunded"], partially_refunded: ["Частичный возврат", "Partially refunded"],
    disputed: ["Оспаривается", "Disputed"], chargebacked: ["Оспорен банком", "Charged back"],
    creation_failed: ["Ошибка создания", "Creation failed"], active: ["Активен", "Active"],
    grant_pending: ["Выдаётся", "Grant pending"], revoke_pending: ["Снимается", "Revocation pending"],
    suspended: ["Приостановлен", "Suspended"], revoked: ["Отозван", "Revoked"],
  };
  const pair = labels[status || ""];
  return pair ? pair[english ? 1 : 0] : status || "—";
}

// The public Render auth service is the production default. The Vite variable
// remains an override for staging or a future backend hostname.
const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");

export default function AccountPanel({ language = "ru", stats = false }: { language?: "ru" | "en"; stats?: boolean }) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<SteamProfile>({});
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [vipConfig, setVipConfig] = useState<VipConfig | null>(null);
  const [vipEntitlement, setVipEntitlement] = useState<VipEntitlement | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [activeTab, setActiveTab] = useState<"stats" | "wipes" | "clan" | "orders">("stats");

  useEffect(() => {
    if (!apiBase) return;
    let active = true;
    fetch(apiBase + "/vip/config", { cache: "no-store" }).then((response) => response.json())
      .then((data: VipConfig) => { if (active) setVipConfig(data); })
      .catch(() => { if (active) setVipConfig(null); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!auth) {
      setChecking(false);
      setError(t("Firebase пока не настроен для этого сайта.", "Firebase has not been configured for this website yet."));
      return;
    }
    return onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setChecking(false);
      setError("");
    }, () => {
      setChecking(false);
      setError(t("Не удалось проверить состояние авторизации.", "Could not check the sign-in status."));
    });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("discordLinked") === "1") setMessage(t("Discord успешно привязан.", "Discord account linked successfully."));
    if (params.get("payment") === "success") setMessage(t("Вернулся со страницы оплаты. Ожидаем подтверждение Platega — возврат на сайт сам по себе не означает оплату.", "Returned from checkout. Waiting for Platega confirmation — the redirect itself does not mean the payment succeeded."));
    if (params.get("payment") === "failed") setError(t("Оплата не завершена. Новый платёж можно создать из личного кабинета.", "Payment was not completed. You can start a new checkout from your account."));
    const discordError = params.get("discordError");
    if (discordError) setError(t("Не удалось привязать Discord. Попробуй ещё раз или используй другой Discord-аккаунт.", "Could not link Discord. Try again or use another Discord account."));
    if (params.has("discordLinked") || params.has("discordError") || params.has("payment")) {
      params.delete("discordLinked"); params.delete("discordError"); params.delete("payment");
      window.history.replaceState({}, document.title, window.location.pathname + (params.toString() ? "?" + params.toString() : "") + window.location.hash);
    }
  }, []);

  useEffect(() => {
    if (!auth || !apiBase) return;
    const firebaseAuth = auth;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("steamCode");
    const steamError = params.get("steamError");
    if (!code && !steamError) return;

    params.delete("steamCode");
    params.delete("steamError");
    const query = params.toString();
    window.history.replaceState({}, document.title,
      window.location.pathname + (query ? "?" + query : "") + window.location.hash);

    if (steamError) {
      setError(steamError === "verification_failed"
        ? t("Steam не подтвердил вход. Попробуй авторизоваться ещё раз.", "Steam did not verify the sign-in. Please try again.")
        : t("Не удалось завершить вход через Steam.", "Could not complete Steam sign-in."));
      return;
    }
    if (!code) return;

    let active = true;
    setBusy(true);
    setError("");
    fetch(apiBase + "/auth/steam/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.customToken !== "string") {
        throw new Error(t("Не удалось обменять одноразовый код Steam.", "Could not exchange the one-time Steam code."));
      }
      await signInWithCustomToken(firebaseAuth, payload.customToken);
      if (active) setMessage(t("Вход через Steam выполнен.", "Signed in through Steam."));
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : t("Ошибка входа через Steam.", "Steam sign-in error."));
    }).finally(() => {
      if (active) setBusy(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!user || !db) {
      setProfile({}); setOrders([]); setVipEntitlement(null);
      return;
    }
    let active = true;
    user.getIdToken().then((token) => fetch(apiBase + "/auth/steam/profile", {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
    })).then(async (response) => {
      if (!response.ok) throw new Error("profile_request_failed");
      return response.json();
    }).then((data: SteamProfile & { steamId64?: string }) => {
      if (!active) return;
      setProfile({
        displayName: typeof data.displayName === "string" ? data.displayName : user.displayName || t("Игрок Rusty.Lub", "Rusty.Lub player"),
        steamId: typeof data.steamId64 === "string" ? data.steamId64 : data.steamId,
        avatarUrl: typeof data.avatarUrl === "string" ? data.avatarUrl : undefined,
        discordId: typeof data.discordId === "string" ? data.discordId : undefined,
        discordUsername: typeof data.discordUsername === "string" ? data.discordUsername : undefined,
        discordAvatarUrl: typeof data.discordAvatarUrl === "string" ? data.discordAvatarUrl : undefined,
      });
    }).catch(() => {
      if (active) setError(t("Не удалось загрузить Steam-профиль с сервера.", "Could not load the Steam profile from the server."));
    });
    getDocs(query(collection(db, "orders"), where("userId", "==", user.uid), orderBy("createdAt", "desc"), limit(10)))
      .then((snapshot) => { if (active) setOrders(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as OrderRow))); })
      .catch(() => { if (active) setOrders([]); });
    user.getIdToken().then((token) => fetch(apiBase + "/vip/me", { headers: { Authorization: "Bearer " + token } }))
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (active) setVipEntitlement(data?.entitlement || null); })
      .catch(() => { if (active) setVipEntitlement(null); });
    return () => { active = false; };
  }, [user]);

  function loginWithSteam() {
    if (!apiBase) {
      setError(t("Steam-вход пока не подключён: сервер авторизации ещё не развёрнут.", "Steam sign-in is not connected yet: the authentication server has not been deployed."));
      return;
    }
    if (!auth) {
      setError(t("Firebase пока не настроен для этого сайта.", "Firebase has not been configured for this website yet."));
      return;
    }
    setBusy(true);
    setError("");
    window.location.assign(apiBase + "/auth/steam?origin=" + encodeURIComponent(window.location.origin));
  }

  async function linkDiscord() {
    if (!auth?.currentUser || !apiBase) return;
    setBusy(true); setError("");
    try {
      const token = await auth.currentUser.getIdToken();
      const form = document.createElement("form");
      form.method = "POST";
      form.action = apiBase + "/auth/discord/start";
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = "idToken";
      field.value = token;
      form.appendChild(field);
      document.body.appendChild(form);
      form.submit();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Не удалось начать привязку Discord.", "Could not start Discord linking."));
      setBusy(false);
    }
  }

  async function unlinkDiscord() {
    if (!auth?.currentUser || !apiBase) return;
    setBusy(true); setError("");
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch(apiBase + "/auth/discord/unlink", { method: "POST", headers: { Authorization: "Bearer " + token } });
      if (!response.ok) throw new Error("Could not unlink Discord.");
      setProfile((current) => ({ ...current, discordId: undefined, discordUsername: undefined, discordAvatarUrl: undefined }));
      setMessage(t("Discord отвязан.", "Discord account unlinked."));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Discord unlink failed."); }
    finally { setBusy(false); }
  }

  async function purchaseVip() {
    if (!auth?.currentUser || !apiBase) return;
    setBusy(true); setError("");
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch(apiBase + "/payments/orders", {
        method: "POST", credentials: "include",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: window.crypto.randomUUID() }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.redirectUrl !== "string") {
        const errors: Record<string, string> = {
          vip_checkout_not_configured: t("Магазин ещё не настроен.", "Store is not configured yet."),
          vip_already_active: t("У тебя уже действует VIP Queue Pass.", "You already have an active VIP Queue Pass."),
          payment_already_pending: t("У тебя уже есть незавершённый платёж.", "You already have a pending payment."),
        };
        throw new Error(errors[payload.error] || t("Не удалось создать платёж.", "Could not create payment."));
      }
      window.location.assign(payload.redirectUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Ошибка создания платежа.", "Payment creation failed."));
      setBusy(false);
    }
  }


  async function logout() {
    if (!auth) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await signOut(auth);
      setProfile({});
      setMessage(t("Ты вышел из аккаунта.", "You have signed out."));
    } catch {
      setError(t("Не удалось завершить сеанс. Попробуй ещё раз.", "Could not end the session. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  if (checking || busy) {
    return <div className="account-panel">
      <p role="status">{busy ? t("Выполняем действие…", "Working…") : t("Проверяем состояние аккаунта…", "Checking account status…")}</p>
      {error && <p className="form-message form-error" role="alert">{error}</p>}
    </div>;
  }

  if (user) return (
    <div className="account-dashboard">
      <section className="account-identity">
        <div className="account-identity-main">
          {profile.avatarUrl
            ? <img className="account-avatar-image" src={profile.avatarUrl} alt={t("Аватар Steam игрока", "Steam player avatar")} loading="lazy" decoding="async" width="104" height="104" referrerPolicy="no-referrer" />
            : <span className="account-avatar">{(profile.displayName || user.displayName || "R").slice(0, 1).toUpperCase()}</span>}
          <div className="account-identity-name">
            <small>{t("ПРОФИЛЬ ИГРОКА", "PLAYER PROFILE")}</small>
            <strong>{profile.displayName || user.displayName || t("Игрок Rusty.Lub", "Rusty.Lub player")}</strong>
            <span className="account-steam-id">{profile.steamId ? "SteamID64: " + profile.steamId : t("Steam-профиль подтверждён", "Steam profile verified")}{profile.steamId && <button className="account-copy-id" type="button" onClick={() => navigator.clipboard.writeText(profile.steamId!).then(() => setMessage(t("Steam ID скопирован.", "Steam ID copied."))).catch(() => setError(t("Не удалось скопировать Steam ID.", "Could not copy Steam ID.")))} aria-label={t("Скопировать Steam ID", "Copy Steam ID")}>⧉</button>}</span>
          </div>
        </div>
        <div className="account-identity-details">
          <div className="identity-detail"><small>{t("БАЛАНС", "BALANCE")}</small><strong>—</strong><span>{t("Нет данных", "No data")}</span></div>
          <div className="identity-detail"><small>{t("КЛАН", "CLAN")}</small><strong>—</strong><span>{t("Не состоит в клане", "No clan")}</span></div>
          <div className="identity-detail identity-detail-actions"><a href="/link">{t("ПРИВЯЗКА DISCORD", "LINK DISCORD")}</a><button type="button" onClick={logout} disabled={busy}>{t("ВЫЙТИ", "SIGN OUT")}</button></div>
        </div>
      </section>

      {stats && <nav className="account-tabs" aria-label={t("Разделы профиля", "Profile sections")}>
        {([["stats", t("СТАТИСТИКА", "STATS")], ["wipes", t("ВАЙПЫ", "WIPES")], ["clan", t("КЛАН", "CLAN")], ["orders", t("ЗАКАЗЫ", "ORDERS")]] as const).map(([key, label]) =>
          <button key={key} type="button" className={activeTab === key ? "is-active" : ""} aria-pressed={activeTab === key} onClick={() => setActiveTab(key)}>{label}</button>)}
      </nav>}

      {stats && activeTab === "stats" && <section className="account-tab-panel account-stats-panel"><MyStats user={user} apiBase={apiBase} language={language} view="overview" /></section>}
      {stats && activeTab === "wipes" && <section className="account-tab-panel"><MyStats user={user} apiBase={apiBase} language={language} view="wipes" /></section>}
      {stats && activeTab === "clan" && <section className="account-tab-panel account-clan-panel">
        <div className="account-clan-heading"><div><small>{t("КОМАНДА", "TEAM")}</small><h2>{t("Клан", "Clan")}</h2></div><span className="account-status-muted">{t("НЕТ КЛАНА", "NO CLAN")}</span></div>
        <div className="account-clan-empty"><strong>{t("Ты пока не состоишь в клане", "You are not in a clan yet")}</strong><p>{t("Здесь будет отображаться состав команды, участники и общая статистика клана после подключения клановой системы.", "Your team roster, members and combined clan statistics will appear here when clan integration is available.")}</p></div>
        <div className="account-linked-service"><div><small>DISCORD</small><strong>{profile.discordUsername || t("Не привязан", "Not linked")}</strong>{profile.discordId && <span>Discord ID: {profile.discordId}</span>}</div>{profile.discordId ? <button className="btn btn-ghost" type="button" onClick={unlinkDiscord} disabled={busy}>{t("ОТВЯЗАТЬ", "UNLINK")}</button> : <button className="btn btn-ghost" type="button" onClick={linkDiscord} disabled={busy || !apiBase}>{t("ПРИВЯЗАТЬ DISCORD", "LINK DISCORD")}</button>}</div>
      </section>}
      {stats && activeTab === "orders" && <section className="account-tab-panel account-orders-panel">
        <section className="account-vip"><small>{t("RUSTY.LUB STORE", "RUSTY.LUB STORE")}</small><h2>VIP QUEUE PASS · 7 {t("ДНЕЙ", "DAYS")}</h2><p>{t("Штатное право пропуска очереди Rust. Без предметов, повышенных рейтов и игровых плагинов. Свободный слот не гарантируется.", "Native Rust queue-skip permission. No items, boosted rates or game plugins. A free slot is not guaranteed.")}</p>{vipEntitlement?.status === "active" && vipEntitlement.expiresAt ? <p className="vip-entitlement-status">{t("АКТИВЕН ДО", "ACTIVE UNTIL")} {new Date(vipEntitlement.expiresAt).toLocaleString(en ? "en-GB" : "ru-RU")}</p> : vipEntitlement && !["expired", "revoked"].includes(vipEntitlement.status) ? <p className="vip-entitlement-status">{t("СТАТУС ПРОПУСКА", "PASS STATUS")}: {statusLabel(vipEntitlement.status, en)}</p> : null}{vipConfig?.enabled ? <button className="btn btn-red" type="button" onClick={purchaseVip} disabled={busy || vipEntitlement?.status === "active"}>{t("КУПИТЬ ЗА", "BUY FOR")} {vipConfig.price} {vipConfig.currency}</button> : <p className="account-disclaimer">{t("Покупка пока недоступна.", "Checkout is not available yet.")}</p>}</section>
        <section className="account-orders"><small>{t("ИСТОРИЯ ЗАКАЗОВ", "ORDER HISTORY")}</small>{orders.length ? orders.map((order) => <div className="account-order" key={order.id}><span>#{order.id.slice(0, 10)}</span><b>{order.amount != null ? order.amount + " " + (order.currency || "RUB") : "—"}</b><em>{statusLabel(order.status, en)}</em>{order.createdAt?.toDate && <time>{order.createdAt.toDate().toLocaleDateString(en ? "en-GB" : "ru-RU")}</time>}</div>) : <p>{t("Заказов пока нет.", "No orders yet.")}</p>}</section>
      </section>}

      {!stats && <section className="account-tab-panel"><div className="account-linked-service"><div><small>DISCORD</small><strong>{profile.discordUsername || t("Не привязан", "Not linked")}</strong>{profile.discordId && <span>Discord ID: {profile.discordId}</span>}</div>{profile.discordId ? <button className="btn btn-ghost" type="button" onClick={unlinkDiscord} disabled={busy}>{t("ОТВЯЗАТЬ", "UNLINK")}</button> : <button className="btn btn-ghost" type="button" onClick={linkDiscord} disabled={busy || !apiBase}>{t("ПРИВЯЗАТЬ DISCORD", "LINK DISCORD")}</button>}</div></section>}
      {message && <p className="account-message" role="status">{message}</p>}
      {error && <p className="form-message form-error" role="alert">{error}</p>}
    </div>
  );

  return (
    <div className="account-panel">
      <div className="steam-login-mark" aria-hidden="true">STEAM</div>
      <h3 className="steam-login-title">{t("Вход через Steam", "Sign in with Steam")}</h3>
      <p className="steam-login-copy">{t("Войди через официальный аккаунт Steam. Если ты здесь впервые, профиль Rusty.Lub создастся автоматически после подтверждения входа.", "Sign in with your official Steam account. If this is your first visit, your Rusty.Lub profile will be created automatically after verification.")}</p>
      <button className="btn btn-steam" type="button" onClick={loginWithSteam} disabled={!apiBase || !auth}>
        {t("Войти через Steam", "Sign in with Steam")}
      </button>
      {(!apiBase || !auth) && <p className="account-disclaimer">{t("Вход пока не работает: мы его ещё настраиваем.", "Sign-in is not available yet: we are still setting it up.")}</p>}
      {error && <p className="form-message form-error" role="alert">{error}</p>}
      {message && <p className="account-message" role="status">{message}</p>}
      <p className="account-disclaimer">{t("Сайт не запрашивает и не хранит пароль от Steam. Авторизация проходит на стороне Steam.", "This website never asks for or stores your Steam password. Authentication takes place on Steam.")}</p>
    </div>
  );
}
