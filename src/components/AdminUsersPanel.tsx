import { useCallback, useEffect, useState } from "react";
import type { User } from "../lib/auth";

const VIP_SALE_END_AT = "2027-02-01T00:00:00+03:00";
const VIP_GRANT_DAYS = Date.now() < Date.parse(VIP_SALE_END_AT) ? 14 : 10;

type AdminUserRow = {
  steamId64: string;
  nickname: string;
  registeredAt: string | null;
  lastAuthorizedAt: string | null;
  vipStatus: string | null;
  vipExpiresAt: string | null;
  vipPermanent?: boolean;
  vipProcessingUntil?: string | null;
  vipDeliveryError?: string | null;
};

export default function AdminUsersPanel({ user, apiBase, language }: {
  user: User;
  apiBase: string;
  language: "ru" | "en";
}) {
  const en = language === "en";
  const [rows, setRows] = useState<AdminUserRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [grantingSteamId, setGrantingSteamId] = useState<string | null>(null);
  const [testOrderSteamId, setTestOrderSteamId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (nextCursor: string | null, append: boolean) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError("");
    setNotice("");
    try {
      const token = await user.getIdToken();
      const url = new URL(apiBase + "/admin/users");
      if (nextCursor) url.searchParams.set("cursor", nextCursor);
      const response = await fetch(url.toString(), {
        headers: { Authorization: "Bearer " + token },
        cache: "no-store",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 403) throw new Error(en ? "Access denied." : "Доступ запрещён.");
        throw new Error(en ? "Could not load the user list." : "Не удалось загрузить список пользователей.");
      }
      const page = Array.isArray(payload.users) ? payload.users as AdminUserRow[] : [];
      setRows((current) => append ? [...current, ...page] : page);
      setCursor(typeof payload.nextCursor === "string" ? payload.nextCursor : null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (en ? "Request failed." : "Ошибка запроса."));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [apiBase, en, user]);

  useEffect(() => { void load(null, false); }, [load]);

  async function grantVip(row: AdminUserRow, duration: "10d" | "14d" | "permanent") {
    const reason = window.prompt(en ? "Reason for granting VIP (required):" : "Причина выдачи VIP (обязательно):")?.trim() || "";
    if (reason.length < 3) {
      setError(en ? "Enter a reason of at least 3 characters." : "Укажи причину не короче 3 символов.");
      return;
    }
    const durationLabel = duration === "permanent" ? (en ? "permanently" : "навсегда") : (en ? `for ${VIP_GRANT_DAYS} days` : `на ${VIP_GRANT_DAYS} дней`);
    if (!window.confirm(en
      ? `Grant VIP ${durationLabel} to ${row.nickname} (SteamID64: ${row.steamId64})? Reason: ${reason}`
      : `Выдать VIP ${row.nickname} ${durationLabel}? SteamID64: ${row.steamId64}. Причина: ${reason}`)) return;

    setGrantingSteamId(row.steamId64); setError(""); setNotice("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(apiBase + "/admin/users/" + encodeURIComponent(row.steamId64) + "/vip-grant", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ duration, reason }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errors: Record<string, [string, string]> = {
          unauthorized: ["Сессия истекла. Войди снова.", "Your session expired. Sign in again."],
          user_not_found: ["Пользователь не найден.", "User was not found."],
          carbon_bridge_offline: ["Плагин на сервере не подключён. VIP не выдан.", "The server plugin is offline. VIP was not granted."],
          vip_suspended: ["Для этого аккаунта выдача VIP приостановлена.", "VIP grants are suspended for this account."],
          vip_grant_pending: ["Выдача уже обрабатывается. Не отправляй повторный запрос.", "A VIP grant is already processing. Do not submit it again."],
          vip_already_active: ["У пользователя уже активен VIP.", "This user already has an active VIP."],
          vip_already_permanent: ["У пользователя уже постоянный VIP.", "This user already has permanent VIP."],
          invalid_duration: ["Выбран неверный срок VIP.", "Invalid VIP duration."],
          reason_required: ["Укажи причину выдачи VIP.", "A grant reason is required."],
        };
        throw new Error(errors[payload.error]?.[en ? 1 : 0] || (en ? "Could not grant VIP." : "Не удалось выдать VIP."));
      }
      setRows((current) => current.map((item) => item.steamId64 === row.steamId64
        ? { ...item, vipStatus: "grant_pending", vipExpiresAt: payload.expiresAt || null, vipPermanent: payload.permanent === true }
        : item));
      setNotice(en
        ? `VIP grant request sent for ${row.nickname} (${durationLabel}). It will be logged after Carbon confirms delivery.`
        : `Заявка на выдачу VIP для ${row.nickname} отправлена (${durationLabel}). Запись в Discord появится после подтверждения Carbon.`);
      await load(null, false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (en ? "Request failed." : "Ошибка запроса."));
    } finally { setGrantingSteamId(null); }
  }

  async function revokeVip(row: AdminUserRow) {
    const enteredReason = window.prompt(en ? "Reason for removing VIP (required):" : "Причина снятия VIP (обязательно):");
    if (enteredReason === null) return;
    const reason = enteredReason.trim();
    if (reason.length < 3) {
      setError(en ? "Enter a reason of at least 3 characters." : "Укажи причину не короче 3 символов.");
      return;
    }
    if (!window.confirm(en
      ? `Remove VIP from ${row.nickname} (SteamID64: ${row.steamId64})? Reason: ${reason}`
      : `Снять VIP у ${row.nickname} (SteamID64: ${row.steamId64})? Причина: ${reason}`)) return;
    setGrantingSteamId(row.steamId64); setError(""); setNotice("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(apiBase + "/admin/users/" + encodeURIComponent(row.steamId64) + "/vip-revoke", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errors: Record<string, [string, string]> = {
          unauthorized: ["Сессия истекла. Войди снова.", "Your session expired. Sign in again."],
          user_not_found: ["Пользователь не найден.", "User was not found."],
          carbon_bridge_offline: ["Плагин Carbon не подключён. VIP пока не снят.", "The Carbon plugin is offline. VIP was not removed."],
          vip_not_active: ["У пользователя нет активного VIP.", "This user has no active VIP."],
          reason_required: ["Укажи причину не короче 3 символов.", "Enter a reason of at least 3 characters."],
        };
        throw new Error(errors[payload.error]?.[en ? 1 : 0] || (en ? "Could not remove VIP." : "Не удалось снять VIP."));
      }
      setRows((current) => current.map((item) => item.steamId64 === row.steamId64
        ? { ...item, vipStatus: "revoke_pending" }
        : item));
      setNotice(en
        ? `VIP removal queued for ${row.nickname} (${Number(payload.affected) || 1} entitlement record(s)). Waiting for Carbon confirmation.`
        : `Снятие VIP у ${row.nickname} поставлено в очередь. Записей: ${Number(payload.affected) || 1}. Ожидается подтверждение Carbon.`);
      await load(null, false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (en ? "Request failed." : "Ошибка запроса."));
    } finally { setGrantingSteamId(null); }
  }

  async function createTestOrder(row: AdminUserRow) {
    const prompt = en
      ? `Create a simulated paid VIP order for ${row.nickname}? No real payment will be charged.`
      : `Создать тестовый заказ VIP для ${row.nickname}? Реального списания денег не будет.`;
    const reason = window.prompt(en ? "Reason for this test VIP grant (required):" : "Причина тестовой выдачи VIP (обязательно):")?.trim() || "";
    if (reason.length < 3) { setError(en ? "Enter a reason of at least 3 characters." : "Укажи причину не короче 3 символов."); return; }
    if (!window.confirm(prompt + (en ? "\\nReason: " : "\\nПричина: ") + reason)) return;
    setTestOrderSteamId(row.steamId64); setError(""); setNotice("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(apiBase + "/admin/orders/test-vip", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ steamId64: row.steamId64, reason }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error === "vip_suspended"
        ? (en ? "VIP is suspended for this account." : "Для аккаунта приостановлена выдача VIP.")
        : (en ? "Could not create the test order." : "Не удалось создать тестовый заказ."));
      setNotice(en
        ? `Test order #${String(payload.orderId).slice(0, 10)} created as paid. VIP delivery is pending until Carbon confirms it.`
        : `Тестовый заказ #${String(payload.orderId).slice(0, 10)} создан со статусом «Оплачено». Выдача VIP ожидает подтверждения Carbon.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (en ? "Request failed." : "Ошибка запроса."));
    } finally { setTestOrderSteamId(null); }
  }

  const date = (value: string | null) => value
    ? new Date(value).toLocaleString(en ? "en-GB" : "ru-RU", {
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      })
    : "—";

  const vipStatusLabel = (status: string | null) => {
    if (!status) return en ? "No active pass" : "Нет активного пропуска";
    const labels: Record<string, [string, string]> = {
      active: ["Активен", "Active"],
      grant_pending: ["Ожидает выдачи", "Delivery pending"],
      revoke_pending: ["Ожидает снятия", "Revocation pending"],
      suspended: ["Приостановлен", "Suspended"],
      expired: ["Истёк", "Expired"],
      revoked: ["Отозван", "Revoked"],
    };
    const pair = labels[status];
    return pair ? pair[en ? 1 : 0] : status;
  };

  return <section className="admin-users-panel">
    <div className="admin-users-heading">
      <div>
        <small>{en ? "PRIVATE ADMIN AREA" : "ЗАКРЫТЫЙ РАЗДЕЛ ВЛАДЕЛЬЦА"}</small>
        <h2>{en ? "Registered users" : "Зарегистрированные пользователи"}</h2>
        <p>{en ? "Account registration, last Steam authorization and manual VIP Queue Pass grants." : "Дата регистрации, последнее подтверждённое подключение через Steam и ручная выдача VIP Queue Pass."}</p>
      </div>
      <span className="admin-users-count">{rows.length}{cursor ? "+" : ""}</span>
    </div>

    {error && <div className="admin-users-error" role="alert">{error}</div>}
    {notice && <div className="admin-users-notice" role="status">{notice}</div>}
    {loading ? <p className="admin-users-empty" role="status">{en ? "Loading users…" : "Загружаем пользователей…"}</p> :
      rows.length === 0 ? <p className="admin-users-empty">{en ? "No registered users found." : "Зарегистрированных пользователей пока нет."}</p> :
      <div className="admin-users-table-wrap">
        <table className="admin-users-table">
          <thead><tr>
            <th>{en ? "Nickname" : "Никнейм"}</th>
            <th>{en ? "VIP management" : "Управление VIP"}</th>
            <th>VIP Queue Pass</th>
            <th>Steam ID</th>
            <th>{en ? "Registered" : "Дата регистрации"}</th>
            <th>{en ? "Last authorization" : "Последняя авторизация"}</th>
          </tr></thead>
          <tbody>{rows.map((row) => <tr key={row.steamId64}>
            <td data-label={en ? "Nickname" : "Никнейм"}>{row.nickname || "Steam Player"}</td>
            <td data-label="Steam ID"><a href={"https://steamcommunity.com/profiles/" + encodeURIComponent(row.steamId64)} target="_blank" rel="noreferrer">{row.steamId64}</a></td>
            <td data-label={en ? "Registered" : "Дата регистрации"}>{date(row.registeredAt)}</td>
            <td data-label={en ? "Last authorization" : "Последняя авторизация"}>{date(row.lastAuthorizedAt)}</td>
            <td data-label={en ? "VIP management" : "Управление VIP"} className="admin-users-actions">
              {(() => {
                const leaseActive = Boolean(row.vipProcessingUntil && Date.parse(row.vipProcessingUntil) > Date.now());
                const pending = row.vipStatus === "grant_pending" || row.vipStatus === "revoke_pending";
                const vipActive = row.vipStatus === "revoke_pending" || (row.vipStatus === "active" &&
                  (row.vipPermanent === true || (Boolean(row.vipExpiresAt) && Date.parse(row.vipExpiresAt || "") > Date.now())));
                const grantDisabled = grantingSteamId !== null || (pending && leaseActive);
                const timedVipActive = row.vipStatus === "active" && row.vipPermanent !== true && Boolean(row.vipExpiresAt) && Date.parse(row.vipExpiresAt || "") > Date.now();
                const grantText = pending
                  ? (leaseActive ? (en ? "VIP operation in progress…" : "Операция с VIP выполняется…") : (en ? "Retry VIP delivery" : "Повторить выдачу VIP"))
                  : null;
                return <>
                  {vipActive && <button className="btn admin-users-grant admin-users-revoke" type="button"
                      disabled={grantingSteamId !== null || row.vipStatus === "revoke_pending"}
                      onClick={() => void revokeVip(row)}>
                      {row.vipStatus === "revoke_pending"
                        ? (en ? "VIP removal in progress…" : "Снятие VIP выполняется…")
                        : grantingSteamId === row.steamId64 ? (en ? "Sending…" : "Отправка…") : (en ? "Remove VIP" : "Снять VIP")}
                    </button>}
                  {(!vipActive || timedVipActive) && <button className="btn admin-users-grant" type="button" disabled={grantDisabled || vipActive}
                    onClick={() => void grantVip(row, VIP_GRANT_DAYS === 14 ? "14d" : "10d")}>
                    {grantingSteamId === row.steamId64 ? (en ? "Sending…" : "Отправка…") : (grantText || (en ? `Grant VIP · ${VIP_GRANT_DAYS} days` : `Выдать VIP · ${VIP_GRANT_DAYS} дней`))}
                  </button>}
                  {(!row.vipPermanent && (!vipActive || timedVipActive)) && <button className="btn admin-users-grant" type="button" disabled={grantDisabled}
                    onClick={() => void grantVip(row, "permanent")}>
                    {grantText || (en ? "Upgrade to permanent" : "Увеличить до навсегда")}
                  </button>}
                  <a className="btn admin-users-grant" href={"https://steamcommunity.com/profiles/" + encodeURIComponent(row.steamId64)} target="_blank" rel="noreferrer">{en ? "Profile" : "Профиль"}</a>
                </>;
              })()}
              {!(row.vipStatus === "revoke_pending" || (row.vipStatus === "active" &&
                (row.vipPermanent === true || (row.vipExpiresAt !== null && row.vipExpiresAt !== undefined && Date.parse(row.vipExpiresAt || "") > Date.now())))) && <>
                <button className="btn admin-users-grant" type="button"
                  disabled={testOrderSteamId !== null}
                  onClick={() => void createTestOrder(row)}>
                  {testOrderSteamId === row.steamId64
                    ? (en ? "Creating test order…" : "Создание заказа…")
                    : (en ? "Create test VIP order" : "Тестовый заказ VIP · 10 дней")}
                </button>
              </>}
            </td>
            <td data-label="VIP Queue Pass">
              <span className={"admin-users-vip-status" + (row.vipStatus === "active" ? " is-active" : "")}>
                {vipStatusLabel(row.vipStatus)}
                {row.vipPermanent ? <small>{en ? "Permanent" : "Навсегда"}</small> : row.vipExpiresAt && <small>{en ? "Until " : "До "}{date(row.vipExpiresAt)}</small>}
                {row.vipDeliveryError && <small className="admin-users-vip-error">{(en ? "Delivery error: " : "Ошибка выдачи: ") + row.vipDeliveryError}</small>}
                {row.vipStatus === "grant_pending" && row.vipProcessingUntil && <small>{(en ? "Retry after: " : "Повтор после: ") + date(row.vipProcessingUntil)}</small>}
              </span>
            </td>

          </tr>)}</tbody>
        </table>
      </div>}
    {cursor && !loading && <button className="btn admin-users-more" type="button" disabled={loadingMore} onClick={() => void load(cursor, true)}>
      {loadingMore ? (en ? "Loading…" : "Загрузка…") : (en ? "Load more" : "Загрузить ещё")}
    </button>}
    {!loading && <button className="admin-users-refresh" type="button" onClick={() => void load(null, false)}>{en ? "Refresh list" : "Обновить список"}</button>}
  </section>;
}
