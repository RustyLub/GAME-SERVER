import { VIP_PRICE_RUB, VIP_SALE_PRICE_RUB, VIP_SALE_END_AT } from "./config/site";
import { useEffect, useState } from "react";
import { auth, onAuthStateChanged, signOut, startSteamSignIn, type User } from "./lib/auth";
import { sanitizeInputValue } from "./lib/inputValidation";
import RustoriaProfile from "./components/RustoriaProfile";

type SteamProfile = { displayName?: string; personaName?: string; steamId?: string; publicId?: string; cmsAccess?: boolean; avatarUrl?: string; avatar?: string; discordId?: string; discordUsername?: string; discordAvatarUrl?: string; discordGuildJoinStatus?: string; publicProfileVisibility?: "public" | "private" };
type ActivityLogEntry = { id: string; steamId64: string; personaName: string; status: "success" | "error"; action: string; message: string; details: string | null; timestamp: string };
type ProfileViewEntry = { id: string; viewedAt: string; viewerPublicId: string | null; viewerDisplayName: string; viewerAvatarUrl: string | null };
type ClanProfileMember = { userId: string; role: string; displayName: string; avatarUrl?: string | null; steamId64?: string | null; publicId?: string | null };
type OrderRow = {
  id: string; status?: string; amount?: number; currency?: string; product?: string; boostAmount?: number; boostStatus?: string; boostProgress?: number | null;
  vipStatus?: string; vipDeliveryError?: string; vipExpiresAt?: { toDate?: () => Date } | null;
  customerReplies?: { message: string; role?: string; type?: string; createdAt?: { toDate?: () => Date } | null }[];
  createdAt?: { toDate?: () => Date };
  vipPeriodStartsAt?: { toDate?: () => Date };
  vipPeriodEndsAt?: { toDate?: () => Date };
};
function timestampLike(value: unknown): { toDate: () => Date } | null {
  if (!value) return null;
  let date: Date | null = null;
  if (value instanceof Date) date = new Date(value.getTime());
  else if (typeof value === "string" || typeof value === "number") date = new Date(value);
  else if (typeof value === "object") {
    const item = value as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof item.toDate === "function") date = item.toDate();
    else if (typeof item.seconds === "number" && Number.isFinite(item.seconds)) date = new Date(item.seconds * 1000);
    else if (typeof item._seconds === "number" && Number.isFinite(item._seconds)) date = new Date(item._seconds * 1000);
  }
  return date && Number.isFinite(date.getTime()) ? { toDate: () => date! } : null;
}

function normalizeOrderRow(value: Record<string, unknown>): OrderRow {
  const replies = Array.isArray(value.customerReplies) ? value.customerReplies : [];
  return {
    ...value,
    createdAt: timestampLike(value.createdAt) || undefined,
    vipExpiresAt: timestampLike(value.vipExpiresAt),
    vipPeriodStartsAt: timestampLike(value.vipPeriodStartsAt) || undefined,
    vipPeriodEndsAt: timestampLike(value.vipPeriodEndsAt) || undefined,
    customerReplies: replies.filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
      .map((item) => ({ message: String(item.message || ""), role: String(item.role || ""), type: String(item.type || ""), createdAt: timestampLike(item.createdAt) })),
  } as OrderRow;
}

async function fetchAccountOrders(user: User, limit = 30): Promise<OrderRow[]> {
  const token = await user.getIdToken();
  const response = await fetch(apiBase + "/me/orders?limit=" + Math.max(1, Math.min(100, limit)), {
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
  });
  if (!response.ok) throw new Error("orders_unavailable");
  const data = await response.json().catch(() => ({}));
  return Array.isArray(data.orders) ? data.orders.map(normalizeOrderRow) : [];
}

type VipConfig = { enabled: boolean; price: number | null; listPrice?: number | null; saleEndsAt?: string | null; currency: string; durationDays: number };
type VipEntitlement = { id: string; status: string; expiresAt: string | null; permanent?: boolean };
function statusLabel(status: string | undefined, english: boolean) {
  const labels: Record<string, [string, string]> = {
    creating: ["Создаётся", "Creating"], pending: ["Ожидает оплаты", "Awaiting payment"],
    paid: ["Оплачен", "Paid"], canceled: ["Отменён", "Canceled"], expired: ["Истёк", "Expired"],
    refunded: ["Возвращён", "Refunded"], partially_refunded: ["Частичный возврат", "Partially refunded"],
    disputed: ["Оспаривается", "Disputed"], chargebacked: ["Оспорен банком", "Charged back"],
    creation_failed: ["Ошибка создания", "Creation failed"], demo_granted: ["Тестовая выдача", "Demo grant"], active: ["Активен", "Active"],
    grant_pending: ["Выдаётся", "Grant pending"], retry_pending: ["Повторная выдача", "Retrying delivery"], delivery_review_required: ["Нужна проверка поддержки", "Support review required"], revoke_pending: ["Снимается", "Revocation pending"],
    SUBMITTING: ["Передаётся поставщику", "Submitting to provider"], PENDING: ["В очереди", "Queued"],
    PROCESSING: ["Выполняются бусты", "Boosts in progress"], COMPLETED: ["Выполнено", "Completed"],
    FAILED: ["Требуется проверка поддержки", "Support review required"],
    suspended: ["Приостановлен", "Suspended"], revoked: ["Отозван", "Revoked"],
  };
  const pair = labels[status || ""];
  return pair ? pair[english ? 1 : 0] : status || "—";
}

// The public Render auth service is the production default. The Vite variable
// remains an override for staging or a future backend hostname.
const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");
const OWNER_STEAM_ID64 = "76561199180387602";

