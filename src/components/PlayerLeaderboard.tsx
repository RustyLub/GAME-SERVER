import { useEffect, useMemo, useState } from "react";
import { auth } from "../lib/firebase";

type Scope = "current" | "alltime";
type Sort = "kills" | "deaths" | "playtimeSeconds" | "resourcesGathered" | "pvpKills";
type Player = { steamId64?: string; displayName: string; kills: number | null; deaths: number | null; kd: number | null; playtimeSeconds: number | null; resourcesGathered: number | null; pvpKills: number | null };
type Wipe = { wipeId: string; kind: string; label: string; startedAt: string | null };
type StatsResponse = { scope: Scope; wipeId: string | null; consentRequired: boolean; consentVersion: string; players: Player[] };
type Props = { lang: "ru" | "en" };

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
const labels = {
  ru: { title: "Игровая статистика", subtitle: "Рейтинг игроков Rusty.Lub EU Medium. Публикуются только игроки, отдельно разрешившие показ статистики в личном кабинете.", current: "Текущий вайп", alltime: "За всё время", kills: "Убийства", deaths: "Смерти", kd: "K/D", playtime: "Время в игре", resources: "Ресурсы", pvp: "PvP убийства", player: "Игрок", anonymous: "Игрок без имени", loading: "Загружаем статистику…", empty: "Публичных данных пока нет. Игроки появятся здесь после отдельного разрешения на публикацию в личном кабинете.", error: "Статистика пока недоступна. Загляни позже.", wipeHistory: "Архив вайпов", currentPeriod: "Текущий период", rank: "Место", hours: "ч", days: "д", updated: "Обновление автоматически раз в минуту." },
  en: { title: "Player statistics", subtitle: "Rusty.Lub EU Medium leaderboard. Only players who separately enable publication in their account are shown.", current: "Current wipe", alltime: "All time", kills: "Kills", deaths: "Deaths", kd: "K/D", playtime: "Playtime", resources: "Resources", pvp: "PvP kills", player: "Player", anonymous: "Anonymous player", loading: "Loading statistics…", empty: "No public data yet. Players appear here only after they separately enable publication in their account.", error: "Statistics are not available yet. Check back later.", wipeHistory: "Wipe archive", currentPeriod: "Current period", rank: "Rank", hours: "h", days: "d", updated: "Automatically refreshed every minute." }
} as const;

function formatPlaytime(seconds: number, lang: "ru" | "en") {
  const hours = Math.floor(Math.max(0, seconds) / 3600);
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  const t = labels[lang];
  return days > 0 ? days + t.days + " " + rest + t.hours : hours + t.hours;
}

