import { useEffect, useState } from "react";
import type { User } from "firebase/auth";

type Numbers = { kills: number; deaths: number; playtimeSeconds: number; resourcesGathered: number };
type Wipe = Numbers & { wipeId: string; kind: string; startedAt: string | null };
type MyStatsData = { alltime: Numbers | null; wipes: Wipe[] };
type Props = { user: User; apiBase: string; language: "ru" | "en" };

export default function MyStats({ user, apiBase, language }: Props) {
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
  const cells = (row: Numbers) => <>
    <td>{row.kills}</td><td>{row.deaths}</td><td>{(row.deaths ? row.kills / row.deaths : row.kills).toFixed(2)}</td>
    <td>{playtime(row.playtimeSeconds)}</td><td>{row.resourcesGathered.toLocaleString(locale)}</td>
  </>;

  return <section className="my-stats">
    <h2>{t("Моя статистика по вайпам", "My statistics by wipe")}</h2>
    {failed ? <p role="status">{t("Не удалось получить статистику. Попробуй позже.", "Could not load your statistics. Try again later.")}</p>
      : !data ? <p role="status">{t("Загружаем…", "Loading…")}</p>
      : !data.alltime && data.wipes.length === 0 ? <p>{t("Пока нет данных. Они появятся после игры на сервере.", "Nothing yet. Your numbers appear after you play on the server.")}</p>
      : <div className="stats-table-wrap"><table className="stats-table">
          <thead><tr><th>{t("Вайп", "Wipe")}</th><th>{t("Убийства", "Kills")}</th><th>{t("Смерти", "Deaths")}</th><th>K/D</th><th>{t("Время в игре", "Playtime")}</th><th>{t("Ресурсы", "Resources")}</th></tr></thead>
          <tbody>{data.wipes.map((wipe) => <tr key={wipe.wipeId}><th scope="row">{wipeName(wipe)}</th>{cells(wipe)}</tr>)}</tbody>
          {data.alltime && <tfoot><tr><th scope="row">{t("За всё время", "All time")}</th>{cells(data.alltime)}</tr></tfoot>}
        </table></div>}
  </section>;
}
