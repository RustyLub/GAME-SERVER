import { useCallback, useEffect, useState } from "react";
import { auth, onAuthStateChanged, type User } from "../lib/auth";
import { ApiError, authedFetch } from "../lib/api";
import AdminUsersPanel from "../components/AdminUsersPanel";
import AdminOrdersPanel from "../components/AdminOrdersPanel";
import AdminSupportChats from "../components/AdminSupportChats";
import type { NewsItem, SiteContent } from "../lib/siteContent";
import { sanitizeInputValue, type InputProfile } from "../lib/inputValidation";

type Me = { role: "owner" | "admin" | "moderator"; steamId64: string; publicId: string | null };
type Row = {
  uid: string; publicId: string | null; steamId64: string; displayName: string | null; avatarUrl: string | null; profileUrl: string;
  role: "owner" | "admin" | "user"; discord: string | null; multiAccount: number; createdAt: string | null; lastIp: string | null; lastIpAt: string | null;
  banned: boolean; ban: { reason: string; expiresAt: string | null; at: string | null } | null;
};
type Detail = { user: Row; ips: { ip: string; firstAt: string; lastAt: string; count: number }[]; orders: { id: string; amount: number; status: string; promoCode: string | null; createdAt: string | null }[] };
type Promo = { code: string; type: "percent" | "fixed_price"; value: number; maxUses: number; usedCount: number; active: boolean; expiresAt: string | null; note: string };
type Overview = { recentUsers: { uid: string; name: string | null; steamId64: string | null; at: string | null }[]; recentOrders: { id: string; amount: number | null; status: string; promoCode: string | null; at: string | null }[]; counts: Record<string, number>; newsCount: number; status: Record<string, boolean | number> };
type Tab = "overview" | "users" | "vip" | "orders" | "messages" | "promos" | "content" | "audit";

const errors: Record<string, string> = {
  unauthorized: "Сессия истекла. Войдите через Steam заново.", forbidden: "Нет доступа к панели.", owner_only: "Это действие доступно только владельцу.",
  cannot_touch_owner: "Владельца нельзя изменить.", reason_required: "Укажите причину (минимум 3 символа).", invalid_days: "Срок бана: от 0 до 3650 дней.",
  invalid_value: "Неверное значение: процент 1–99 или цена от 1 ₽.", invalid_max_uses: "Количество использований: от 1 до 100000.",
  invalid_expiry: "Дата окончания должна быть в будущем.", invalid_code: "Код: 3–32 символа, латинские буквы, цифры, «-» и «_».", code_exists: "Такой код уже есть.",
  promo_was_used: "Код уже использовался: его можно только отключить.", not_found: "Не найдено.", admin_request_failed: "Ошибка сервера. Попробуйте ещё раз.",
};
const message = (cause: unknown) => cause instanceof ApiError ? errors[cause.message] || "Не удалось выполнить действие (" + cause.message + ")." : "Нет связи с сервером. Render мог «спать» — подождите минуту и повторите.";
const when = (value: string | null) => value ? new Date(value).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";

function Notice({ error, ok }: { error: string; ok: string }) {
  return <>{error && <p className="admin-note admin-error" role="alert">{error}</p>}{ok && <p className="admin-note admin-ok" role="status">{ok}</p>}</>;
}

