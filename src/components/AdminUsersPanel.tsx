import { useCallback, useEffect, useState } from "react";
import type { User } from "firebase/auth";

type AdminUserRow = {
  steamId64: string;
  nickname: string;
  registeredAt: string | null;
  lastAuthorizedAt: string | null;
  vipGrant?: { status: string; expiresAt: string; durationDays: number };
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

  async function grantVip(row: AdminUserRow) {
    const prompt = en
      ? `Grant a 10-day VIP Queue Pass to ${row.nickname} (SteamID64: ${row.steamId64})? The pass will be added to any remaining VIP time.`
      : `Выдать ${row.nickname} VIP Queue Pass на 10 дней? Новый срок добавится к оставшемуся времени. SteamID64: ${row.steamId64}`;
    if (!window.confirm(prompt)) return;

    setGrantingSteamId(row.steamId64);
    setError("");
    setNotice("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(apiBase + "/admin/users/" + encodeURIComponent(row.steamId64) + "/vip-grant", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errors: Record<string, [string, string]> = {
          unauthorized: ["Сессия истекла. Войди снова.", "Your session expired. Sign in again."],
          user_not_found: ["Пользователь не найден.", "User was not found."],
          carbon_bridge_offline: ["Плагин на сервере не подключён. VIP не выдан.", "The server plugin is offline. VIP was not granted."],
          vip_suspended: ["Для этого аккаунта выдача VIP приостановлена.", "VIP grants are suspended for this account."],
          admin_vip_grant_failed: ["Не удалось создать заявку на VIP.", "Could not create the VIP grant."],
        };
        throw new Error(errors[payload.error]?.[en ? 1 : 0] || (response.status === 403
          ? (en ? "Access denied." : "Доступ запрещён.")
          : (en ? "Could not grant VIP." : "Не удалось выдать VIP.")));
      }
      const expiresAt = typeof payload.expiresAt === "string" ? payload.expiresAt : "";
      const durationDays = Number(payload.durationDays) || 10;
      setRows((current) => current.map((item) => item.steamId64 === row.steamId64
        ? { ...item, vipGrant: { status: "grant_pending", expiresAt, durationDays } }
        : item));
      setNotice(en
        ? `VIP grant queued for ${row.nickname}. The hosting plugin will apply it; the site will show it as active only after confirmation.`
        : `Заявка на VIP для ${row.nickname} отправлена. Плагин на хостинге применит пропуск; активным он станет после подтверждения сервера.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (en ? "Request failed." : "Ошибка запроса."));
    } finally {
      setGrantingSteamId(null);
    }
  }

  const date = (value: string | null) => value
    ? new Date(value).toLocaleString(en ? "en-GB" : "ru-RU", {
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      })
    : "—";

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
            <th>Steam ID</th>
            <th>{en ? "Registered" : "Дата регистрации"}</th>
            <th>{en ? "Last authorization" : "Последняя авторизация"}</th>
            <th>VIP Queue Pass</th>
          </tr></thead>
          <tbody>{rows.map((row) => <tr key={row.steamId64}>
            <td data-label={en ? "Nickname" : "Никнейм"}>{row.nickname || "Steam Player"}</td>
            <td data-label="Steam ID"><a href={"https://steamcommunity.com/profiles/" + encodeURIComponent(row.steamId64)} target="_blank" rel="noreferrer">{row.steamId64}</a></td>
            <td data-label={en ? "Registered" : "Дата регистрации"}>{date(row.registeredAt)}</td>
            <td data-label={en ? "Last authorization" : "Последняя авторизация"}>{date(row.lastAuthorizedAt)}</td>
            <td data-label="VIP Queue Pass">
              {row.vipGrant && <span className="admin-users-vip-status">
                {en ? "Delivery pending" : "Ожидает выдачи"}
                {row.vipGrant.expiresAt && <small>{en ? "Until " : "До "}{date(row.vipGrant.expiresAt)}</small>}
              </span>}
              <button className="btn btn-red admin-users-grant" type="button"
                disabled={grantingSteamId !== null}
                onClick={() => void grantVip(row)}>
                {grantingSteamId === row.steamId64
                  ? (en ? "Sending…" : "Отправка…")
                  : (en ? "Grant VIP · 10 days" : "Выдать VIP · 10 дней")}
              </button>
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
