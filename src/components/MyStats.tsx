import { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";

type Numbers = { kills: number; deaths: number; playtimeSeconds: number; resourcesGathered: number };
type Wipe = Numbers & { wipeId: string; kind: string; startedAt: string | null };
type MyStatsData = { alltime: Numbers | null; wipes: Wipe[] };
type Props = { user: User; apiBase: string; language: "ru" | "en"; view?: "overview" | "wipes" };
type Category = "pvp" | "pve" | "resources" | "building" | "raiding";

export default function MyStats({ user, apiBase, language, view = "wipes" }: Props) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const [data, setData] = useState<MyStatsData | null>(null);
  const [failed, setFailed] = useState(false);
  const [category, setCategory] = useState<Category>("pvp");
  const [period, setPeriod] = useState<"current" | "alltime">("current");
  const [server, setServer] = useState("rustylub-eu-medium");

  useEffect(() => {
    if (!apiBase) return;
    let active = true;
    setData(null); setFailed(false);
    user.getIdToken()
      .then((token) => fetch(apiBase + "/me/player-stats", { headers: { Authorization: "Bearer " + token } }))
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        const body = await response.json() as MyStatsData;
        if (active) setData({ alltime: body.alltime || null, wipes: Array.isArray(body.wipes) ? body.wipes : [] });
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [user, apiBase]);

  const locale = en ? "en-GB" : "ru-RU";
  const playtime = (seconds: number) => Math.floor(seconds / 3600) + t(" ч ", " h ") + Math.floor(seconds / 60) % 60 + t(" мин", " min");
  const wipeName = (wipe: Wipe) => {
    const date = wipe.startedAt ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" }).format(new Date(wipe.startedAt)) : "";
    const kind = wipe.kind === "global" ? "Global" : wipe.kind === "map" ? t("Карта", "Map") : t("С начала учёта", "Since tracking began");
    return date ? kind + ", " + date : kind;
  };
  const current = useMemo(() => data?.wipes?.[0] ?? null, [data]);
  const metrics = period === "alltime" ? data?.alltime : current;
  const categories: { id: Category; label: string }[] = [
    { id: "pvp", label: "PVP" }, { id: "pve", label: "PVE" },
    { id: "resources", label: t("РЕСУРСЫ", "RESOURCES") },
    { id: "building", label: t("СТРОИТЕЛЬСТВО", "BUILDING") },
    { id: "raiding", label: t("РЕЙДЫ", "RAIDING") },
  ];

  return <section className={"my-stats " + (view === "overview" ? "my-stats-overview" : "my-stats-wipes")}>
    {view === "overview" ? <>
      <div className="stats-dashboard-heading">
        <div><small>{t("ИГРОВАЯ СТАТИСТИКА", "PLAYER STATISTICS")}</small><h2>{t("Статистика игрока", "Player statistics")}</h2></div>
        <div className="stats-dashboard-filters">
          <label><span>{t("СЕРВЕР", "SERVER")}</span><select value={server} onChange={(event) => setServer(event.target.value)}><option value="rustylub-eu-medium">Rusty.Lub EU Medium</option></select></label>
          <label><span>{t("РЕЖИМ", "MODE")}</span><select value={period} onChange={(event) => setPeriod(event.target.value as "current" | "alltime")}><option value="current">{t("Текущий вайп", "Current wipe")}</option><option value="alltime">{t("За всё время", "All time")}</option></select></label>
        </div>
      </div>
      <nav className="stats-category-tabs" aria-label={t("Категории статистики", "Statistics categories")}>
        {categories.map((item) => <button key={item.id} type="button" className={category === item.id ? "is-active" : ""} aria-pressed={category === item.id} onClick={() => setCategory(item.id)}>{item.label}</button>)}
      </nav>
      {failed ? <p className="stats-message" role="status">{t("Не удалось получить статистику. Попробуй позже.", "Could not load your statistics. Try again later.")}</p>
        : !data ? <p className="stats-message" role="status">{t("Загружаем статистику…", "Loading statistics…")}</p>
        : !metrics ? <div className="stats-empty"><strong>{t("Нет данных за выбранный период", "No data for this period")}</strong><p>{t("Статистика появится после игры на сервере.", "Statistics will appear after you play on the server.")}</p></div>
        : category === "pvp" ? <div className="stats-metric-grid">
            <article><small>{t("УБИЙСТВА", "KILLS")}</small><strong>{metrics.kills.toLocaleString(locale)}</strong></article>
            <article><small>{t("СМЕРТИ", "DEATHS")}</small><strong>{metrics.deaths.toLocaleString(locale)}</strong></article>
            <article><small>K/D</small><strong>{(metrics.deaths ? metrics.kills / metrics.deaths : metrics.kills).toFixed(2)}</strong></article>
            <article><small>{t("ВРЕМЯ В ИГРЕ", "PLAYTIME")}</small><strong>{playtime(metrics.playtimeSeconds)}</strong></article>
          </div>
        : category === "resources" ? <div className="stats-metric-grid stats-metric-grid-single"><article><small>{t("СОБРАНО РЕСУРСОВ", "RESOURCES GATHERED")}</small><strong>{metrics.resourcesGathered.toLocaleString(locale)}</strong></article></div>
        : <div className="stats-empty"><strong>{t("Данные пока не поступают", "No data available yet")}</strong><p>{t("Сервер пока не передаёт показатели этой категории. Здесь будут отображаться только реальные данные.", "The server does not report this category yet. Only real server data will be shown here.")}</p></div>}
    </> : <>
      <div className="stats-dashboard-heading"><div><small>{t("АРХИВ ИГРОКА", "PLAYER ARCHIVE")}</small><h2>{t("История вайпов", "Wipe history")}</h2></div><span className="stats-server-label">Rusty.Lub EU Medium</span></div>
      {failed ? <p role="status">{t("Не удалось получить статистику. Попробуй позже.", "Could not load your statistics. Try again later.")}</p>
        : !data ? <p role="status">{t("Загружаем…", "Loading…")}</p>
        : data.wipes.length === 0 ? <div className="stats-empty"><strong>{t("История пока пуста", "No wipe history yet")}</strong><p>{t("Данные появятся после игры на сервере.", "Your data will appear after you play on the server.")}</p></div>
        : <div className="stats-table-wrap"><table className="stats-table">
          <thead><tr><th>{t("Вайп", "Wipe")}</th><th>{t("Убийства", "Kills")}</th><th>{t("Смерти", "Deaths")}</th><th>K/D</th><th>{t("Время в игре", "Playtime")}</th><th>{t("Ресурсы", "Resources")}</th></tr></thead>
          <tbody>{data.wipes.map((wipe) => <tr key={wipe.wipeId}><th scope="row">{wipeName(wipe)}</th><td>{wipe.kills.toLocaleString(locale)}</td><td>{wipe.deaths.toLocaleString(locale)}</td><td>{(wipe.deaths ? wipe.kills / wipe.deaths : wipe.kills).toFixed(2)}</td><td>{playtime(wipe.playtimeSeconds)}</td><td>{wipe.resourcesGathered.toLocaleString(locale)}</td></tr>)}</tbody>
        </table></div>}
    </>}
  </section>;
}
