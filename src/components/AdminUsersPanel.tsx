import { useCallback, useEffect, useState } from "react";
import type { User } from "firebase/auth";

type AdminUserRow = {
  steamId64: string;
  nickname: string;
  registeredAt: string | null;
  lastAuthorizedAt: string | null;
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
  const [error, setError] = useState("");

  const load = useCallback(async (nextCursor: string | null, append: boolean) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError("");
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
        <p>{en ? "Account registration and most recent Steam authorization. IP addresses are not collected or displayed." : "Дата регистрации и последнее подтверждённое подключение через Steam. IP-адреса не собираются и не отображаются."}</p>
      </div>
      <span className="admin-users-count">{rows.length}{cursor ? "+" : ""}</span>
    </div>

    {error && <div className="admin-users-error" role="alert">{error}</div>}
    {loading ? <p className="admin-users-empty" role="status">{en ? "Loading users…" : "Загружаем пользователей…"}</p> :
      rows.length === 0 ? <p className="admin-users-empty">{en ? "No registered users found." : "Зарегистрированных пользователей пока нет."}</p> :
      <div className="admin-users-table-wrap">
        <table className="admin-users-table">
          <thead><tr>
            <th>{en ? "Nickname" : "Никнейм"}</th>
            <th>Steam ID</th>
            <th>{en ? "Registered" : "Дата регистрации"}</th>
            <th>{en ? "Last authorization" : "Последняя авторизация"}</th>
          </tr></thead>
          <tbody>{rows.map((row) => <tr key={row.steamId64}>
            <td data-label={en ? "Nickname" : "Никнейм"}>{row.nickname || "Steam Player"}</td>
            <td data-label="Steam ID"><a href={"https://steamcommunity.com/profiles/" + encodeURIComponent(row.steamId64)} target="_blank" rel="noreferrer">{row.steamId64}</a></td>
            <td data-label={en ? "Registered" : "Дата регистрации"}>{date(row.registeredAt)}</td>
            <td data-label={en ? "Last authorization" : "Последняя авторизация"}>{date(row.lastAuthorizedAt)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    {cursor && !loading && <button className="btn admin-users-more" type="button" disabled={loadingMore} onClick={() => void load(cursor, true)}>
      {loadingMore ? (en ? "Loading…" : "Загрузка…") : (en ? "Load more" : "Загрузить ещё")}
    </button>}
    {!loading && <button className="admin-users-refresh" type="button" onClick={() => void load(null, false)}>{en ? "Refresh list" : "Обновить список"}</button>}
  </section>;
}
