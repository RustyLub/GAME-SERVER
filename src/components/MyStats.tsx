import { useEffect, useState } from "react";
import type { User } from "firebase/auth";

type Numbers = { kills: number; deaths: number; playtimeSeconds: number; resourcesGathered: number };
type Wipe = Numbers & { wipeId: string; kind: string; startedAt: string | null };
type MyStatsData = { alltime: Numbers | null; wipes: Wipe[] };
type Props = { user: User; apiBase: string; language: "ru" | "en"; view?: "overview" | "wipes" };

export default function MyStats({ user, apiBase, language, view = "wipes" }: Props) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const [data, setData] = useState<MyStatsData | null>(null);
  const [failed, setFailed] = useState(false);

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
  const metrics = data?.alltime;
  const metricCards = metrics ? [
    [t("УБИЙСТВА", "KILLS"), metrics.kills.toLocaleString(locale)],
    [t("СМЕРТИ", "DEATHS"), metrics.deaths.toLocaleString(locale)],
    ["K/D", (metrics.deaths ? metrics.kills / metrics.deaths : metrics.kills).toFixed(2)],
    [t("ВРЕМЯ В ИГРЕ", "PLAYTIME"), playtime(metrics.playtimeSeconds)],
    [t("СОБРАНО РЕСУРСОВ", "RESOURCES"), metrics.resourcesGathered.toLocaleString(locale)],
  ] : [];

  return <section className="my-stats">
    <h2>{view === "overview" ? t("Общая статистика", "Overall statistics") : t("История вайпов", "Wipe history")}</h2>
    {failed ? <p role="status">{t("Не удалось получить статистику. Попробуй позже.", "Could not load your statistics. Try again later.")}</p>
      : !data ? <p role="status">{t("Загружаем…", "Loading…")}</p>
      : !data.alltime && data.wipes.length === 0 ? <p>{t("Пока нет данных. Они появятся после игры на сервере.", "Nothing yet. Your numbers appear after you play on the server.")}</p>
      : view === "overview" ? (metrics ? <div className="account-metric-grid">{metricCards.map(([label, value]) => <article className="account-metric" key={label}><small>{label}</small><strong>{value}</strong></article>)}</div> : <p>{t("Общая статистика пока не накоплена.", "Overall statistics are not available yet.")}</p>)
      : <div className="stats-table-wrap"><table className="stats-table">
          <thead><tr><th>{t("Вайп", "Wipe")}</th><th>{t("Убийства", "Kills")}</th><th>{t("Смерти", "Deaths")}</th><th>K/D</th><th>{t("Время в игре", "Playtime")}</th><th>{t("Ресурсы", "Resources")}</th></tr></thead>
          <tbody>{data.wipes.map((wipe) => <tr key={wipe.wipeId}><th scope="row">{wipeName(wipe)}</th><td>{wipe.kills}</td><td>{wipe.deaths}</td><td>{(wipe.deaths ? wipe.kills / wipe.deaths : wipe.kills).toFixed(2)}</td><td>{playtime(wipe.playtimeSeconds)}</td><td>{wipe.resourcesGathered.toLocaleString(locale)}</td></tr>)}</tbody>
        </table></div>}
  </section>;
}