export default function AccountPanel({ language = "ru", storeMode = false }: { language?: "ru" | "en"; stats?: boolean; storeMode?: boolean }) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const vipSaleActive = Date.now() < Date.parse(VIP_SALE_END_AT);
  const fallbackVipPrice = vipSaleActive ? VIP_SALE_PRICE_RUB : VIP_PRICE_RUB;
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<SteamProfile>({});
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [supportOrderId, setSupportOrderId] = useState("");
  const [supportSubject, setSupportSubject] = useState("");
  const [supportMessage, setSupportMessage] = useState("");
  const [supportBusy, setSupportBusy] = useState(false);
  const [supportFeedback, setSupportFeedback] = useState("");
  const [supportError, setSupportError] = useState("");
  const [supportLinkHandled, setSupportLinkHandled] = useState(false);
  const [supportChatId, setSupportChatId] = useState("");
  const [supportChatMessages, setSupportChatMessages] = useState<{id:string;sender_role:string;message:string;created_at:string}[]>([]);
  const [supportChatLoading, setSupportChatLoading] = useState(false);
  const [userChatId, setUserChatId] = useState("");
  const [userChatMessages, setUserChatMessages] = useState<{id:string;sender_role:string;message:string;created_at:string}[]>([]);

  const [vipConfig, setVipConfig] = useState<VipConfig | null>(null);
  const vipDurationDays = vipConfig?.durationDays ?? (vipSaleActive ? 14 : 10);
  const [vipEntitlement, setVipEntitlement] = useState<VipEntitlement | null>(null);
  const [clanSummary, setClanSummary] = useState<{ name: string; tag: string; role: string; logoUrl?: string | null; members: ClanProfileMember[] } | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [promoInput, setPromoInput] = useState("");
  const [promo, setPromo] = useState<{ code: string; price: number } | null>(null);
  const [vipTermsAccepted, setVipTermsAccepted] = useState(false);
  const [paymentReturn, setPaymentReturn] = useState(false);
  const [publicStatsConsent, setPublicStatsConsent] = useState<boolean | null>(null);
  const [publicStatsCategories, setPublicStatsCategories] = useState<string[]>([]);
  const [publicStatsCategoriesDirty, setPublicStatsCategoriesDirty] = useState(false);
  const [publicStatsConsentBusy, setPublicStatsConsentBusy] = useState(false);
  const [publicProfileVisibility, setPublicProfileVisibility] = useState<"public" | "private">("public");
  const [publicProfileVisibilityBusy, setPublicProfileVisibilityBusy] = useState(false);
  const [activityLog, setActivityLog] = useState<ActivityLogEntry[]>([]);
  const [activityLogBusy, setActivityLogBusy] = useState(false);
  const [profileViews, setProfileViews] = useState<ProfileViewEntry[]>([]);
  const [profileViewsBusy, setProfileViewsBusy] = useState(false);
  const refreshProfileViews = async () => {
    if (!user || !apiBase) { setProfileViews([]); return; }
    setProfileViewsBusy(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch(apiBase + "/me/profile-views", { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
      if (!response.ok) throw new Error("profile_views_unavailable");
      const data = await response.json() as { views?: ProfileViewEntry[] };
      setProfileViews(Array.isArray(data.views) ? data.views : []);
    } catch { setProfileViews([]); }
    finally { setProfileViewsBusy(false); }
  };
  const refreshActivityLog = async () => {
    if (!user || !apiBase) { setActivityLog([]); return; }
    setActivityLogBusy(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch(apiBase + "/me/activity-log", { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
      if (!response.ok) throw new Error("activity_log_unavailable");
      const data = await response.json() as { events?: ActivityLogEntry[] };
      setActivityLog(Array.isArray(data.events) ? data.events.slice(0, 100) : []);
    } catch { setActivityLog([]); }
    finally { setActivityLogBusy(false); }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (error) window.dispatchEvent(new CustomEvent("rustylub:toast", { detail: { type: "error", message: error } }));
    else if (message) window.dispatchEvent(new CustomEvent("rustylub:toast", { detail: { type: "success", message } }));
  }, [error, message]);

  useEffect(() => {
    if (!apiBase) return;
    let active = true;
    fetch(apiBase + "/vip/config", { cache: "no-store" }).then((response) => response.json())
      .then((data: VipConfig) => { if (active) setVipConfig(data); })
      .catch(() => { if (active) setVipConfig(null); });
    return () => { active = false; };
  }, []);


  useEffect(() => { void refreshActivityLog(); void refreshProfileViews(); }, [user]);

  useEffect(() => {
    if (!user || !apiBase) { setClanSummary(null); return; }
    let active = true;
    const refreshClanSummary = async () => {
      try {
        const token = await user.getIdToken();
        const response = await fetch(apiBase + "/clans/me", {
          headers: { Authorization: "Bearer " + token },
          cache: "no-store",
        });
        if (!response.ok) throw new Error("clan_summary_unavailable");
        const data = await response.json() as {
          clan?: { name?: string; tag?: string; logoUrl?: string | null };
          membership?: { role?: string };
          members?: ClanProfileMember[];
        };
        if (!active) return;
        setClanSummary(data.clan && typeof data.clan.name === "string" && typeof data.clan.tag === "string"
          ? {
              name: data.clan.name,
              tag: data.clan.tag,
              logoUrl: data.clan.logoUrl || null,
              role: data.membership?.role || "member",
              members: Array.isArray(data.members) ? data.members : [],
            }
          : null);
      } catch {
        // Keep the last known roster if a background refresh temporarily fails.
      }
    };
    void refreshClanSummary();
    const interval = window.setInterval(() => { void refreshClanSummary(); }, 15000);
    return () => { active = false; window.clearInterval(interval); };
  }, [user]);

  useEffect(() => {
    return onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setChecking(false);
      if (auth.lastError) setError(t("Не удалось завершить вход через Steam. Попробуй ещё раз.", "Could not complete Steam sign-in. Please try again."));
      else setError("");
    });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("discordLinked") === "1") {
      const guildJoin = params.get("discordGuildJoin");
      setMessage(guildJoin === "joined"
        ? t("Discord привязан, аккаунт добавлен на сервер Rusty.Lub.", "Discord linked and added to the Rusty.Lub server.")
        : guildJoin === "failed"
          ? t("Discord привязан, но автоматически добавить аккаунт на сервер не удалось.", "Discord linked, but automatic server joining failed.")
          : guildJoin === "not_configured"
            ? t("Discord привязан. Автоматическое вступление на сервер пока не настроено.", "Discord linked. Automatic server joining is not configured yet.")
            : t("Discord успешно привязан.", "Discord account linked successfully."));
    }
    if (params.get("payment") === "success") {
      setPaymentReturn(true);
      setMessage(t("Проверяем подтверждение платежа и выдачу VIP. Не закрывай страницу.", "Checking payment confirmation and VIP delivery. Keep this page open."));
    }
    if (params.get("payment") === "failed") setError(t("Оплата не завершена. Новый платёж можно создать из личного кабинета.", "Payment was not completed. You can start a new checkout from your account."));
    const discordError = params.get("discordError");
    if (discordError) {
      const errors: Record<string, [string, string]> = {
        unauthorized: ["Сессия Steam истекла. Войди через Steam и повтори привязку.", "Your Steam session expired. Sign in again and retry."],
        already_linked: ["Этот Discord уже привязан к другому аккаунту Rusty.Lub.", "This Discord account is already linked to another Rusty.Lub account."],
        state_invalid: ["Проверка безопасности Discord не пройдена. Начни привязку заново.", "Discord security validation failed. Start linking again."],
        state_expired: ["Время привязки истекло. Начни процесс заново.", "The linking session expired. Start again."],
        not_configured: ["Discord OAuth не настроен на сервере.", "Discord OAuth is not configured on the server."],
        token_exchange_failed: ["Discord не подтвердил авторизацию. Попробуй ещё раз.", "Discord did not confirm authorization. Please retry."],
        profile_fetch_failed: ["Не удалось получить профиль Discord.", "Could not retrieve the Discord profile."],
      };
      const pair = errors[discordError];
      setError(pair ? t(pair[0], pair[1]) : t("Не удалось привязать Discord. Попробуй ещё раз.", "Could not link Discord. Please try again."));
    }
    if (params.has("discordLinked") || params.has("discordError") || params.has("discordGuildJoin") || params.has("payment")) {
      params.delete("discordLinked"); params.delete("discordError"); params.delete("discordGuildJoin"); params.delete("payment");
      window.history.replaceState({}, document.title, window.location.pathname + (params.toString() ? "?" + params.toString() : "") + window.location.hash);
    }
  }, []);

  useEffect(() => {
    if (supportLinkHandled || !orders.length || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const requestedOrderId = params.get("orderId") || "";
    if (requestedOrderId && orders.some((order) => order.id === requestedOrderId)) {
      setSupportOrderId(requestedOrderId);
      const target = params.get("support") === "1" ? "order-support" : "order-" + requestedOrderId;
      window.setTimeout(() => document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
    }
    if (params.has("support")) {
      params.delete("support");
      window.history.replaceState({}, document.title, window.location.pathname + (params.toString() ? "?" + params.toString() : "") + window.location.hash);
    }
    setSupportLinkHandled(true);
  }, [orders, supportLinkHandled]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const refresh = async () => {
      try {
        const token = await user.getIdToken();
        const list = await fetch(apiBase + "/me/support/chats?type=user", { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
        if (!list.ok) return;
        const data = await list.json().catch(() => ({}));
        const latest = Array.isArray(data.conversations) ? data.conversations[0] : null;
        if (!latest) { if (active) { setUserChatId(""); setUserChatMessages([]); } return; }
        const detail = await fetch(apiBase + "/me/support/chats/" + encodeURIComponent(latest.id), { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
        if (!detail.ok) return;
        const body = await detail.json().catch(() => ({}));
        if (active) { setUserChatId(latest.id); setUserChatMessages(Array.isArray(body.messages) ? body.messages : []); }
      } catch {}
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 7000);
    return () => { active = false; window.clearInterval(timer); };
  }, [user]);

  async function sendGeneralSupportMessage(event: { preventDefault: () => void }) {
    event.preventDefault();
    if (!user || !supportMessage.trim()) return;
    setSupportBusy(true); setSupportError(""); setSupportFeedback("");
    try {
      const token = await user.getIdToken();
      const url = userChatId ? apiBase + "/me/support/chats/" + encodeURIComponent(userChatId) + "/messages" : apiBase + "/me/support/chats";
      const response = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(userChatId ? { message: supportMessage.trim() } : { subject: supportSubject.trim() || "Обращение в поддержку", message: supportMessage.trim() }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "support_message_failed");
      if (data.conversationId) setUserChatId(data.conversationId);
      setSupportMessage(""); setSupportFeedback(t("Сообщение отправлено.", "Message sent."));
    } catch (error) { setSupportError(error instanceof Error ? error.message : "support_message_failed"); }
    finally { setSupportBusy(false); }
  }

  useEffect(() => {
    if (!user || typeof window === "undefined") return;
    const orderId = new URLSearchParams(window.location.search).get("orderId") || "";
    if (!orderId) return;
    let active = true;
    const refresh = async () => {
      try {
        const token = await user.getIdToken();
        const list = await fetch(apiBase + "/me/support/chats?type=order", { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
        if (!list.ok) return;
        const data = await list.json().catch(() => ({}));
        const chat = (Array.isArray(data.conversations) ? data.conversations : []).find((item: {order_id?:string}) => item.order_id === orderId);
        if (!chat) { if (active) { setSupportChatId(""); setSupportChatMessages([]); } return; }
        const detail = await fetch(apiBase + "/me/support/chats/" + encodeURIComponent(chat.id), { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
        if (!detail.ok) return;
        const body = await detail.json().catch(() => ({}));
        if (active) { setSupportChatId(chat.id); setSupportChatMessages(Array.isArray(body.messages) ? body.messages : []); }
      } catch {}
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [user]);

  useEffect(() => {
    if (!user) {
      setProfile({}); setOrders([]); setVipEntitlement(null); setPublicStatsConsent(null);
      setSupportLinkHandled(false); setSupportOrderId("");
      setPublicStatsCategories([]); setPublicStatsCategoriesDirty(false);
      return;
    }
    let active = true;
    user.getIdToken().then((token) => fetch(apiBase + "/auth/steam/profile", {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
    })).then(async (response) => {
      if (response.status === 403) throw new Error("banned");
      if (!response.ok) throw new Error("profile_request_failed");
      return response.json();
    }).then((data: SteamProfile & { steamId64?: string }) => {
      if (!active) return;
      setProfile({
        displayName: typeof data.displayName === "string" && data.displayName.trim() && data.displayName !== "Steam Player" ? data.displayName : (typeof data.personaName === "string" && data.personaName.trim() ? data.personaName : (user.displayName && user.displayName !== "Steam Player" ? user.displayName : t("Игрок Steam", "Steam player"))),
        steamId: typeof data.steamId64 === "string" ? data.steamId64 : data.steamId,
        cmsAccess: (data as { cmsAccess?: unknown }).cmsAccess === true,
        publicId: typeof (data as { publicId?: unknown }).publicId === "string" ? (data as { publicId: string }).publicId : undefined,
        avatarUrl: typeof data.avatarUrl === "string" && data.avatarUrl.startsWith("https://") ? data.avatarUrl : (typeof data.avatar === "string" && data.avatar.startsWith("https://") ? data.avatar : (user.photoURL || undefined)),
        discordId: typeof data.discordId === "string" ? data.discordId : undefined,
        discordUsername: typeof data.discordUsername === "string" ? data.discordUsername : undefined,
        discordAvatarUrl: typeof data.discordAvatarUrl === "string" ? data.discordAvatarUrl : undefined,
        discordGuildJoinStatus: typeof data.discordGuildJoinStatus === "string" ? data.discordGuildJoinStatus : undefined,
        publicProfileVisibility: data.publicProfileVisibility === "private" ? "private" : "public",
      });
      setPublicProfileVisibility(data.publicProfileVisibility === "private" ? "private" : "public");
    }).catch((cause: unknown) => {
      if (active && cause instanceof Error && cause.message === "banned") { setError(t("Этот аккаунт заблокирован. Если это ошибка, напиши в Discord.", "This account is blocked. If this is a mistake, contact us on Discord.")); return; }
      if (active) {
        const sessionSteamId64 = /^steam_(\d{17})$/.exec(user.uid)?.[1];
        if (sessionSteamId64) {
          setProfile((current) => ({
            ...current,
            displayName: user.displayName && user.displayName !== "Steam Player" ? user.displayName : t("Игрок Steam", "Steam player"),
            steamId: sessionSteamId64,
            avatarUrl: user.photoURL || current.avatarUrl,
          }));
          return;
        }
        setError(t("Не удалось загрузить Steam-профиль с сервера.", "Could not load the Steam profile from the server."));
      }
    });
    fetchAccountOrders(user, 10)
      .then((items) => { if (active) setOrders(items); })
      .catch(() => { if (active) setOrders([]); });
    user.getIdToken().then((token) => fetch(apiBase + "/vip/me", { headers: { Authorization: "Bearer " + token } }))
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (active) setVipEntitlement(data?.entitlement || null); })
      .catch(() => { if (active) setVipEntitlement(null); });
    user.getIdToken().then((token) => fetch(apiBase + "/me/player-stats/public-consent", {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
    })).then(async (response) => {
      if (!response.ok) throw new Error("public_stats_consent_unavailable");
      return response.json();
    }).then((data: { enabled?: boolean; dataCategories?: string[] }) => {
      if (active) {
        setPublicStatsConsent(data.enabled === true);
        setPublicStatsCategories(Array.isArray(data.dataCategories) ? data.dataCategories : []);
        setPublicStatsCategoriesDirty(false);
      }
    }).catch(() => {
      if (active) {
        setPublicStatsConsent(false);
        setPublicStatsCategories([]);
        setPublicStatsCategoriesDirty(false);
      }
    });
    return () => { active = false; };
  }, [user]);

  useEffect(() => {
    if (!user || !apiBase) return;
    let active = true;
    let running = false;
    const refreshBoostOrders = async () => {
      if (running) return;
      running = true;
      try {
        const current = await fetchAccountOrders(user, 30);
        const pending = current.filter((item) => item.product === "discord_boosts_month1" && item.status === "paid" &&
          !["COMPLETED", "FAILED"].includes(String(item.boostStatus || ""))).slice(0, 5);
        if (!pending.length) return;
        const token = await user.getIdToken();
        await Promise.all(pending.map((item) => fetch(apiBase + "/discord-boosts/orders/" + encodeURIComponent(item.id), {
          headers: { Authorization: "Bearer " + token }, cache: "no-store",
        }).catch(() => null)));
        if (!active) return;
        const refreshed = await fetchAccountOrders(user, 10);
        setOrders(refreshed);
      } catch {
        // Keep the last known order state visible if a status refresh is temporarily unavailable.
      } finally { running = false; }
    };
    void refreshBoostOrders();
    const interval = window.setInterval(() => { void refreshBoostOrders(); }, 20000);
    return () => { active = false; window.clearInterval(interval); };
  }, [user]);

  useEffect(() => {
    if (!user || !apiBase || !paymentReturn) return;
        let active = true;
    let running = false;
    const startedAt = Date.now();
    const refreshPayment = async () => {
      if (running || !active) return;
      running = true;
      try {
        const [token, refreshedOrders] = await Promise.all([user.getIdToken(), fetchAccountOrders(user, 10)]);
        if (!active) return;
        setOrders(refreshedOrders);
        const [vipResponse] = await Promise.all([
          fetch(apiBase + "/vip/me", { headers: { Authorization: "Bearer " + token }, cache: "no-store" }),
        ]);
        const vipData = vipResponse.ok ? await vipResponse.json() : null;
        if (!active) return;
        const entitlement = vipData?.entitlement || null;
        setVipEntitlement(entitlement);
        if (entitlement?.status === "active" && entitlement.expiresAt) {
          setMessage(t("Оплата подтверждена. VIP активирован до ", "Payment confirmed. VIP is active until ") +
            new Date(entitlement.expiresAt).toLocaleString(en ? "en-GB" : "ru-RU") + ".");
          setPaymentReturn(false);
          return;
        }
        const latestVipOrder = refreshedOrders.find((order) => order.product !== "discord_boosts_month1");
        if (latestVipOrder?.status === "paid" && latestVipOrder.vipStatus === "retry_pending") {
          setMessage(t("Платёж подтверждён. Сервер повторяет выдачу VIP; статус обновится автоматически.", "Payment confirmed. The server is retrying VIP delivery; the status will update automatically."));
        } else if (latestVipOrder?.status === "paid" && latestVipOrder.vipStatus === "delivery_review_required") {
          setError(t("Платёж прошёл, но выдача VIP требует проверки поддержки. Обратись в Discord.", "Payment succeeded, but VIP delivery needs support review. Contact us on Discord."));
          setPaymentReturn(false);
          return;
        } else if (latestVipOrder && ["canceled", "expired", "refunded", "chargebacked"].includes(String(latestVipOrder.status))) {
          setError(t("Платёж не завершён. Если деньги списаны, обратись в поддержку и укажи номер заказа.", "Payment was not completed. If you were charged, contact support and include your order ID."));
          setPaymentReturn(false);
          return;
        }
        if (Date.now() - startedAt > 3 * 60 * 1000) {
          setMessage(t("Платёж ещё обрабатывается. Проверь историю заказов позже; повторно оплачивать этот заказ не нужно.", "The payment is still processing. Check your order history later; do not pay for this order again."));
          setPaymentReturn(false);
        }
      } catch {
        // Keep polling while the user is on the return page; temporary API errors are expected.
      } finally {
        running = false;
      }
    };
    void refreshPayment();
    const interval = window.setInterval(() => { void refreshPayment(); }, 5000);
    return () => { active = false; window.clearInterval(interval); };
  }, [user, paymentReturn]);

  async function updatePublicProfileVisibility(visibility: "public" | "private") {
    if (!user || !apiBase) return;
    setPublicProfileVisibilityBusy(true);
    setError("");
    setMessage("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(apiBase + "/me/profile-visibility", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ visibility }),
      });
      if (!response.ok) throw new Error("profile_visibility_update_failed");
      setPublicProfileVisibility(visibility);
      setProfile((current) => ({ ...current, publicProfileVisibility: visibility }));
      setMessage(visibility === "private"
        ? t("Профиль закрыт. Посетители увидят только никнейм, ID, Discord и аватар.", "Your profile is private. Visitors will only see your nickname, ID, Discord and avatar.")
        : t("Профиль открыт. Посетители увидят доступную статистику и игровые статусы.", "Your profile is public. Visitors can see your available statistics and game statuses."));
    } catch {
      setError(t("Не удалось изменить приватность профиля. Попробуй ещё раз.", "Could not update profile privacy. Please try again."));
    } finally {
      setPublicProfileVisibilityBusy(false);
    }
  }

  function updatePublicStatsCategory(category: string, checked: boolean) {
    setPublicStatsCategories((current) => checked
      ? Array.from(new Set([...current, category]))
      : current.filter((item) => item !== category));
    setPublicStatsCategoriesDirty(true);
  }

  async function updatePublicStatsConsent(enabled: boolean, categories = publicStatsCategories) {
    if (!auth?.currentUser || !apiBase) return;
    if (enabled && categories.length === 0) {
      setError(t("Выбери хотя бы одну категорию данных.", "Select at least one data category."));
      return;
    }
    setPublicStatsConsentBusy(true);
    setError("");
    setMessage("");
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch(apiBase + "/me/player-stats/public-consent", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ enabled, dataCategories: categories }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.enabled !== enabled) throw new Error("public_stats_consent_update_failed");
      setPublicStatsConsent(enabled);
      setPublicStatsCategories(Array.isArray(payload.dataCategories) ? payload.dataCategories : categories);
      setPublicStatsCategoriesDirty(false);
      setMessage(enabled
        ? t("Согласие на публикацию статистики сохранено.", "Consent to publish your statistics has been saved.")
        : t("Публичное отображение статистики отключено.", "Public display of your statistics has been disabled."));
    } catch {
      setError(t("Не удалось изменить настройку публичной статистики. Попробуй ещё раз.", "Could not update the public statistics setting. Please try again."));
    } finally {
      setPublicStatsConsentBusy(false);
    }
  }

  const [retryLogin, setRetryLogin] = useState(false);

  function loginWithSteam() {
    if (!apiBase) {
      setError(t("Steam-вход пока не подключён: сервер авторизации ещё не развёрнут.", "Steam sign-in is not connected yet: the authentication server has not been deployed."));
      return;
    }
    setBusy(true);
    setError("");
    setRetryLogin(false);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    const failed = () => {
      setRetryLogin(true);
      setError(t("Сервер авторизации просыпается, нажмите «Повторить» через несколько секунд.", "The authentication server is waking up. Press Retry in a few seconds."));
      setBusy(false);
    };
    fetch(apiBase + "/health", { mode: "no-cors", cache: "no-store", signal: controller.signal })
      .then(() => startSteamSignIn())
      .catch(failed)
      .finally(() => window.clearTimeout(timer));
  }

  async function linkDiscord() {
    const currentUser = auth?.currentUser;
    if (!currentUser || !apiBase) return;
    const sessionSteamId64 = /^steam_(\d{17})$/.exec(currentUser.uid)?.[1] || (/^\d{17}$/.test(profile.steamId || "") ? profile.steamId : "");
    if (!sessionSteamId64) {
      setError(t("В текущей сессии не найден SteamID64. Войди через Steam ещё раз.", "SteamID64 is missing from the current session. Sign in through Steam again."));
      return;
    }
    setBusy(true); setError("");
    try {
      const token = await currentUser.getIdToken();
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
    if (!user || !apiBase) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(apiBase + "/auth/discord/unlink", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      });
      if (!response.ok) throw new Error("discord_unlink_failed");
      setProfile((current) => ({ ...current, discordId: undefined, discordUsername: undefined, discordAvatarUrl: undefined, discordGuildJoinStatus: undefined }));
      setMessage(t("Discord отвязан от аккаунта Rusty.Lub.", "Discord has been unlinked from your Rusty.Lub account."));
    } catch {
      setError(t("Не удалось отвязать Discord. Попробуй ещё раз.", "Could not unlink Discord. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  async function applyPromo() {
    setMessage(""); setError(""); setPromo(null);
    const code = promoInput.trim();
    if (!code) {
      setError(t("Введи промокод.", "Enter a promo code."));
      return;
    }
    try {
      const promoToken = await auth?.currentUser?.getIdToken().catch(() => "");
      const response = await fetch(apiBase + "/promo/check?code=" + encodeURIComponent(code), { cache: "no-store", headers: promoToken ? { Authorization: "Bearer " + promoToken } : {} });
      const data = await response.json().catch(() => ({}));
      if (response.status === 429) throw new Error(t("Слишком много попыток. Подожди минуту.", "Too many attempts. Wait a minute."));
      if (response.status === 503 || data.error === "promo_unavailable") {
        throw new Error(t("Не удалось проверить промокод. Попробуй позже.", "The promo code could not be checked. Please try again later."));
      }
      if (!response.ok || !data.valid) {
        const reasons: Record<string, string> = {
          promo_not_found: t("Такого промокода нет.", "No such promo code."),
          promo_expired: t("Срок действия промокода истёк.", "This promo code has expired."),
          promo_used_up: t("Промокод уже использован максимальное число раз.", "This promo code has been used up."),
          promo_inactive: t("Промокод отключён.", "This promo code is switched off."),
        };
        throw new Error(reasons[data.error] || t("Такого промокода нет.", "No such promo code."));
      }
      setPromo({ code: data.code, price: data.price });
      setMessage(t("Промокод применён. Новая цена: ", "Promo code applied. New price: ") + data.price + " ₽.");
    } catch (cause) {
      setError(cause instanceof TypeError
        ? t("Не удалось связаться с сервером. Попробуй позже.", "Could not reach the server. Please try again later.")
        : cause instanceof Error ? cause.message : t("Не удалось проверить промокод.", "Could not check the promo code."));
    }
  }

  async function purchaseVip() {
    setMessage(""); setError("");
    if (!vipTermsAccepted) {
      setError(t("Перед оформлением нужно принять условия покупки VIP Queue Pass.", "Please accept the VIP Queue Pass purchase terms before checkout."));
      return;
    }
    const currentUser = auth?.currentUser;
    if (currentUser?.uid === "steam_" + OWNER_STEAM_ID64) {
      setBusy(true); setError("");
      try {
        const token = await currentUser.getIdToken();
        const response = await fetch(apiBase + "/admin/orders/test-vip", {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify({
            steamId64: OWNER_STEAM_ID64,
            duration: vipDurationDays === 14 ? "14d" : "10d",
            reason: "Тестовое оформление VIP Queue Pass владельцем сайта",
          }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || typeof payload.orderId !== "string") {
          const errors: Record<string, string> = {
            carbon_bridge_offline: t("Выдача VIP временно недоступна: серверная синхронизация не отвечает.", "VIP delivery is temporarily unavailable because server sync is offline."),
            vip_suspended: t("Выдача VIP заблокирована для этого аккаунта.", "VIP delivery is blocked for this account."),
            vip_already_active: t("У владельца уже активен VIP. Сначала проверь текущий статус.", "The owner already has active VIP. Check the current status first."),
            vip_grant_pending: t("Предыдущая выдача VIP ещё обрабатывается.", "The previous VIP grant is still processing."),
          };
          throw new Error(errors[payload.error] || t("Не удалось создать тестовый заказ.", "Could not create the test order."));
        }
        const successPath = window.location.pathname.startsWith("/en/") ? "/en/store/vip/success" : "/store/vip/success";
        window.location.assign(successPath + "?test=1&orderId=" + encodeURIComponent(payload.orderId));
        return;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : t("Ошибка тестового оформления VIP.", "VIP test checkout failed."));
        setBusy(false);
        return;
      }
    }
    if (!vipConfig?.enabled) {
      setMessage(t("Оплата пока недоступна: мы подключаем платёжную систему. Покупка откроется в ближайшее время, деньги сейчас не списываются.", "Payment is not available yet: we are connecting the payment system. Purchases will open soon, and nothing is charged now."));
      return;
    }
    if (!auth?.currentUser || !apiBase) {
      setMessage(t("Чтобы купить пропуск, сначала войди через Steam: он привяжется к твоему аккаунту.", "Sign in with Steam first, so the pass is tied to your account."));
      return;
    }
    setBusy(true); setError("");
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch(apiBase + "/payments/orders", {
        method: "POST", credentials: "include",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: window.crypto.randomUUID(), termsVersion: "store-terms-2026-12-16-v1", ...(promo ? { promoCode: promo.code } : {}) }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.redirectUrl !== "string") {
        const errors: Record<string, string> = {
          promo_not_found: t("Такого промокода нет.", "No such promo code."),
          promo_expired: t("Срок действия промокода истёк.", "This promo code has expired."),
          promo_used_up: t("Промокод уже использован максимальное число раз.", "This promo code has been used up."),
          promo_inactive: t("Промокод отключён.", "This promo code is switched off."),
          vip_checkout_not_configured: t("Магазин ещё не настроен.", "Store is not configured yet."),
          vip_suspended: t("Покупка временно недоступна для этого аккаунта. Обратись в поддержку.", "Purchases are temporarily unavailable for this account. Contact support."),
          carbon_bridge_offline: t("Серверная синхронизация VIP временно недоступна. Попробуй позже.", "VIP server sync is temporarily unavailable. Please try again later."),
          vip_delivery_pending: t("Предыдущая оплата уже подтверждена. Дождись выдачи VIP — повторно оплачивать не нужно.", "Your previous payment is confirmed. Wait for VIP delivery; do not pay again."),
          payment_already_pending: t("У тебя уже есть незавершённый платёж.", "You already have a pending payment."),
          vip_permanent: t("У тебя уже оформлен постоянный VIP. Продление не требуется.", "You already have permanent VIP. No renewal is needed."),
        };
        throw new Error(errors[payload.error] || t("Не удалось создать платёж.", "Could not create payment."));
      }
      window.location.assign(payload.redirectUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Ошибка создания платежа.", "Payment creation failed."));
      setBusy(false);
    }
  }


  async function loadOrderSupportChat(orderId: string) {
    if (!user || !orderId) return;
    setSupportChatLoading(true);
    try {
      const token = await user.getIdToken();
      const listResponse = await fetch(apiBase + "/me/support/chats?type=order", { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
      if (!listResponse.ok) throw new Error("support_chats_unavailable");
      const listData = await listResponse.json().catch(() => ({}));
      const existing = (Array.isArray(listData.conversations) ? listData.conversations : []).find((item: {order_id?:string}) => item.order_id === orderId);
      if (!existing) { setSupportChatId(""); setSupportChatMessages([]); return; }
      const detailResponse = await fetch(apiBase + "/me/support/chats/" + encodeURIComponent(existing.id), { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
      if (!detailResponse.ok) throw new Error("support_chat_unavailable");
      const detail = await detailResponse.json().catch(() => ({}));
      setSupportChatId(existing.id);
      setSupportChatMessages(Array.isArray(detail.messages) ? detail.messages : []);
    } catch (error) {
      setSupportError(error instanceof Error ? error.message : "support_chat_unavailable");
    } finally { setSupportChatLoading(false); }
  }

  async function sendOrderChatMessage(event: { preventDefault: () => void }, orderId: string) {
    event.preventDefault();
    if (!user || supportMessage.trim().length < 1) return;
    setSupportBusy(true); setSupportError(""); setSupportFeedback("");
    try {
      const token = await user.getIdToken();
      const url = supportChatId
        ? apiBase + "/me/support/chats/" + encodeURIComponent(supportChatId) + "/messages"
        : apiBase + "/me/orders/" + encodeURIComponent(orderId) + "/support-chat";
      const response = await fetch(url, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(supportChatId ? { message: supportMessage.trim() } : { subject: supportSubject.trim() || "Обращение по заказу", message: supportMessage.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "support_message_failed");
      if (data.conversationId) setSupportChatId(data.conversationId);
      setSupportMessage(""); setSupportFeedback(t("Сообщение отправлено.", "Message sent."));
      await loadOrderSupportChat(orderId);
    } catch (error) { setSupportError(error instanceof Error ? error.message : "support_message_failed"); }
    finally { setSupportBusy(false); }
  }

  async function submitOrderSupport(event: { preventDefault: () => void }, orderId = supportOrderId) {
    event.preventDefault();
    if (!user || !orderId || supportSubject.trim().length < 3 || supportMessage.trim().length < 10) return;
    setSupportBusy(true); setSupportError(""); setSupportFeedback("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(apiBase + "/me/orders/" + encodeURIComponent(orderId) + "/support", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ subject: supportSubject.trim(), message: supportMessage.trim() }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errors: Record<string, string> = {
          support_message_required: t("Заполни тему и опиши проблему подробнее.", "Add a subject and describe the issue in more detail."),
          unsupported_order_product: t("Для этого товара обращение недоступно.", "Support requests are not available for this product."),
        };
        throw new Error(errors[payload.error] || t("Не удалось отправить обращение. Попробуй позже.", "Could not send the request. Please try again later."));
      }
      setSupportSubject(""); setSupportMessage("");
      setSupportFeedback(t("Обращение отправлено. Оно прикреплено к заказу — ответ появится здесь же.", "Your request has been sent and attached to the order. The reply will appear here."));
      const refreshed = await fetchAccountOrders(user, 30);
      setOrders(refreshed);
    } catch (cause) {
      setSupportError(cause instanceof Error ? cause.message : t("Не удалось отправить обращение.", "Could not send the request."));
    } finally { setSupportBusy(false); }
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

  if (retryLogin && !busy) {
    return <div className="account-panel">
      <p className="form-message form-error" role="alert">{error}</p>
      <button className="btn btn-steam" type="button" onClick={loginWithSteam}>{t("Повторить", "Retry")}</button>
    </div>;
  }

  if (checking || busy) {
    return <div className="account-panel">
      <p role="status">{busy ? t("Выполняем действие…", "Working…") : t("Проверяем состояние аккаунта…", "Checking account status…")}</p>
      {error && <p className="form-message form-error" role="alert">{error}</p>}
      {error && <button className="btn btn-steam" type="button" onClick={loginWithSteam}>{t("Повторить", "Retry")}</button>}
    </div>;
  }

  if (storeMode) return <div className="store-checkout">
    {user ? <>
      {vipEntitlement?.permanent
        ? <p className="store-checkout-status">{t("У тебя постоянный VIP Queue Pass.", "You have a permanent VIP Queue Pass.")}</p>
        : vipEntitlement?.status === "active" && vipEntitlement.expiresAt
          ? <p className="store-checkout-status">{t("VIP Queue Pass активен до", "VIP Queue Pass active until")} {new Date(vipEntitlement.expiresAt).toLocaleString(en ? "en-GB" : "ru-RU")}. {t(`Новая покупка добавит ${vipDurationDays} дней после этой даты.`, `A new purchase adds ${vipDurationDays} days after this date.`)}</p>
          : vipEntitlement
            ? <p className="store-checkout-status">{t("Статус VIP Queue Pass:", "VIP Queue Pass status:")} {statusLabel(vipEntitlement.status, en)}{vipEntitlement.expiresAt ? " · " + new Date(vipEntitlement.expiresAt).toLocaleString(en ? "en-GB" : "ru-RU") : ""}</p>
            : <p className="store-checkout-copy">{t("Для оформления покупки войди через Steam.", "Sign in through Steam to complete your purchase.")}</p>}
      <div className="store-promo"><input type="text" value={promoInput} onChange={(event) => { setPromoInput(sanitizeInputValue(event.target.value, 'code')); setPromo(null); }} placeholder={t("Промокод", "Promo code")} maxLength={32} aria-label={t("Промокод", "Promo code")} /><button className="btn btn-ghost" type="button" onClick={applyPromo}>{t("Применить", "Apply")}</button></div>
      {!vipEntitlement?.permanent && <label className="store-terms-acceptance"><input type="checkbox" checked={vipTermsAccepted} onChange={(event) => setVipTermsAccepted(event.target.checked)} /><span>{t("Принимаю", "I accept")} <a href="/terms#store" target="_blank" rel="noreferrer">{t("условия покупки VIP Queue Pass", "the VIP Queue Pass purchase terms")}</a>.</span></label>}
      {!vipEntitlement?.permanent && <button className="btn btn-red store-buy-button" type="button" onClick={purchaseVip} disabled={!vipTermsAccepted}>{vipEntitlement?.status === "active" ? t(`ПРОДЛИТЬ НА ${vipDurationDays} ДНЕЙ · `, `RENEW FOR ${vipDurationDays} DAYS · `) : t("ПЕРЕЙТИ К ОПЛАТЕ · ", "PROCEED TO PAYMENT · ")}{promo?.price ?? vipConfig?.price ?? fallbackVipPrice} ₽</button>}
      {!vipEntitlement?.permanent && !vipConfig?.enabled && <p className="account-disclaimer">{t("Оплата временно недоступна. Платёжная система ещё подключается. Деньги не списываются.", "Payment is temporarily unavailable while the payment system is being connected. No money will be charged.")}</p>}
      {orders.length > 0 && <div className="store-order-history"><small>{t("ПОСЛЕДНИЕ ЗАКАЗЫ", "RECENT ORDERS")}</small>{orders.slice(0,3).map((order) => <div className="account-order" key={order.id}><span>#{order.id.slice(0,10)}</span><b>{order.amount != null ? order.amount + " " + (order.currency || "RUB") : "—"}</b><em>{statusLabel(order.status,en)}</em></div>)}</div>}
    </> : <>
      <p className="store-checkout-copy">{t("Войди через Steam, чтобы оформить VIP Queue Pass.", "Sign in through Steam to purchase the VIP Queue Pass.")}</p>
      <div className="store-promo"><input type="text" value={promoInput} onChange={(event) => { setPromoInput(sanitizeInputValue(event.target.value, 'code')); setPromo(null); }} placeholder={t("Промокод", "Promo code")} maxLength={32} aria-label={t("Промокод", "Promo code")} /><button className="btn btn-ghost" type="button" onClick={applyPromo}>{t("Применить", "Apply")}</button></div>
      <label className="store-terms-acceptance"><input type="checkbox" checked={vipTermsAccepted} onChange={(event) => setVipTermsAccepted(event.target.checked)} /><span>{t("Принимаю", "I accept")} <a href="/terms#store" target="_blank" rel="noreferrer">{t("условия покупки VIP Queue Pass", "the VIP Queue Pass purchase terms")}</a>.</span></label>
      <button className="btn btn-red store-buy-button" type="button" onClick={purchaseVip} disabled={!vipTermsAccepted}>{t("ПЕРЕЙТИ К ОПЛАТЕ · ", "PROCEED TO PAYMENT · ")}{promo?.price ?? vipConfig?.price ?? fallbackVipPrice} ₽</button>
      {!vipConfig?.enabled && <p className="account-disclaimer">{t("Оплата временно недоступна. Платёжная система ещё подключается. Деньги не списываются.", "Payment is temporarily unavailable while the payment system is being connected. No money will be charged.")}</p>}
      <button className="btn btn-steam store-buy-button" type="button" onClick={loginWithSteam}>{t("ВОЙТИ ЧЕРЕЗ STEAM", "SIGN IN WITH STEAM")}</button>
    </>}
    {error && <p className="form-message form-error" role="alert">{error}</p>}
    {message && <p className="account-message" role="status">{message}</p>}
  </div>;

  const orderDetailId = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("orderId") || "" : "";
  if (user && orderDetailId) {
    const order = orders.find((item) => item.id === orderDetailId);
    return <section className="account-order-detail">
      <a className="account-order-back" href={en ? "/en/account" : "/account"}>← {t("Назад в профиль", "Back to profile")}</a>
      <small>{t("RUSTY.LUB STORE", "RUSTY.LUB STORE")}</small>
      <h1>{t("Заказ", "Order")} #{orderDetailId.slice(0, 10)}</h1>
      {!order ? <p role="status">{t("Загружаем заказ или он не найден в истории аккаунта.", "Loading order or it was not found in this account's history.")}</p> : <>
        <div className="account-order-detail-grid">
          <div><span>{t("Номер заказа", "Order ID")}</span><strong>{order.id}</strong></div>
          <div><span>{t("Товар", "Product")}</span><strong>{order.product === "discord_boosts_month1" ? "Discord Boosts" : "VIP Queue Pass"}</strong></div>
          <div><span>{t("Сумма", "Amount")}</span><strong>{order.amount != null ? order.amount + " " + (order.currency || "RUB") : "—"}</strong></div>
          <div><span>{t("Статус заказа", "Order status")}</span><strong>{statusLabel(order.status, en)}</strong></div>
          {order.product !== "discord_boosts_month1" && <div><span>{t("Выдача VIP", "VIP delivery")}</span><strong>{statusLabel(order.vipStatus, en)}</strong></div>}
          {order.vipPeriodStartsAt?.toDate && order.vipPeriodEndsAt?.toDate && <div><span>{t("Период VIP", "VIP period")}</span><strong>{order.vipPeriodStartsAt.toDate().toLocaleDateString(en ? "en-GB" : "ru-RU")} — {order.vipPeriodEndsAt.toDate().toLocaleDateString(en ? "en-GB" : "ru-RU")}</strong></div>}
          {order.createdAt?.toDate && <div><span>{t("Дата оформления", "Created")}</span><strong>{order.createdAt.toDate().toLocaleString(en ? "en-GB" : "ru-RU")}</strong></div>}
        </div>
        {order.vipDeliveryError && <p className="form-message form-error">{order.vipDeliveryError}</p>}
        {order.product !== "discord_boosts_month1" && <section className="account-order-detail-support">
          <h2>{t("Чат по заказу", "Order chat")}</h2>
          {supportChatLoading && <p>{t("Загружаем переписку…", "Loading conversation…")}</p>}
          <div className="account-order-detail-replies">{supportChatMessages.map((item) => <div className="account-order-reply" key={item.id}><b>{item.sender_role === "customer" ? t("Вы", "You") : item.sender_role === "owner" ? t("Владелец", "Owner") : t("Администратор", "Administrator")}</b><span>{item.message}</span><time>{new Date(item.created_at).toLocaleString(en ? "en-GB" : "ru-RU")}</time></div>)}</div>
          <form onSubmit={(event) => void sendOrderChatMessage(event, order.id)}>
            {!supportChatId && <label>{t("Тема обращения", "Subject")}<input value={supportSubject} onChange={(event) => setSupportSubject(event.target.value.slice(0, 120))} maxLength={120} placeholder={t("Например: VIP не поступил", "For example: VIP hasn't arrived")} /></label>}
            <label>{t("Сообщение", "Message")}<textarea value={supportMessage} onChange={(event) => setSupportMessage(event.target.value.slice(0, 2000))} rows={4} maxLength={2000} required placeholder={t("Напиши сообщение…", "Write a message…")} /></label>
            {supportError && <p className="form-message form-error" role="alert">{supportError}</p>}
            {supportFeedback && <p className="account-message" role="status">{supportFeedback}</p>}
            <button className="btn btn-red" type="submit" disabled={supportBusy || !supportMessage.trim()}>{supportBusy ? t("ОТПРАВЛЯЕМ…", "SENDING…") : t("ОТПРАВИТЬ", "SEND")}</button>
          </form>
        </section>}
      </>}
    </section>;
  }

  if (user) return <RustoriaProfile
    user={user}
    apiBase={apiBase}
    profile={profile}
    language={language}
    onLogout={logout}
    onLinkDiscord={linkDiscord}
    onUnlinkDiscord={unlinkDiscord}
    discordLinked={!!profile.discordId}
    clan={clanSummary}
    vipActive={vipEntitlement?.status === "active" && (vipEntitlement.permanent === true || (!!vipEntitlement.expiresAt && Date.parse(vipEntitlement.expiresAt) > Date.now()))}
    vipPermanent={vipEntitlement?.permanent === true}
    vipExpiresAt={vipEntitlement?.expiresAt || null}
    profileViewsPanel={<section className="account-activity-log">
      <div className="d-flex align-items-center justify-content-between gap-2"><div><small>{t("ИСТОРИЯ ПРОСМОТРОВ", "PROFILE VIEW HISTORY")}</small><h2>{t("Кто смотрел мой профиль", "Who viewed my profile")}</h2></div><button className="btn btn-outline-secondary" type="button" onClick={() => void refreshProfileViews()} disabled={profileViewsBusy}>{profileViewsBusy ? t("Загрузка…", "Loading…") : t("Обновить", "Refresh")}</button></div>
      {profileViews.length ? profileViews.map((view) => <div className="account-order" key={view.id}><span>{view.viewerDisplayName} {view.viewerPublicId ? "· " + view.viewerPublicId : ""}</span><time>{new Date(view.viewedAt).toLocaleString(en ? "en-GB" : "ru-RU")}</time></div>) : <p>{t("Просмотров пока нет.", "No profile views yet.")}</p>}
    </section>}
    activityLogPanel={<section className="account-activity-log">
      <div className="d-flex align-items-center justify-content-between gap-2"><div><small>{t("ИСТОРИЯ ДЕЙСТВИЙ", "ACTIVITY HISTORY")}</small><h2>{t("Мои логи", "My logs")}</h2></div><button className="btn btn-outline-secondary" type="button" onClick={() => void refreshActivityLog()} disabled={activityLogBusy}>{activityLogBusy ? t("Загрузка…", "Loading…") : t("Обновить", "Refresh")}</button></div>
      {activityLog.length ? activityLog.map((event) => <div className="account-order" key={event.id}><span>{event.message}</span><b className={event.status === "success" ? "badge bg-success-lt" : "badge bg-danger-lt"}>{event.status === "success" ? t("Успешно", "Success") : t("Ошибка", "Error")}</b><time>{new Date(event.timestamp).toLocaleString(en ? "en-GB" : "ru-RU")}</time>{event.details && <small className="account-disclaimer">{event.details}</small>}</div>) : <p>{t("Событий пока нет.", "No events yet.")}</p>}
    </section>}
    settingsPanel={(<section className="account-public-profile-settings">
      <small>{t("ПУБЛИЧНЫЙ ПРОФИЛЬ", "PUBLIC PROFILE")}</small>
      <h2>{t("Приватность профиля", "Profile privacy")}</h2>
      <p>{t("Открытый профиль показывает VIP, клан, статистику и историю игры другим авторизованным игрокам. Закрытый оставляет только никнейм, ID Rusty.Lub, Discord и аватар.", "An open profile shows VIP, clan, statistics and game history to other signed-in players. A private profile only shows your nickname, Rusty.Lub ID, Discord and avatar.")}</p>
      <label className="account-public-stats-choice">
        <input type="checkbox" checked={publicProfileVisibility === "public"} disabled={publicProfileVisibilityBusy} onChange={(event) => void updatePublicProfileVisibility(event.target.checked ? "public" : "private")} />
        <span>{t("Показывать расширенную информацию авторизованным игрокам", "Show expanded details to signed-in players")}</span>
      </label>
      <p className="account-disclaimer">{publicProfileVisibility === "private" ? t("Сейчас профиль закрыт.", "Your profile is currently private.") : t("Сейчас профиль открыт.", "Your profile is currently public.")}</p>
    </section>)}
    ordersPanel={(<section className="account-orders-panel">
        {profile.cmsAccess && <section className="account-admin-entry"><div><small>{t("УПРАВЛЕНИЕ ПРОЕКТОМ", "PROJECT ADMINISTRATION")}</small><h2>{t("Администрирование Rusty.Lub", "Rusty.Lub administration")}</h2><p>{t("Доступ к панели управления сайтом.", "Access the website control panel.")}</p></div><a className="btn btn-red" href="/admin-v2">{t("Войти в админ-панель", "Open admin panel")}</a></section>}
        <section className="account-vip"><small>{t("RUSTY.LUB STORE", "RUSTY.LUB STORE")}</small><h2>VIP QUEUE PASS · {vipDurationDays} {t("ДНЕЙ", "DAYS")}</h2><p>{t("Штатное право пропуска очереди Rust. Без предметов, повышенных рейтов и игровых плагинов. Свободный слот не гарантируется.", "Native Rust queue-skip permission. No items, boosted rates or game plugins. A free slot is not guaranteed.")}</p>{vipEntitlement?.permanent ? <p className="vip-entitlement-status">{t("ПОСТОЯННЫЙ VIP", "PERMANENT VIP")}</p> : vipEntitlement?.status === "active" && vipEntitlement.expiresAt ? <p className="vip-entitlement-status">{t("АКТИВЕН ДО", "ACTIVE UNTIL")} {new Date(vipEntitlement.expiresAt).toLocaleString(en ? "en-GB" : "ru-RU")}. {t(`Продление добавит следующие ${vipDurationDays} дней после окончания текущего срока.`, `Renewal adds the next ${vipDurationDays} days after the current period ends.`)}</p> : vipEntitlement && !["expired", "revoked"].includes(vipEntitlement.status) ? <p className="vip-entitlement-status">{t("СТАТУС ПРОПУСКА", "PASS STATUS")}: {statusLabel(vipEntitlement.status, en)}</p> : null}{vipConfig?.enabled ? (!vipEntitlement?.permanent && <><label className="store-terms-acceptance"><input type="checkbox" checked={vipTermsAccepted} onChange={(event) => setVipTermsAccepted(event.target.checked)} /><span>{t("Принимаю", "I accept")} <a href="/terms#store" target="_blank" rel="noreferrer">{t("условия покупки VIP Queue Pass", "the VIP Queue Pass purchase terms")}</a>.</span></label><button className="btn btn-red" type="button" onClick={purchaseVip} disabled={busy || !vipTermsAccepted}>{vipEntitlement?.status === "active" ? t("ПРОДЛИТЬ НА СЛЕДУЮЩИЙ ПЕРИОД", "RENEW FOR NEXT PERIOD") : t("КУПИТЬ ЗА", "BUY FOR")} {vipConfig.price} {vipConfig.currency}</button></>) : <p className="account-disclaimer">{t("Покупка пока недоступна.", "Checkout is not available yet.")}</p>}</section>
        <section className="account-orders"><small>{t("ИСТОРИЯ ЗАКАЗОВ", "ORDER HISTORY")}</small>{orders.length ? orders.map((order) => <div className="account-order" id={"order-" + order.id} key={order.id}><span>#{order.id.slice(0, 10)}{order.product === "discord_boosts_month1" ? " · Discord Boosts" : ""}</span><b>{order.product === "discord_boosts_month1" ? (order.boostAmount || "—") + " " + t("бустов", "boosts") + " · " + (order.amount ?? "—") + " ₽" : order.amount != null ? order.amount + " " + (order.currency || "RUB") : "—"}</b><em>{statusLabel(order.product === "discord_boosts_month1" ? (order.boostStatus || order.status) : order.status, en)}</em>{order.customerReplies?.map((reply, index) => <div className="account-order-reply" key={index}><b>{reply.role === "customer" ? t("Ваше обращение", "Your request") : t("Ответ Rusty.Lub", "Reply from Rusty.Lub")}</b><span>{reply.message}</span>{reply.createdAt?.toDate && <time>{reply.createdAt.toDate().toLocaleString(en ? "en-GB" : "ru-RU")}</time>}</div>)}{order.product !== "discord_boosts_month1" && order.vipStatus && <time>{t("Выдача VIP", "VIP delivery")}: {statusLabel(order.vipStatus, en)}</time>}{order.product === "discord_boosts_month1" && order.boostProgress != null && <time>{t("Прогресс", "Progress")}: {order.boostProgress}</time>}{order.vipPeriodStartsAt?.toDate && order.vipPeriodEndsAt?.toDate && <time>{t("Период", "Period")}: {order.vipPeriodStartsAt.toDate().toLocaleDateString(en ? "en-GB" : "ru-RU")} — {order.vipPeriodEndsAt.toDate().toLocaleDateString(en ? "en-GB" : "ru-RU")}</time>}{order.createdAt?.toDate && <time>{order.createdAt.toDate().toLocaleDateString(en ? "en-GB" : "ru-RU")}</time>}<a className="account-order-open" href={(en ? "/en/account" : "/account") + "?orderId=" + encodeURIComponent(order.id)}>{t("Открыть заказ", "Open order")}</a></div>) : <p>{t("Заказов пока нет.", "No orders yet.")}</p>}</section>
        <section className="account-order-support" id="user-support-chat">
          <small>{t("ПОДДЕРЖКА", "SUPPORT")}</small>
          <h3>{t("Обращение в Rusty.Lub", "Contact Rusty.Lub")}</h3>
          <div className="account-order-detail-replies">{userChatMessages.map((item)=><div className="account-order-reply" key={item.id}><b>{item.sender_role==="customer"?t("Вы", "You"):item.sender_role==="owner"?t("Владелец","Owner"):t("Администратор","Administrator")}</b><span>{item.message}</span><time>{new Date(item.created_at).toLocaleString(en?"en-GB":"ru-RU")}</time></div>)}</div>
          <form onSubmit={sendGeneralSupportMessage}>
            {!userChatId && <label>{t("Тема обращения","Subject")}<input value={supportSubject} onChange={(event)=>setSupportSubject(event.target.value.slice(0,120))} maxLength={120} placeholder={t("О чём хотите сообщить?","What do you need help with?")}/></label>}
            <label>{t("Сообщение","Message")}<textarea value={supportMessage} onChange={(event)=>setSupportMessage(event.target.value.slice(0,2000))} rows={4} maxLength={2000} required placeholder={t("Напиши сообщение…","Write a message…")}/></label>
            {supportError && <p className="form-message form-error" role="alert">{supportError}</p>}
            {supportFeedback && <p className="account-message" role="status">{supportFeedback}</p>}
            <button className="btn btn-red" type="submit" disabled={supportBusy||!supportMessage.trim()}>{supportBusy?t("ОТПРАВЛЯЕМ…","SENDING…"):t("ОТПРАВИТЬ","SEND")}</button>
          </form>
        </section>
<section className="account-public-stats">
          <small>{t("ПУБЛИЧНЫЙ РЕЙТИНГ", "PUBLIC LEADERBOARD")}</small>
          {publicStatsConsent === null && <p className="account-disclaimer">{t("Загружаем настройку публикации…", "Loading publication setting…")}</p>}
          <p>{t(
            "Отдельное согласие на публикацию. Выбери отдельно, какие именно сведения показывать: игровой ник, ссылку на Steam, убийства, смерти, K/D, время в игре, собранные ресурсы и PvP-убийства. Разрешённые сведения используются только для рейтинга Rusty.Lub и не передаются проектом третьим лицам для других целей. Согласие добровольное и может быть отозвано здесь в любой момент.",
            "Separate consent for publication. Choose exactly which data to show: in-game name, Steam link, kills, deaths, K/D, playtime, gathered resources and PvP kills. Permitted data is used only for the Rusty.Lub leaderboard and is not transferred by the project to third parties for other purposes. Consent is voluntary and can be withdrawn here at any time."
          )}</p>
          <div className="account-public-stats-categories">
            <label><input type="checkbox" checked={publicStatsCategories.includes("displayName")} disabled={publicStatsConsent === null || publicStatsConsentBusy} onChange={(event) => updatePublicStatsCategory("displayName", event.target.checked)} /><span>{t("Игровой ник", "In-game name")}</span></label>
            <label><input type="checkbox" checked={publicStatsCategories.includes("steamProfileLink")} disabled={publicStatsConsent === null || publicStatsConsentBusy} onChange={(event) => updatePublicStatsCategory("steamProfileLink", event.target.checked)} /><span>{t("Ссылка на профиль Steam (SteamID64)", "Steam profile link (SteamID64)")}</span></label>
            <label><input type="checkbox" checked={publicStatsCategories.includes("kills")} disabled={publicStatsConsent === null || publicStatsConsentBusy} onChange={(event) => updatePublicStatsCategory("kills", event.target.checked)} /><span>{t("Количество убийств", "Kill count")}</span></label>
            <label><input type="checkbox" checked={publicStatsCategories.includes("deaths")} disabled={publicStatsConsent === null || publicStatsConsentBusy} onChange={(event) => updatePublicStatsCategory("deaths", event.target.checked)} /><span>{t("Количество смертей", "Death count")}</span></label>
            <label><input type="checkbox" checked={publicStatsCategories.includes("kd")} disabled={publicStatsConsent === null || publicStatsConsentBusy} onChange={(event) => updatePublicStatsCategory("kd", event.target.checked)} /><span>{t("Соотношение K/D", "K/D ratio")}</span></label>
            <label><input type="checkbox" checked={publicStatsCategories.includes("playtimeSeconds")} disabled={publicStatsConsent === null || publicStatsConsentBusy} onChange={(event) => updatePublicStatsCategory("playtimeSeconds", event.target.checked)} /><span>{t("Время в игре", "Playtime")}</span></label>
            <label><input type="checkbox" checked={publicStatsCategories.includes("resourcesGathered")} disabled={publicStatsConsent === null || publicStatsConsentBusy} onChange={(event) => updatePublicStatsCategory("resourcesGathered", event.target.checked)} /><span>{t("Количество собранных ресурсов", "Gathered resource count")}</span></label>
            <label><input type="checkbox" checked={publicStatsCategories.includes("pvpKills")} disabled={publicStatsConsent === null || publicStatsConsentBusy} onChange={(event) => updatePublicStatsCategory("pvpKills", event.target.checked)} /><span>{t("PvP-убийства", "PvP kills")}</span></label>
          </div>
          {publicStatsConsent === true && publicStatsCategoriesDirty && <button className="btn" type="button" disabled={publicStatsConsentBusy} onClick={() => void updatePublicStatsConsent(true, publicStatsCategories)}>{t("СОХРАНИТЬ ВЫБОР", "SAVE SELECTION")}</button>}
          <label className="account-public-stats-choice">
            <input
              type="checkbox"
              checked={publicStatsConsent === true}
              disabled={publicStatsConsent === null || publicStatsConsentBusy}
              onChange={(event) => void updatePublicStatsConsent(event.target.checked, publicStatsCategories)}
            />
            <span>{t("Разрешаю публикацию выбранных категорий в публичном рейтинге Rusty.Lub.", "I agree to publish the selected categories in the Rusty.Lub public leaderboard.")}</span>
          </label>
          <p className="account-disclaimer">{t("Получатель — все посетители сайта. Публикуются только отмеченные категории; дополнительные ограничения можно направить на почту из Политики конфиденциальности. Согласие не требуется для игры или использования аккаунта.", "Recipient: all website visitors. Only checked categories are published; additional restrictions can be sent to the contact email in the Privacy Policy. Consent is not required to play or use your account.")}</p>
          {error && <p className="form-message form-error" role="alert">{error}</p>}
          {message && <p className="account-message" role="status">{message}</p>}
        </section>
      </section>)}
  />;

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
