import { useEffect, useState } from "react";

type Props = { id: string; host: string; lang: "ru" | "en" };
type Online = { players: number; maxPlayers: number; online: boolean };

// Player count from BattleMetrics' public API, refreshed every two minutes.
export default function OnlineCount({ id, host, lang }: Props) {
  const en = lang === "en";
  const [data, setData] = useState<Online | null>(null);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch("https://api.battlemetrics.com/servers/" + id);
        if (!response.ok) throw new Error("unavailable");
        const info = (await response.json())?.data?.attributes;
        if (typeof info?.players !== "number" || typeof info.maxPlayers !== "number" || (info.ip && info.ip !== host)) throw new Error("unexpected data");
        if (active) setData({ players: info.players, maxPlayers: info.maxPlayers, online: info.status === "online" });
      } catch { if (active) setData(null); }
    };
    void load();
    const timer = window.setInterval(() => void load(), 120_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [id, host]);

  return <p className={"online-count" + (data ? (data.online ? " is-online" : " is-offline") : "")}>
    {data && <span role="status"><i aria-hidden="true" />{data.online
      ? <>{en ? "Players online: " : "Игроков онлайн: "}<b>{data.players}</b> / {data.maxPlayers}</>
      : (en ? "Server is offline" : "Сервер не в сети")}</span>}
    <a href={"https://www.battlemetrics.com/servers/rust/" + id} target="_blank" rel="noreferrer">{en ? "Statistics on BattleMetrics" : "Статистика на BattleMetrics"}</a>
  </p>;
}