function Overview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { authedFetch<Overview>("/cms/overview").then(setData).catch((cause) => setError(message(cause))); }, []);
  if (error) return <Notice error={error} ok="" />;
  if (!data) return <p className="admin-note">Загружаем…</p>;
  const c = data.counts;
  const cards: [string, number][] = [["Участников", c.users], ["В бане", c.banned], ["Заказов", c.orders], ["Оплачено", c.paid], ["Активных VIP", c.activeVip], ["Промокодов", c.promos], ["Вайпов в статистике", c.wipes], ["Новостей", data.newsCount]];
  const flags: [string, boolean][] = [
    ["Оплата VIP полностью настроена", !!data.status.vipCheckout], ["RCON сервера подключён", !!data.status.rcon], ["Ключ Steam API задан", !!data.status.steamApiKey],
    ["Приём статистики с сервера включён", !!data.status.statsIngest], ["Привязка Discord включена", !!data.status.discord], ["Владельцы заданы (OWNER_STEAM_IDS)", Number(data.status.owners) > 0],
  ];
  return <>
    <div className="admin-cards">{cards.map(([label, value]) => <div key={label}><strong>{value}</strong><span>{label}</span></div>)}</div>
    <div className="admin-grid2">
      <div><h3>Новые участники</h3>{data.recentUsers.length ? <table className="admin-table"><tbody>{data.recentUsers.map((u) => <tr key={u.uid}><td>{u.name || "Без имени"}</td><td><code>{u.steamId64}</code></td><td>{when(u.at)}</td></tr>)}</tbody></table> : <p className="admin-note">Пока никого.</p>}</div>
      <div><h3>Последние заказы</h3>{data.recentOrders.length ? <table className="admin-table"><tbody>{data.recentOrders.map((o) => <tr key={o.id}><td>#{o.id.slice(0, 8)}</td><td>{o.amount} ₽</td><td>{o.status}</td><td>{o.promoCode || ""}</td><td>{when(o.at)}</td></tr>)}</tbody></table> : <p className="admin-note">Заказов пока нет.</p>}</div>
    </div>
    <h3>Состояние сайта</h3>
    <ul className="admin-flags">{flags.map(([label, ok]) => <li key={label} className={ok ? "is-ok" : "is-off"}><b>{ok ? "Да" : "Нет"}</b> {label}</li>)}</ul>
  </>;
}

function Users({ me }: { me: Me }) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("0");
  const [gameBan, setGameBan] = useState(false);

  const load = useCallback(async (search: string, after?: number) => {
    setLoading(true); setError("");
    try {
      const data = await authedFetch<{ users: Row[]; next: number | null }>("/cms/users?limit=30" + (search ? "&q=" + encodeURIComponent(search) : "") + (after ? "&after=" + after : ""));
      setRows((current) => after ? [...current, ...data.users] : data.users);
      setNext(data.next);
    } catch (cause) { setError(message(cause)); }
    setLoading(false);
  }, []);
  useEffect(() => { void load(""); }, [load]);

  async function open(uid: string) {
    setError(""); setOk("");
    try { setDetail(await authedFetch<Detail>("/cms/users/" + uid)); setReason(""); setDays("0"); setGameBan(false); }
    catch (cause) { setError(message(cause)); }
  }
  async function act(path: string, body: unknown, done: string) {
    setError(""); setOk("");
    try {
      const result = await authedFetch<{ game?: string }>(path, { method: "POST", body });
      setOk(done + (result.game === "failed" ? " На игровом сервере бан не прошёл (проверьте RCON)." : result.game === "done" ? " На игровом сервере тоже." : ""));
      if (detail) { await open(detail.user.uid); void load(query); }
    } catch (cause) { setError(message(cause)); }
  }

  const user = detail?.user;
  return <>
    <form className="admin-toolbar" onSubmit={(event) => { event.preventDefault(); setDetail(null); void load(query.trim()); }}>
      <input value={query} onChange={(event) => setQuery(sanitizeInputValue(event.target.value))} placeholder="Ник, SteamID64 или ID из 32 символов" aria-label="Поиск участника" />
      <button className="btn btn-red" type="submit">Найти</button>
      {query && <button className="btn btn-ghost" type="button" onClick={() => { setQuery(""); setDetail(null); void load(""); }}>Сбросить</button>}
    </form>
    <Notice error={error} ok={ok} />
    {user && <section className="admin-detail">
      <header>
        {user.avatarUrl && <img src={user.avatarUrl} alt="" width="56" height="56" referrerPolicy="no-referrer" />}
        <div><h3>{user.displayName || "Без имени"} {user.banned && <span className="admin-pill is-bad">в бане</span>} {user.multiAccount > 0 && <span className="admin-pill is-bad">возможный мультиаккаунт ({user.multiAccount})</span>} {user.role !== "user" && <span className="admin-pill">{user.role === "owner" ? "владелец" : "админ"}</span>}</h3>
          <p>ID: <code>{user.publicId || "ещё не выдан"}</code></p><p>SteamID64: <code>{user.steamId64}</code> · <a href={user.profileUrl} target="_blank" rel="noreferrer">Профиль Steam</a></p></div>
        <button className="btn btn-ghost" type="button" onClick={() => setDetail(null)}>Закрыть</button>
      </header>
      <div className="admin-grid2">
        <div><h4>IP-адреса</h4>{detail.ips.length ? <table className="admin-table"><thead><tr><th>IP</th><th>Первый раз</th><th>Последний</th><th>Входов</th></tr></thead><tbody>{detail.ips.map((item) => <tr key={item.ip}><td><code>{item.ip}</code></td><td>{when(item.firstAt)}</td><td>{when(item.lastAt)}</td><td>{item.count}</td></tr>)}</tbody></table> : <p className="admin-note">IP пока не записан: он сохраняется при входе.</p>}</div>
        <div><h4>Заказы</h4>{detail.orders.length ? <table className="admin-table"><tbody>{detail.orders.map((order) => <tr key={order.id}><td>#{order.id.slice(0, 8)}</td><td>{order.amount} ₽</td><td>{order.status}</td><td>{order.promoCode || ""}</td><td>{when(order.createdAt)}</td></tr>)}</tbody></table> : <p className="admin-note">Заказов нет.</p>}</div>
      </div>
      {user.role !== "owner" && <div className="admin-actions">
        {user.banned ? <>
          <p>Бан: {user.ban?.reason} · {user.ban?.expiresAt ? "до " + when(user.ban.expiresAt) : "навсегда"}</p>
          <label className="admin-check"><input type="checkbox" checked={gameBan} onChange={(event) => setGameBan(event.target.checked)} /> снять бан и на игровом сервере (RCON)</label>
          <button className="btn btn-red" type="button" onClick={() => void act("/cms/users/" + user.uid + "/unban", { gameBan }, "Бан снят.")}>Разбанить</button>
        </> : <>
          <input value={reason} onChange={(event) => setReason(sanitizeInputValue(event.target.value))} placeholder="Причина бана" maxLength={200} aria-label="Причина бана" />
          <input value={days} onChange={(event) => setDays(event.target.value.replace(/\D/g, ""))} inputMode="numeric" aria-label="Дней бана" className="admin-days" />
          <span className="admin-hint">дней (0 — навсегда)</span>
          <label className="admin-check"><input type="checkbox" checked={gameBan} onChange={(event) => setGameBan(event.target.checked)} /> забанить и на игровом сервере (RCON)</label>
          <button className="btn btn-red" type="button" onClick={() => window.confirm("Забанить " + (user.displayName || user.steamId64) + (days === "0" ? " навсегда?" : " на " + days + " дн.?")) && void act("/cms/users/" + user.uid + "/ban", { reason, days: Number(days || 0), gameBan }, "Участник забанен.")}>Забанить</button>
        </>}
        {me.role === "owner" && <button className="btn btn-ghost" type="button" onClick={() => window.confirm(user.role === "admin" ? "Снять права админа?" : "Дать права админа? Он сможет банить и менять сайт.") && void act("/cms/users/" + user.uid + "/role", { role: user.role === "admin" ? "user" : "admin" }, user.role === "admin" ? "Права админа сняты." : "Права админа выданы.")}>{user.role === "admin" ? "Снять права админа" : "Сделать админом"}</button>}
      </div>}
    </section>}
    <div className="admin-table-wrap"><table className="admin-table">
      <thead><tr><th>Участник</th><th>SteamID64</th><th>Последний IP</th><th>Регистрация</th><th>Статус</th><th /></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.uid}>
        <td><span className="admin-user">{row.avatarUrl ? <img src={row.avatarUrl} alt="" width="28" height="28" referrerPolicy="no-referrer" /> : <i />}<a href={row.profileUrl} target="_blank" rel="noreferrer">{row.displayName || "Без имени"}</a></span></td>
        <td><code>{row.steamId64}</code></td><td><code>{row.lastIp || "—"}</code></td><td>{when(row.createdAt)}</td>
        <td>{row.multiAccount > 0 && <span className="admin-pill is-bad" title="Несколько регистраций с одного IP за короткое время">мульти ×{row.multiAccount}</span>} {row.banned ? <span className="admin-pill is-bad">бан</span> : row.role === "owner" ? <span className="admin-pill">владелец</span> : row.role === "admin" ? <span className="admin-pill">админ</span> : "активен"}</td>
        <td><button className="btn btn-ghost" type="button" onClick={() => void open(row.uid)}>Открыть</button></td>
      </tr>)}</tbody>
    </table>{!loading && !rows.length && <p className="admin-note">Никого не найдено.</p>}</div>
    {loading && <p className="admin-note">Загружаем…</p>}
    {next && !loading && <button className="btn btn-ghost" type="button" onClick={() => void load(query.trim(), next)}>Показать ещё</button>}
  </>;
}

function Promos() {
  const [promos, setPromos] = useState<Promo[]>([]);
  const [form, setForm] = useState({ code: "", type: "percent", value: "10", maxUses: "10", expiresAt: "", note: "" });
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const load = useCallback(() => authedFetch<{ promos: Promo[] }>("/cms/promos").then((data) => setPromos(data.promos)).catch((cause) => setError(message(cause))), []);
  useEffect(() => { void load(); }, [load]);
  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));

  async function create(event: React.FormEvent) {
    event.preventDefault(); setError(""); setOk("");
    try {
      const data = await authedFetch<{ promo: Promo }>("/cms/promos", { method: "POST", body: { code: form.code, type: form.type, value: Number(form.value), maxUses: Number(form.maxUses), expiresAt: form.expiresAt ? new Date(form.expiresAt + "T23:59:59").toISOString() : undefined, note: form.note } });
      setOk("Промокод создан: " + data.promo.code); setForm({ ...form, code: "", note: "" }); void load();
    } catch (cause) { setError(message(cause)); }
  }
  async function toggle(promo: Promo) { try { await authedFetch("/cms/promos/" + promo.code, { method: "PATCH", body: { active: !promo.active } }); void load(); } catch (cause) { setError(message(cause)); } }
  async function remove(promo: Promo) {
    if (!window.confirm("Удалить промокод " + promo.code + "?")) return;
    try { await authedFetch("/cms/promos/" + promo.code, { method: "DELETE" }); void load(); } catch (cause) { setError(message(cause)); }
  }
  return <>
    <form className="admin-form" onSubmit={create}>
      <label>Код<input value={form.code} onChange={(event) => set("code", sanitizeInputValue(event.target.value, "code").toUpperCase())} placeholder="пусто — создать случайный" maxLength={32} /></label>
      <label>Тип<select value={form.type} onChange={(event) => set("type", event.target.value)}><option value="percent">Скидка в процентах</option><option value="fixed_price">Фиксированная цена</option></select></label>
      <label>{form.type === "percent" ? "Скидка, %" : "Цена, ₽"}<input value={form.value} onChange={(event) => set("value", event.target.value.replace(/\D/g, ""))} inputMode="numeric" /></label>
      <label>Сколько раз можно использовать<input value={form.maxUses} onChange={(event) => set("maxUses", event.target.value.replace(/\D/g, ""))} inputMode="numeric" /></label>
      <label>Действует до<input type="date" value={form.expiresAt} onChange={(event) => set("expiresAt", event.target.value)} /></label>
      <label>Заметка (видна только вам)<input value={form.note} onChange={(event) => set("note", sanitizeInputValue(event.target.value))} maxLength={120} /></label>
      <button className="btn btn-red" type="submit">Создать промокод</button>
    </form>
    <Notice error={error} ok={ok} />
    <div className="admin-table-wrap"><table className="admin-table">
      <thead><tr><th>Код</th><th>Условие</th><th>Использовано</th><th>До</th><th>Заметка</th><th>Статус</th><th /></tr></thead>
      <tbody>{promos.map((promo) => <tr key={promo.code}>
        <td><code>{promo.code}</code></td><td>{promo.type === "percent" ? "−" + promo.value + "%" : "цена " + promo.value + " ₽"}</td><td>{promo.usedCount} / {promo.maxUses}</td>
        <td>{promo.expiresAt ? when(promo.expiresAt) : "бессрочно"}</td><td>{promo.note}</td>
        <td>{promo.active ? (promo.usedCount >= promo.maxUses ? "исчерпан" : "действует") : "отключён"}</td>
        <td className="admin-row-actions"><button className="btn btn-ghost" type="button" onClick={() => void toggle(promo)}>{promo.active ? "Отключить" : "Включить"}</button>{promo.usedCount === 0 && <button className="btn btn-ghost" type="button" onClick={() => void remove(promo)}>Удалить</button>}</td>
      </tr>)}</tbody>
    </table>{!promos.length && <p className="admin-note">Промокодов пока нет.</p>}</div>
  </>;
}

