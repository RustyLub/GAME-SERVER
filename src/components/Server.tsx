import { useState } from "react";
import { SITE_CONFIG, formatNextWipe } from "../config/site";
import ServerStatus from "./ServerStatus";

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
  return <p className="next-wipe">{en ? (wipe.kind === "global" ? "Next Global wipe: " : "Next map wipe: ") : (wipe.kind === "global" ? "Следующий Global wipe: " : "Следующий вайп карты: ")}<strong suppressHydrationWarning>{wipe.date.replace(/\\s?г\\.$/, "")}, {wipe.time.replace("MSK", en ? "Moscow time" : "МСК")}</strong></p>;
}

export function ServerFacts({ server, lang }: { server: Server; lang: Lang }) {
  const en = lang === "en";
  const rows = [
    [en ? "Mode" : "Режим", "Vanilla x1"],
    [en ? "Map" : "Карта", en ? "Procedural" : "Процедурная"],
    [en ? "Team limit" : "Команда", en ? `up to ${server.teamLimit} players` : `до ${server.teamLimit} человек`],
    [en ? "Slots" : "Слоты", String(server.maxPlayers)],
    [en ? "Region" : "Регион", en ? "Europe" : "Европа"],
    [en ? "Wipe" : "Вайп", en ? "Global on the 7th · map on the 22nd" : "Global — 7-го · карта — 22-го"],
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
    <section className="hero">
      <div className="hero-copy">
        <h1>{server.name}</h1>
        <p className="hero-lead">{en ? "Classic European Rust server. Vanilla x1, no donations or plugins, teams up to 12, alliances allowed, 200 slots. Two wipes per month." : "Классический европейский Rust. Vanilla x1, без доната и плагинов, команды до 12 игроков, альянсы разрешены, 200 слотов. Два вайпа в месяц."}</p>
        {hasStatus && <ServerStatus language={lang} />}
        <ConnectBox server={server} lang={lang} />
        <NextWipe lang={lang} />
      </div>
      <img className="hero-logo" src="/brand/rustylub-logo.jpeg" width="1280" height="853" alt={en ? "Rusty.Lub logo" : "Логотип Rusty.Lub"} />
    </section>
    <section className="content-section split">
      <IslandMap lang={lang} />
      <div><h2>{en ? "What the server is like" : "Что за сервер"}</h2>
        <p>{en ? "Classic Vanilla gameplay with no gameplay plugins or boosted rates. No donations. Clans and alliances are allowed; one team can have up to 12 players." : "Классический Vanilla без игровых плагинов и повышенных рейтов. Без доната. Кланы и альянсы разрешены, в одной команде — до 12 игроков."}</p>
        <ServerFacts server={server} lang={lang} />
      </div>
    </section>
    <section className="content-section">
      <h2>{en ? "Three rules" : "Три правила"}</h2>
      <div className="rules-grid">
        <div><h3>{en ? "No cheats" : "Без читов"}</h3><p>{en ? "Cheats and third-party software that give an unfair advantage are prohibited." : "Читы и сторонние программы, дающие нечестное преимущество, запрещены."}</p></div>
        <div><h3>{en ? "No harassment" : "Без травли"}</h3><p>{en ? "No harassment, threats or targeted abuse." : "Нельзя травить, угрожать и целенаправленно оскорблять игроков."}</p></div>
        <div><h3>{en ? "Teams up to 12" : "Команда до 12"}</h3><p>{en ? "Clans and alliances are allowed, one team holds up to 12 players." : "Кланы и альянсы разрешены, в одной команде не больше 12 человек."}</p></div>
      </div>
      <a className="text-link" href={prefix + "/rules"}>{en ? "Community rules" : "Правила сообщества"}</a>
    </section>
    <section className="content-section discord-band">
      <div><h2>{en ? "Announcements and teammates are on Discord" : "Объявления и тиммейты — в Discord"}</h2><p>{en ? "Wipe changes, server news and help from the admins." : "Переносы вайпов, новости сервера и помощь администрации."}</p></div>
      <a className="btn btn-ghost" href="https://discord.gg/rustylub" target="_blank" rel="noreferrer">{en ? "Join Discord" : "Зайти в Discord"}</a>
    </section>
  </>;
}