export default function PlayerLeaderboard({ lang }: Props) {
  const t = labels[lang];
  const [scope, setScope] = useState<Scope>("current");
  const [sort, setSort] = useState<Sort>("kills");
  const [wipeId, setWipeId] = useState("");
  const [players, setPlayers] = useState<Player[]>([]);
  const [wipes, setWipes] = useState<Wipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [activityRows,setActivityRows]=useState<{displayName:string;activityPoints:number}[]>([]);

  useEffect(()=>{let active=true;fetch(API_BASE+"/public/leaderboard",{cache:"no-store"}).then(async r=>{if(!r.ok)throw new Error("unavailable");return r.json();}).then(d=>{if(active)setActivityRows(Array.isArray(d.players)?d.players:[]);}).catch(()=>{if(active)setActivityRows([]);});return()=>{active=false;};},[]);

  useEffect(() => {
    let active = true;
    const loadWipes = async () => {
      try {
        const user = auth?.currentUser;
        if (!user) throw new Error("owner_auth_required");
        const token = await user.getIdToken();
        const response = await fetch(API_BASE + "/public/player-stats/wipes", { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
        if (!response.ok) throw new Error("unavailable");
        const data = await response.json() as { wipes?: Wipe[] };
        if (active) setWipes(Array.isArray(data.wipes) ? data.wipes : []);
      } catch { if (active) setWipes([]); }
    };
    void loadWipes();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ scope, sort, limit: "50" });
        if (scope === "current" && wipeId) params.set("wipeId", wipeId);
        const user = auth?.currentUser;
        if (!user) throw new Error("owner_auth_required");
        const token = await user.getIdToken();
        const response = await fetch(API_BASE + "/public/player-stats?" + params.toString(), { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
        if (!response.ok) throw new Error("unavailable");
        const data = await response.json() as StatsResponse;
        if (data.consentRequired !== true || !Array.isArray(data.players)) throw new Error("consent_gate_not_active");
        if (active) { setPlayers(data.players); setFailed(false); }
      } catch {
        if (active) { setPlayers([]); setFailed(true); }
      } finally { if (active) setLoading(false); }
    };
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [scope, sort, wipeId]);

  const selectedWipe = useMemo(() => wipes.find((wipe) => wipe.wipeId === wipeId), [wipes, wipeId]);
  const sortOptions: { value: Sort; label: string }[] = [
    { value: "kills", label: t.kills }, { value: "pvpKills", label: t.pvp }, { value: "deaths", label: t.deaths },
    { value: "playtimeSeconds", label: t.playtime }, { value: "resourcesGathered", label: t.resources }
  ];

  return <><section className="player-stats"><div className="player-stats-heading"><h2>{lang==="ru"?"Топ игроков сезона по активности":"Season activity leaderboard"}</h2></div><div className="table-responsive"><table className="table table-vcenter"><thead><tr><th>#</th><th>{lang==="ru"?"Игрок":"Player"}</th><th>{lang==="ru"?"Поинты":"Points"}</th></tr></thead><tbody>{activityRows.map((p,i)=><tr key={p.displayName+"-"+i}><td>{i+1}</td><td>{p.displayName}</td><td>{p.activityPoints.toLocaleString()}</td></tr>)}</tbody></table></div><p className="text-secondary small">{lang==="ru"?"Поинты — развлекательный рейтинг, не имеющий денежной стоимости.":"Points have no monetary value."}</p></section><section className="player-stats" aria-label={t.title}>
    <div className="player-stats-heading">
      <div className="stats-scope" role="group" aria-label={lang === "ru" ? "Период статистики" : "Statistics period"}>
        <button type="button" className={scope === "current" ? "is-active" : ""} onClick={() => { setScope("current"); setWipeId(""); }}>{t.current}</button>
        <button type="button" className={scope === "alltime" ? "is-active" : ""} onClick={() => { setScope("alltime"); setWipeId(""); }}>{t.alltime}</button>
      </div>
    </div>
    {scope === "current" && wipes.length > 0 && <div className="stats-archive">
      <label htmlFor="stats-wipe">{t.wipeHistory}</label>
      <select id="stats-wipe" value={wipeId} onChange={(event) => setWipeId(event.target.value)}>
        <option value="">{t.currentPeriod}</option>
        {wipes.map((wipe) => <option key={wipe.wipeId} value={wipe.wipeId}>{wipe.label}{wipe.kind === "global" ? " · Global" : wipe.kind === "map" ? " · Map" : ""}</option>)}
      </select>
      {selectedWipe?.startedAt && <span>{new Intl.DateTimeFormat(lang === "ru" ? "ru-RU" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(selectedWipe.startedAt))}</span>}
    </div>}
    <div className="stats-sort" role="group" aria-label={lang === "ru" ? "Сортировка" : "Sort by"}>
      {sortOptions.map((option) => <button key={option.value} type="button" className={sort === option.value ? "is-active" : ""} onClick={() => setSort(option.value)}>{option.label}</button>)}
    </div>
    {loading ? <div className="server-card stats-message" role="status">{t.loading}</div>
      : failed ? <div className="server-card stats-message" role="status">{t.error}</div>
      : players.length === 0 ? <div className="server-card stats-message">{t.empty}</div>
      : <div className="stats-table-wrap"><table className="stats-table">
          <thead><tr><th>{t.rank}</th><th>{t.player}</th><th>{t.kills}</th><th>{t.deaths}</th><th>{t.kd}</th><th>{t.playtime}</th><th>{t.resources}</th><th>{t.pvp}</th></tr></thead>
          <tbody>{players.map((player, index) => <tr key={player.steamId64 || player.displayName + "-" + index}>
            <td className="stats-rank">{index + 1}</td>
            <td>{player.steamId64
              ? <a href={"https://steamcommunity.com/profiles/" + player.steamId64} target="_blank" rel="noreferrer">{player.displayName === "__anonymous__" ? t.anonymous : player.displayName}</a>
              : player.displayName === "__anonymous__" ? t.anonymous : player.displayName}</td>
            <td>{player.kills ?? "—"}</td><td>{player.deaths ?? "—"}</td><td>{player.kd == null ? "—" : player.kd.toFixed(2)}</td>
            <td>{player.playtimeSeconds == null ? "—" : formatPlaytime(player.playtimeSeconds, lang)}</td><td>{player.resourcesGathered == null ? "—" : player.resourcesGathered.toLocaleString(lang === "ru" ? "ru-RU" : "en-GB")}</td><td>{player.pvpKills ?? "—"}</td>
          </tr>)}</tbody>
        </table></div>}
    <p className="stats-footnote">{t.updated}</p>
  </section></>;
}