function Content() {
  const [content, setContent] = useState<SiteContent | null>(null);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  useEffect(() => { authedFetch<{ content: SiteContent }>("/cms/content").then((data) => setContent(data.content)).catch((cause) => setError(message(cause))); }, []);
  if (!content) return <><Notice error={error} ok="" />{!error && <p className="admin-note">Загружаем…</p>}</>;
  const patch = (part: Partial<SiteContent>) => setContent({ ...content, ...part });
  const setNews = (index: number, part: Partial<NewsItem>) => patch({ news: content.news.map((item, position) => position === index ? { ...item, ...part } : item) });
  const text = (value: string, onChange: (value: string) => void, label: string, max: number, area = false, profile: InputProfile = area ? "multilineText" : "generalText") =>
    <label>{label}{area ? <textarea value={value} onChange={(event) => onChange(sanitizeInputValue(event.target.value, profile))} maxLength={max} rows={4} /> : <input value={value} onChange={(event) => onChange(sanitizeInputValue(event.target.value, profile))} maxLength={max} />}</label>;
  async function save() {
    setError(""); setOk("");
    try { const data = await authedFetch<{ content: SiteContent }>("/cms/content", { method: "PUT", body: content }); setContent(data.content); setOk("Сохранено. На сайте изменения появятся в течение минуты."); }
    catch (cause) { setError(message(cause)); }
  }
  return <>
    <p className="admin-note">Если поле пустое, на сайте остаётся стандартный текст.</p>
    <section className="admin-block"><h3>Объявление над шапкой сайта</h3>
      <label className="admin-check"><input type="checkbox" checked={content.banner.enabled} onChange={(event) => patch({ banner: { ...content.banner, enabled: event.target.checked } })} /> показывать на всех страницах</label>
      <div className="admin-form">
        {text(content.banner.ru, (value) => patch({ banner: { ...content.banner, ru: value } }), "Текст (русский)", 300)}
        {text(content.banner.en, (value) => patch({ banner: { ...content.banner, en: value } }), "Текст (English)", 300)}
        {text(content.banner.url, (value) => patch({ banner: { ...content.banner, url: value } }), "Ссылка (необязательно): /store или https://…", 300, false, "url")}
      </div></section>
    <section className="admin-block"><h3>Главная страница</h3><div className="admin-form">
      {text(content.home.titleRu, (value) => patch({ home: { ...content.home, titleRu: value } }), "Заголовок (русский)", 120)}
      {text(content.home.titleEn, (value) => patch({ home: { ...content.home, titleEn: value } }), "Заголовок (English)", 120)}
      {text(content.home.taglineRu, (value) => patch({ home: { ...content.home, taglineRu: value } }), "Подзаголовок (русский)", 300, true)}
      {text(content.home.taglineEn, (value) => patch({ home: { ...content.home, taglineEn: value } }), "Подзаголовок (English)", 300, true)}
    </div></section>
    <section className="admin-block"><h3>Новости на главной (последние три)</h3>
      {content.news.map((item, index) => <div className="admin-news" key={item.id}>
        <div className="admin-form">
          <label>Дата<input type="date" value={item.date} onChange={(event) => setNews(index, { date: event.target.value })} /></label>
          {text(item.titleRu, (value) => setNews(index, { titleRu: value }), "Заголовок (русский)", 120)}
          {text(item.titleEn, (value) => setNews(index, { titleEn: value }), "Заголовок (English)", 120)}
          {text(item.bodyRu, (value) => setNews(index, { bodyRu: value }), "Текст (русский)", 2000, true)}
          {text(item.bodyEn, (value) => setNews(index, { bodyEn: value }), "Текст (English)", 2000, true)}
        </div>
        <button className="btn btn-ghost" type="button" onClick={() => patch({ news: content.news.filter((_, position) => position !== index) })}>Удалить новость</button>
      </div>)}
      {content.news.length < 20 && <button className="btn btn-ghost" type="button" onClick={() => patch({ news: [{ id: "n" + Date.now().toString(36), date: new Date().toISOString().slice(0, 10), titleRu: "", titleEn: "", bodyRu: "", bodyEn: "" }, ...content.news] })}>Добавить новость</button>}
    </section>
    <section className="admin-block"><h3>Изменённые тексты на страницах</h3>
      <p className="admin-note">Чтобы поправить любую надпись, откройте нужную страницу сайта и нажмите «Править тексты» внизу справа, затем кликните по тексту. Здесь можно вернуть исходные.</p>
      {(content.texts ?? []).length ? <table className="admin-table"><tbody>{(content.texts ?? []).map((item) => <tr key={item.from}><td>{item.from.slice(0, 70)}</td><td>→ {item.to.slice(0, 70)}</td><td><button className="btn btn-ghost" type="button" onClick={() => patch({ texts: (content.texts ?? []).filter((other) => other.from !== item.from) })}>Вернуть</button></td></tr>)}</tbody></table> : <p className="admin-note">Правок пока нет.</p>}
    </section>
    <Notice error={error} ok={ok} />
    <button className="btn btn-red" type="button" onClick={() => void save()}>Сохранить изменения</button>
  </>;
}

