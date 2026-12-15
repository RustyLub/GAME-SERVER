import { useEffect, useMemo, useState, type FormEvent } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "../lib/firebase";
import "./admin.css";

type AdminPage = "dashboard" | "server" | "wipes" | "store" | "clans" | "tickets" | "rules";
type ServerData = {
  id: string; name: string; address: string; port: number; mode: string;
  mapType: string; teamLimit: number; slots: number; region: string;
  battleMetricsId: string; rustMapsUrl: string; rustMapsImageUrl: string; enabled: boolean;
};
type Wipe = {
  id: string; serverId: string; type: "global" | "map";
  scheduledAt: number; status: "scheduled" | "completed" | "postponed"; isNext?: boolean;
};
type DashboardData = {
  server: ServerData;
  serverStatus: { online?: boolean | null; players?: number; maxPlayers?: number; available?: boolean };
  battleMetrics: { online: number; maxPlayers: number; status: string } | null;
  nextWipe: Wipe | null;
};

const API_BASE = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");
const NAV: { id: AdminPage; label: string; icon: string; group: string }[] = [
  { id: "dashboard", label: "Дашборд", icon: "▦", group: "ОБЗОР" },
  { id: "server", label: "Сервер", icon: "◈", group: "УПРАВЛЕНИЕ" },
  { id: "wipes", label: "Вайпы", icon: "◷", group: "УПРАВЛЕНИЕ" },
  { id: "store", label: "Магазин", icon: "◇", group: "СООБЩЕСТВО" },
  { id: "clans", label: "Кланы", icon: "♧", group: "СООБЩЕСТВО" },
  { id: "tickets", label: "Тикеты", icon: "▤", group: "СООБЩЕСТВО" },
  { id: "rules", label: "Правила", icon: "≡", group: "КОНТЕНТ" },
];
const STATUS: Record<Wipe["status"], string> = {
  scheduled: "Запланирован", completed: "Проведен", postponed: "Перенесен",
};

function moscowFields(timestamp: number) {
  const date = new Date(timestamp);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const value = (type: string) => parts.find(part => part.type === type)?.value || "";
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date);
  return { date: `${value("year")}-${value("month")}-${value("day")}`, time };
}
function todayMoscow() { return moscowFields(Date.now()); }
function formatDate(timestamp: number) {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow", dateStyle: "medium", timeStyle: "short",
  }).format(timestamp);
}
function Stat({ label, value, note }: { label: string; value: string | number; note: string }) {
  return <article className="cms-stat"><span>{label}</span><strong>{value}</strong><small>{note}</small></article>;
}

