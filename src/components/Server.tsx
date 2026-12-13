import { useEffect, useState } from "react";
import { SITE_CONFIG, formatNextWipe, getNextWipe } from "../config/site";
import ServerStatus from "./ServerStatus";
import OnlineCount from "./OnlineCount";

export type Lang = "ru" | "en";
type Server = (typeof SITE_CONFIG.servers)[number];
const hasStatus = Boolean(import.meta.env.VITE_API_BASE_URL?.trim());
const RUSTMAPS_URL = "https://rustmaps.com/map/3750_1016260499";
const RUSTMAPS_EMBED_IMAGE = "https://content.rustmaps.com/maps/291/ad65666e9dc347d1a93d9c5c99f72839/map_icons.png";

export function ConnectBox({ server, lang }: { server: Server; lang: Lang }) {
  const en = lang === "en";
  const command = "client.connect " + server.address;
  const [copied, setCopied] = useState<"" | "ok" | "fail">("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(command); setCopied("ok"); }
    catch { setCopied("fail"); }
  };
  return <div className="connect">
    <p>{en ? "Press F1 in Rust and paste:" : "Нажми F1 в игре и вставь:"}</p>
    <div className="connect-line"><code>{command}</code><button type="button" onClick={() => void copy()}>{copied === "ok" ? (en ? "Copied" : "Скопировано") : (en ? "Copy" : "Копировать")}</button></div>
    {copied === "fail" && <p role="alert">{en ? "Could not copy. Select the command and copy it manually." : "Не получилось скопировать. Выдели команду и скопируй вручную."}</p>}
    <a className="btn btn-red" href={"steam://connect/" + server.address}>{en ? "Play through Steam" : "Играть через Steam"}</a>
  </div>;
}

export function NextWipe({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const wipe = formatNextWipe(en ? "en-GB" : "ru-RU");
  return <p className="next-wipe">{en ? (wipe.kind === "global" ? "Next Global wipe: " : "Next map wipe: ") : (wipe.kind === "global" ? "Следующий Global wipe: " : "Следующий вайп карты: ")}<strong suppressHydrationWarning>{wipe.date.replace(/\s?г\.$/, "")}, {wipe.time.replace("MSK", en ? "Moscow time" : "МСК")}</strong></p>;
}

// Rendered only in the browser, so the prerendered page never shows a stale number.
export function WipeCountdown({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!now) return null;
  const wipe = getNextWipe(now);
  const totalSeconds = Math.max(0, Math.floor((wipe.date.getTime() + (wipe.hour - 3) * 3_600_000 - now.getTime()) / 1_000));
  const parts = [
    [Math.floor(totalSeconds / 86400), en ? "days" : "дн."],
    [Math.floor(totalSeconds / 3600) % 24, en ? "hours" : "ч"],
    [Math.floor(totalSeconds / 60) % 60, en ? "min" : "мин"],
    [totalSeconds % 60, en ? "sec" : "сек"],
  ];
  return <div className="countdown" aria-live="off">{parts.map(([value, unit]) => <span key={unit}><b>{String(value).padStart(2, "0")}</b> {unit}</span>)}</div>;
}

export function ServerFacts({ server, lang }: { server: Server; lang: Lang }) {
  const en = lang === "en";
  const rows = [
    [en ? "Mode" : "Режим", "Vanilla x1"],
    [en ? "Map" : "Карта", en ? "Procedural" : "Процедурная"],
    [en ? "Team limit" : "Команда", en ? `up to ${server.teamLimit} players` : `до ${server.teamLimit} человек`],
    [en ? "Slots" : "Слоты", String(server.maxPlayers)],
    [en ? "Region" : "Регион", en ? "Europe" : "Европа"],
    [en ? "Wipe" : "Вайп", en ? "Global on the 7th · map on the 24th" : "Global — 7-го · карта — 24-го"],
  ];
  return <dl className="facts">{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

export function IslandMap({ lang }: { lang: Lang }) {
  const en = lang === "en";
  return <figure className="island">
    <a href={RUSTMAPS_URL} target="_blank" rel="noreferrer" aria-label={en ? "Open the current Rusty.Lub map on RustMaps" : "Открыть актуальную карту Rusty.Lub на RustMaps"}>
      <img src={RUSTMAPS_EMBED_IMAGE} width="1200" height="1200" loading="lazy" alt={en ? "Current Rusty.Lub server map, size 3750, seed 1016260499" : "Текущая карта сервера Rusty.Lub, размер 3750, seed 1016260499"} />
    </a>
    <figcaption>{en ? "Current server map · 3750 · seed 1016260499 · Open full map on RustMaps." : "Текущая карта сервера · 3750 · seed 1016260499 · Открыть полную карту на RustMaps."}</figcaption>
  </figure>;
}

export function ServerList({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const prefix = en ? "/en" : "";
  return <ul className="server-list">{SITE_CONFIG.servers.map((server) => <li key={server.id}>
    <div><h2>{server.name}</h2><p>{en ? `Europe, vanilla x1, procedural map, teams up to ${server.teamLimit}, ${server.maxPlayers} slots` : `Европа, vanilla x1, процедурная карта, команды до ${server.teamLimit}, ${server.maxPlayers} слотов`}</p>{hasStatus && server.statusAvailable && <ServerStatus language={lang} />}</div>
    <a className="btn btn-ghost" href={prefix + "/servers/" + server.slug}>{en ? "Details and connection" : "Подробнее и подключение"}</a>
  </li>)}</ul>;
}

export function Home({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const prefix = en ? "/en" : "";
  const server = SITE_CONFIG.server;
  return <>
    <section className="hero hero-compact">
      <p className="eyebrow">RUSTY.LUB · EUROPE</p>
      <h1>{en ? "Classic Rust. No compromises." : "Классический Rust. Без компромиссов."}</h1>
      <p className="hero-lead">{en ? "Vanilla x1 · No donations · No gameplay plugins" : "Vanilla x1 · Без доната · Без игровых плагинов"}</p>
      <div className="hero-actions">
        <a className="btn btn-red" href="#server">{en ? "Connect to server" : "Подключиться"}</a>
        <a className="btn btn-ghost" href={prefix + "/wipes"}>{en ? "Wipe schedule" : "Расписание вайпов"}</a>
      </div>
    </section>
    <section className="content-section home-server" id="server">
      <article className="server-feature">
        <div className="server-feature-body">
          <div className="server-live-heading"><h2><a href={prefix + "/servers/" + server.slug}>{server.name}</a></h2><OnlineCount id={server.battlemetricsId} host={server.host} lang={lang} /></div>
          <p>{en ? `Vanilla x1 · Teams up to ${server.teamLimit} · ${server.maxPlayers} slots · Europe` : `Vanilla x1 · Команды до ${server.teamLimit} · ${server.maxPlayers} слотов · Европа`}</p>
          <div className="wipe-highlight"><span>{en ? "NEXT WIPE" : "СЛЕДУЮЩИЙ ВАЙП"}</span><NextWipe lang={lang} /><WipeCountdown lang={lang} /></div>
          <ConnectBox server={server} lang={lang} />
          <div className="home-links"><a href={prefix + "/rules"}>{en ? "Rules" : "Правила"}</a><a href="https://discord.gg/rustylub" target="_blank" rel="noreferrer">Discord</a><a href="https://t.me/rustylub" target="_blank" rel="noreferrer">Telegram</a></div>
        </div>
      </article>
    </section>
  </>;
}