function Audit() {
  const [entries, setEntries] = useState<{ id: string; at: string | null; action: string; target: string; role: string; details: Record<string, unknown> }[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { authedFetch<{ entries: typeof entries }>("/cms/audit").then((data) => setEntries(data.entries)).catch((cause) => setError(message(cause))); }, []);
  const names: Record<string, string> = { ban: "Бан", unban: "Разбан", role: "Смена роли", promo_create: "Создан промокод", promo_toggle: "Промокод вкл/выкл", promo_delete: "Удалён промокод", content_update: "Обновлён контент" };
  return <><Notice error={error} ok="" /><div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Когда</th><th>Действие</th><th>Объект</th><th>Подробности</th></tr></thead>
    <tbody>{entries.map((entry) => <tr key={entry.id}><td>{when(entry.at)}</td><td>{names[entry.action] || entry.action}</td><td><code>{entry.target}</code></td><td>{JSON.stringify(entry.details)}</td></tr>)}</tbody></table></div></>;
}

export default function AdminPage({ language = "ru", api }: { language?: "ru" | "en"; api: string }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<"loading" | "denied" | "error" | "ready">("loading");
  const [tab, setTab] = useState<Tab>("overview");

  useEffect(() => auth ? onAuthStateChanged(auth, setUser) : (setUser(null), undefined), []);
  useEffect(() => {
    if (!user) { setMe(null); return; }
    setState("loading");
    authedFetch<Me>("/cms/me").then((data) => { setMe(data); setState("ready"); try { localStorage.setItem("rl_cms", "1"); } catch { /* ignore */ } })
      .catch((cause) => setState(cause instanceof ApiError && (cause.status === 403 || cause.status === 401) ? (() => { try { localStorage.removeItem("rl_cms"); } catch { /* ignore */ } return "denied" as const; })() : "error"));
  }, [user]);

  if (user === undefined) return <section className="admin-page"><p className="admin-note">Проверяем вход…</p></section>;
  if (!user) return <section className="admin-page"><h1>Админ-панель</h1><p>Войдите через Steam на странице <a href="/account">личного кабинета</a>, затем вернитесь сюда.</p></section>;
  if (state === "loading") return <section className="admin-page"><p className="admin-note">Загружаем… Если сервер «спал», подождите минуту.</p></section>;
  if (state === "denied") return <section className="admin-page"><h1>Нет доступа</h1><p>У этого аккаунта нет прав администратора.</p></section>;
  if (state === "error" || !me) return <section className="admin-page"><h1>Панель недоступна</h1><p>Не удалось связаться с сервером. Обновите страницу через минуту.</p></section>;

  const tabs: [Tab, string][] = [["overview", "Обзор"], ["users", "Участники"], ...(me.role === "owner" ? [["vip", "VIP"], ["orders", "Заказы"]] as [Tab, string][] : []), ["messages", "Сообщения"], ["promos", "Промокоды"], ["content", "Контент сайта"], ...(me.role === "owner" ? [["audit", "Журнал"] as [Tab, string]] : [])];
  return <section className="admin-page">
    <header className="admin-head"><h2>Админ-панель</h2><p>{me.role === "owner" ? "Владелец" : "Администратор"}</p></header>
    <nav className="admin-tabs" aria-label="Разделы панели">{tabs.map(([key, label]) => <button key={key} type="button" className={tab === key ? "is-active" : ""} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}</nav>
    <div className="admin-body">
      {tab === "overview" && <Overview />}{tab === "users" && <Users me={me} />}{tab === "vip" && me.role === "owner" && <AdminUsersPanel user={user} apiBase={api} language={language} />}{tab === "orders" && me.role === "owner" && <AdminOrdersPanel user={user} apiBase={api} language={language} />}{tab === "messages" && <AdminSupportChats role={me.role} />}{tab === "promos" && <Promos />}{tab === "content" && <Content />}{tab === "audit" && <Audit />}
    </div>
  </section>;
}