export default function AdminApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!auth);
  const [clock, setClock] = useState(Date.now());
  const [page, setPage] = useState<AdminPage>("dashboard");
  const [language, setLanguage] = useState<"RU" | "EN">("RU");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [server, setServer] = useState<ServerData | null>(null);
  const [wipes, setWipes] = useState<Wipe[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [denied, setDenied] = useState(false);
  const [toast, setToast] = useState("");
  const [wipeModal, setWipeModal] = useState(false);
  const [editingWipe, setEditingWipe] = useState<Wipe | null>(null);
  const [wipeForm, setWipeForm] = useState({
    type: "map" as Wipe["type"], date: todayMoscow().date,
    time: "22:00", status: "scheduled" as Wipe["status"],
  });

  useEffect(() => {
    if (!auth) { setAuthReady(true); return; }
    return onAuthStateChanged(auth, nextUser => {
      setUser(nextUser);
      setAuthReady(true);
    });
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function request(path: string, init: RequestInit = {}) {
    if (!user) throw new Error("Сначала войдите через Steam");
    const token = await user.getIdToken();
    const response = await fetch(API_BASE + "/api/admin" + path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
        ...(init.headers || {}),
      },
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 403) {
      setDenied(true);
      throw new Error("У этого Steam-аккаунта нет доступа к CMS");
    }
    if (!response.ok) throw new Error(
      data.error === "invalid_server" ? "Проверьте параметры сервера"
      : data.error === "invalid_wipe" || data.error === "invalid_datetime" ? "Проверьте дату, время и тип вайпа"
      : "Не удалось выполнить запрос (" + response.status + ")",
    );
    return data;
  }

  async function loadDashboard() {
    setLoading(true);
    try {
      const data = await request("/dashboard");
      setDashboard(data);
      setServer(data.server);
      setDenied(false);
    } catch (error) { setToast(error instanceof Error ? error.message : "Ошибка загрузки"); }
    finally { setLoading(false); }
  }
  async function loadServer() {
    setLoading(true);
    try { setServer(await request("/server")); setDenied(false); }
    catch (error) { setToast(error instanceof Error ? error.message : "Ошибка загрузки"); }
    finally { setLoading(false); }
  }
  async function loadWipes() {
    setLoading(true);
    try { setWipes(await request("/wipes")); setDenied(false); }
    catch (error) { setToast(error instanceof Error ? error.message : "Ошибка загрузки"); }
    finally { setLoading(false); }
  }

  useEffect(() => {
    if (!user || !authReady) return;
    if (page === "dashboard") void loadDashboard();
    if (page === "server") void loadServer();
    if (page === "wipes") void loadWipes();
  }, [user, authReady, page]);

  const nextWipe = dashboard?.nextWipe;
  const countdown = useMemo(() => {
    if (!nextWipe) return "Не запланирован";
    const diff = Math.max(0, nextWipe.scheduledAt - clock);
    const days = Math.floor(diff / 86400000);
    const hours = Math.floor(diff % 86400000 / 3600000);
    const minutes = Math.floor(diff % 3600000 / 60000);
    return `${days} дн. ${hours} ч. ${minutes} мин.`;
  }, [nextWipe, clock]);

  function changeServer<K extends keyof ServerData>(key: K, value: ServerData[K]) {
    setServer(current => current ? { ...current, [key]: value } : current);
  }
  async function saveServer(event: FormEvent) {
    event.preventDefault();
    if (!server) return;
    if (!server.name.trim() || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(server.address) ||
        server.port < 1 || server.port > 65535 || server.teamLimit < 1 ||
        server.teamLimit > 12 || server.slots < 1 || server.slots > 500 ||
        !/^\d{1,20}$/.test(server.battleMetricsId) ||
        (server.rustMapsUrl && !server.rustMapsUrl.startsWith("https://")) ||
        (server.rustMapsImageUrl && !server.rustMapsImageUrl.startsWith("https://"))) {
      setToast("Проверьте заполненные поля. Лимит команды — не более 12 человек.");
      return;
    }
    setSaving(true);
    try {
      const saved = await request("/server", {
        method: "PUT",
        body: JSON.stringify(server),
      });
      setServer(saved);
      setToast("Параметры сервера сохранены");
    } catch (error) { setToast(error instanceof Error ? error.message : "Ошибка сохранения"); }
    finally { setSaving(false); }
  }

  function openCreateWipe() {
    setEditingWipe(null);
    setWipeForm({ type: "map", ...todayMoscow(), time: "22:00", status: "scheduled" });
    setWipeModal(true);
  }
  function openEditWipe(wipe: Wipe) {
    setEditingWipe(wipe);
    setWipeForm({ type: wipe.type, ...moscowFields(wipe.scheduledAt), status: wipe.status });
    setWipeModal(true);
  }
  async function saveWipe(event: FormEvent) {
    event.preventDefault();
    const scheduledAt = new Date(wipeForm.date + "T" + wipeForm.time + ":00+03:00").getTime();
    if (!Number.isFinite(scheduledAt)) { setToast("Некорректная дата или время"); return; }
    setSaving(true);
    try {
      await request(editingWipe ? "/wipes/" + editingWipe.id : "/wipes", {
        method: editingWipe ? "PUT" : "POST",
        body: JSON.stringify({
          serverId: "eu-medium", type: wipeForm.type,
          scheduledAt, status: wipeForm.status,
        }),
      });
      await loadWipes();
      setWipeModal(false);
      setToast(editingWipe ? "Вайп обновлен" : "Вайп добавлен");
    } catch (error) { setToast(error instanceof Error ? error.message : "Ошибка сохранения"); }
    finally { setSaving(false); }
  }
  async function deleteWipe(wipe: Wipe) {
    if (!window.confirm("Удалить запись о вайпе?")) return;
    try {
      await request("/wipes/" + wipe.id, { method: "DELETE" });
      await loadWipes();
      setToast("Вайп удален");
    } catch (error) { setToast(error instanceof Error ? error.message : "Ошибка удаления"); }
  }

  if (!API_BASE) return <div className="cms-gate">
    <h1>CMS временно недоступна</h1>
    <p>Не настроен VITE_API_BASE_URL. Укажите адрес существующего backend после публикации API.</p>
    <a href="/">Вернуться на сайт</a>
  </div>;
  if (!authReady) return <div className="cms-gate">Проверяем Steam-сессию…</div>;
  if (!user) return <div className="cms-gate">
    <div className="cms-brand">RUSTY<span>.</span>LUB</div>
    <h1>Вход в панель управления</h1>
    <p>Авторизуйтесь через Steam на сайте, затем вернитесь в CMS.</p>
    <a className="cms-primary" href="/account">Войти через Steam</a>
    <a href="/">На главную</a>
  </div>;
  if (denied) return <div className="cms-gate">
    <h1>Доступ запрещен</h1>
    <p>SteamID64 этого аккаунта отсутствует в списке администраторов Rusty.Lub.</p>
    <a href="/">Вернуться на сайт</a>
  </div>;

  const grouped = [...new Set(NAV.map(item => item.group))];
  return <div className="cms-shell">
    <aside className="cms-sidebar">
      <a href="/" className="cms-brand">RUSTY<span>.</span>LUB<small>CONTROL PANEL · 0.1.1</small></a>
      <nav>
        {grouped.map(group => <section key={group}>
          <label>{group}</label>
          {NAV.filter(item => item.group === group).map(item =>
            <button key={item.id} className={page === item.id ? "active" : ""}
              onClick={() => setPage(item.id)}>
              <span>{item.icon}</span>{item.label}
              {["store", "clans", "tickets", "rules"].includes(item.id) && <em>Скоро</em>}
            </button>
          )}
        </section>)}
      </nav>
      <div className="cms-user">
        <span className="cms-avatar">{(user.displayName || "A").slice(0, 1).toUpperCase()}</span>
        <div><strong>{user.displayName || "Steam user"}</strong><small>Steam account</small></div>
        <button title="Выйти" onClick={() => void auth?.signOut()}>↗</button>
      </div>
    </aside>

    <main className="cms-main">
      <header className="cms-header">
        <div className="cms-breadcrumb">RUSTY.LUB <span>/</span> {NAV.find(item => item.id === page)?.label}</div>
        <div className="cms-header-actions">
          <span className="cms-live-dot">Система управления</span>
          <button onClick={() => setLanguage(language === "RU" ? "EN" : "RU")}>{language}⌄</button>
        </div>
      </header>

      <div className="cms-content">
        {loading && <div className="cms-loading">Обновление данных…</div>}
        {page === "dashboard" && <section>
          <div className="cms-page-title"><div><h1>Дашборд</h1><p>Состояние игрового проекта Rusty.Lub</p></div><button className="cms-secondary" onClick={() => void loadDashboard()}>↻ Обновить</button></div>
          <div className="cms-stats">
            <Stat label="Онлайн BattleMetrics" value={dashboard?.battleMetrics ? `${dashboard.battleMetrics.online}/${dashboard.battleMetrics.maxPlayers}` : "—"} note={dashboard?.battleMetrics?.status === "online" ? "Сервер в сети" : "Нет данных BattleMetrics"} />
            <Stat label="Статус RCON" value={dashboard?.serverStatus?.online === true ? "Online" : "Недоступен"} note="Проверка через backend" />
            <Stat label="Лимит команды" value={dashboard?.server?.teamLimit ?? 12} note="Максимум 12 игроков" />
            <Stat label="Следующий вайп" value={countdown} note={nextWipe ? formatDate(nextWipe.scheduledAt) : "Добавьте запись в расписание"} />
          </div>
          <article className="cms-panel">
            <div className="cms-panel-heading"><div><small>АКТИВНЫЙ СЕРВЕР</small><h2>{dashboard?.server?.name || "Rusty.Lub EU Medium"}</h2><p>{dashboard?.server ? dashboard.server.address + ":" + dashboard.server.port : "202.36.95.233:26536"} · Vanilla x1 · Europe</p></div><span className="cms-status">EU MEDIUM</span></div>
            <div className="cms-panel-actions"><button className="cms-primary" onClick={() => setPage("server")}>Настроить сервер</button><button className="cms-secondary" onClick={() => setPage("wipes")}>Расписание вайпов</button></div>
          </article>
          <div className="cms-quick-grid">
            <button className="cms-panel cms-quick" onClick={() => setPage("wipes")}><strong>Объявить перенос вайпа</strong><small>Изменить дату и время следующего вайпа</small></button>
            <button className="cms-panel cms-quick" onClick={() => setPage("server")}><strong>Обновить ссылку RustMaps</strong><small>Ссылка и мини-карта публичной карточки сервера</small></button>
          </div>
        </section>}

        {page === "server" && server && <section>
          <div className="cms-page-title"><div><h1>Сервер</h1><p>Параметры публичной карточки Rusty.Lub EU Medium</p></div></div>
          <form className="cms-panel cms-form" onSubmit={saveServer}>
            <div className="cms-form-grid">
              <label>Название сервера<input value={server.name} onChange={e => changeServer("name", e.target.value)} required maxLength={80}/></label>
              <label>IP-адрес<input value={server.address} onChange={e => changeServer("address", e.target.value)} required/></label>
              <label>Порт<input type="number" min="1" max="65535" value={server.port} onChange={e => changeServer("port", Number(e.target.value))}/></label>
              <label>Режим<input value="Vanilla x1" disabled/></label>
              <label>Тип карты<input value="Procedural" disabled/></label>
              <label>Регион<input value="Europe" disabled/></label>
              <label>Лимит команды<input type="number" min="1" max="12" value={server.teamLimit} onChange={e => changeServer("teamLimit", Number(e.target.value))}/></label>
              <label>Слоты<input type="number" min="1" max="500" value={server.slots} onChange={e => changeServer("slots", Number(e.target.value))}/></label>
              <label>BattleMetrics ID<input value={server.battleMetricsId} onChange={e => changeServer("battleMetricsId", e.target.value)} required/></label>
              <label className="cms-wide">Ссылка на карту RustMaps<input type="url" placeholder="https://rustmaps.com/map/..." value={server.rustMapsUrl} onChange={e => changeServer("rustMapsUrl", e.target.value)}/></label>
              <label className="cms-wide">URL мини-карты<input type="url" placeholder="https://content.rustmaps.com/..." value={server.rustMapsImageUrl} onChange={e => changeServer("rustMapsImageUrl", e.target.value)}/></label>
            </div>
            {server.rustMapsImageUrl && <div className="cms-map-preview"><small>ПРЕДПРОСМОТР МИНИ-КАРТЫ</small><img src={server.rustMapsImageUrl} alt="Предпросмотр мини-карты RustMaps" onError={e => { e.currentTarget.style.display = "none"; }}/></div>}
            <div className="cms-form-footer"><label className="cms-checkbox"><input type="checkbox" checked={server.enabled} onChange={e => changeServer("enabled", e.target.checked)}/> Показывать сервер на сайте</label><button className="cms-primary" disabled={saving}>{saving ? "Сохранение…" : "Сохранить изменения"}</button></div>
          </form>
        </section>}

        {page === "wipes" && <section>
          <div className="cms-page-title"><div><h1>Вайпы</h1><p>Расписание и история сбросов EU Medium · время указано по Москве</p></div><button className="cms-primary" onClick={openCreateWipe}>＋ Добавить вайп</button></div>
          <div className="cms-panel cms-wipe-note"><div><strong>Расписание по Москве</strong><small>Зима — 22:00 МСК · Лето — 21:00 МСК. Время сохраняется как UTC timestamp.</small></div></div>
          <div className="cms-panel cms-table-wrap"><table><thead><tr><th>Дата и время (МСК)</th><th>Тип вайпа</th><th>Статус</th><th>Следующий</th><th></th></tr></thead><tbody>
            {wipes.map(wipe => <tr key={wipe.id}><td>{formatDate(wipe.scheduledAt)}</td><td><strong>{wipe.type === "global" ? "Global Wipe" : "Map Wipe"}</strong><small>{wipe.type === "global" ? "Чертежи сбрасываются" : "Чертежи остаются"}</small></td><td>{STATUS[wipe.status]}</td><td>{wipe.isNext ? <span className="cms-next">Следующий</span> : "—"}</td><td><div className="cms-row-actions"><button onClick={() => openEditWipe(wipe)}>Изменить</button><button className="danger" onClick={() => void deleteWipe(wipe)}>Удалить</button></div></td></tr>)}
            {!wipes.length && <tr><td colSpan={5} className="cms-empty">Запланированных вайпов пока нет.</td></tr>}
          </tbody></table></div>
        </section>}

        {(page === "store" || page === "clans" || page === "tickets" || page === "rules") && <section><div className="cms-page-title"><div><h1>{NAV.find(item => item.id === page)?.label}</h1><p>Раздел будет подключен на следующем этапе разработки CMS.</p></div></div><article className="cms-panel cms-placeholder"><span>В РАЗРАБОТКЕ</span><h2>Раздел подготовлен</h2><p>Навигация уже добавлена. Существующие данные и публичные страницы не затрагиваются.</p></article></section>}
      </div>
    </main>

    {wipeModal && <div className="cms-modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setWipeModal(false); }}>
      <form className="cms-modal" onSubmit={saveWipe}>
        <div className="cms-page-title"><div><h2>{editingWipe ? "Редактировать вайп" : "Новый вайп"}</h2><p>Все даты и время вводятся по Москве (UTC+3).</p></div><button type="button" onClick={() => setWipeModal(false)}>✕</button></div>
        <label>Тип вайпа<select value={wipeForm.type} onChange={e => setWipeForm({ ...wipeForm, type: e.target.value as Wipe["type"] })}><option value="global">Global Wipe — сброс чертежей</option><option value="map">Map Wipe — чертежи остаются</option></select></label>
        <div className="cms-form-grid"><label>Дата МСК<input type="date" value={wipeForm.date} onChange={e => setWipeForm({ ...wipeForm, date: e.target.value })} required/></label><label>Время МСК<input type="time" value={wipeForm.time} onChange={e => setWipeForm({ ...wipeForm, time: e.target.value })} required/></label></div>
        <label>Статус<select value={wipeForm.status} onChange={e => setWipeForm({ ...wipeForm, status: e.target.value as Wipe["status"] })}><option value="scheduled">Запланирован</option><option value="completed">Проведен</option><option value="postponed">Перенесен</option></select></label>
        <div className="cms-form-footer"><button type="button" className="cms-secondary" onClick={() => setWipeModal(false)}>Отмена</button><button className="cms-primary" disabled={saving}>{saving ? "Сохранение…" : "Сохранить вайп"}</button></div>
      </form>
    </div>}
    {toast && <div className="cms-toast" role="status">{toast}</div>}
  </div>;
}
