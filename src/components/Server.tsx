import { useEffect, useState } from "react";
import { formatNextWipe, getNextWipe, getUpcomingWipes } from "../config/site";
import ServerStatus from "./ServerStatus";
import OnlineCount from "./OnlineCount";
import { usePublicSiteConfig, type PublicWipe } from "../config/publicSite";

export type Lang = "ru" | "en";
type Server = {
  id: string; slug: string; name: string; host: string; port: number;
  address: string; maxPlayers: number; region: string; map: string;
  rates: string; teamLimit: number; wipe: string; statusAvailable: boolean;
  battlemetricsId: string; rustMapsUrl?: string; rustMapsImageUrl?: string;
};
const hasStatus = Boolean(import.meta.env.VITE_API_BASE_URL?.trim());
const RUSTMAPS_URL = "https://rustmaps.com/map/3750_1016260499";
const RUSTMAPS_EMBED_IMAGE = "https://content.rustmaps.com/maps/291/ad65666e9dc347d1a93d9c5c99f72839/map_icons.png";

function remoteWipeLabel(wipe: PublicWipe, locale: string) {
  const date = new Intl.DateTimeFormat(locale, {
    timeZone: "Europe/Moscow", day: "numeric", month: "long", year: "numeric",
  }).format(wipe.scheduledAt);
  const time = new Intl.DateTimeFormat(locale, {
    timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(wipe.scheduledAt);
  return { date, time };
}

export function ConnectBox({ server, lang, play = true }: { server: Server; lang: Lang; play?: boolean }) {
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
    {play && <a className="btn btn-red" href={"steam://connect/" + server.address}>{en ? "Play through Steam" : "Играть через Steam"}</a>}
  </div>;
}

export function BattleMetricsLinks({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const { server } = usePublicSiteConfig();
  const id = server.battlemetricsId;
  return <div className="battlemetrics-links" style={{ display: "flex", flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 14, marginTop: 22, width: "100%" }}>
    <a href={"https://battlemetrics.ru/game/rust/server/" + id + "?from=widget"} target="_blank" rel="noreferrer" aria-label={en ? "Open Rusty.Lub EU Medium on BattleMetrics" : "Открыть Rusty.Lub EU Medium на BattleMetrics"} style={{ display: "block", flex: "1 1 320px", width: "100%", maxWidth: 560 }}>
      <img src={"https://battlemetrics.ru/w/560/" + id + "-light-ff5d6e.svg"} alt="Rusty.Lub EU Medium" width="560" style={{ display: "block", width: "100%", maxWidth: 560, height: "auto" }} />
    </a>
    <a href={"steam://connect/" + server.address} aria-label={en ? "Connect to Rusty.Lub EU Medium" : "Подключиться к Rusty.Lub EU Medium"} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "0 0 auto" }}>
      <img src={"https://battlemetrics.ru/w/connect/" + id + "-light.svg"} alt={en ? "Connect" : "Подключиться"} width="160" style={{ display: "block", width: 160, maxWidth: "100%", height: "auto" }} />
    </a>
  </div>;
}

export function NextWipe({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const { wipes, hasWipeRecords } = usePublicSiteConfig();
  const remote = wipes[0];
  if (!remote && hasWipeRecords) return <p className="next-wipe">{en ? "No upcoming wipe is scheduled." : "Следующий вайп пока не запланирован."}</p>;
  if (remote) {
    const label = remoteWipeLabel(remote, en ? "en-GB" : "ru-RU");
    return <p className="next-wipe">{en ? (remote.type === "global" ? "Next Global wipe: " : "Next map wipe: ") : (remote.type === "global" ? "Следующий Global wipe: " : "Следующий вайп карты: ")}<strong>{label.date}, {label.time} {en ? "Moscow time" : "МСК"}</strong></p>;
  }
  const wipe = formatNextWipe(en ? "en-GB" : "ru-RU");
  return <p className="next-wipe">{en ? (wipe.kind === "global" ? "Next Global wipe: " : "Next map wipe: ") : (wipe.kind === "global" ? "Следующий Global wipe: " : "Следующий вайп карты: ")}<strong suppressHydrationWarning>{wipe.date.replace(/\s?г\.$/, "")}, {wipe.time.replace("MSK", en ? "Moscow time" : "МСК")}</strong></p>;
}

// Rendered only in the browser, so the prerendered page never shows a stale number.
export function WipeCountdown({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const { wipes, hasWipeRecords } = usePublicSiteConfig();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const update = () => setNow(new Date());
    update();
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!now || (hasWipeRecords && !wipes.length)) return null;
  const wipe = getNextWipe(now);
  const target = wipes[0]?.scheduledAt ?? (wipe.date.getTime() + (wipe.hour - 3) * 3_600_000);
  const totalSeconds = Math.max(0, Math.floor((target - now.getTime()) / 1_000));
  const parts = [
    [Math.floor(totalSeconds / 86400), en ? "days" : "дн."],
    [Math.floor(totalSeconds / 3600) % 24, en ? "hours" : "ч"],
    [Math.floor(totalSeconds / 60) % 60, en ? "min" : "мин"],
    [totalSeconds % 60, en ? "sec" : "сек"],
  ];
  return <div className="countdown" aria-live="off">{parts.map(([value, unit]) => <span key={unit}><b>{String(value).padStart(2, "0")}</b> {unit}</span>)}</div>;
}

export function WipeBanner({ lang, href }: { lang: Lang; href: string }) {
  const en = lang === "en";
  const { wipes, hasWipeRecords } = usePublicSiteConfig();
  const remote = wipes[0];
  if (!remote && hasWipeRecords) return null;
  if (remote) {
    const label = remoteWipeLabel(remote, en ? "en-GB" : "ru-RU");
    return <a className="wipe-banner" href={href}>{en ? (remote.type === "global" ? "Next Global wipe: " : "Next map wipe: ") : (remote.type === "global" ? "Следующий Global wipe: " : "Следующий вайп карты: ")}{label.date}, {label.time} {en ? "Moscow time" : "МСК"}</a>;
  }
  const wipe = formatNextWipe(en ? "en-GB" : "ru-RU");
  return <a className="wipe-banner" href={href} suppressHydrationWarning>{en ? (wipe.kind === "global" ? "Next Global wipe: " : "Next map wipe: ") : (wipe.kind === "global" ? "Следующий Global wipe: " : "Следующий вайп карты: ")}{wipe.date.replace(/\s?г\.$/, "")}, {wipe.time.replace("MSK", en ? "Moscow time" : "МСК")}</a>;
}

export function ServerFacts({ server, lang }: { server: Server; lang: Lang }) {
  const en = lang === "en";
  const rows = [
    [en ? "Mode" : "Режим", server.rates],
    [en ? "Map" : "Карта", en ? server.map : "Процедурная"],
    [en ? "Team limit" : "Команда", en ? `up to ${server.teamLimit} players` : `до ${server.teamLimit} человек`],
    [en ? "Slots" : "Слоты", String(server.maxPlayers)],
    [en ? "Region" : "Регион", en ? server.region : "Европа"],
    [en ? "Wipe" : "Вайп", en ? "Twice a month" : "Два раза в месяц"],
  ];
  return <dl className="facts">{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

export function ServerList({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const prefix = en ? "/en" : "";
  const { server } = usePublicSiteConfig();
  return <ul className="server-list">{[server].map((server) => <li key={server.id}>
    <div>
      <h2><a href={prefix + "/servers/" + server.slug}>{server.name}</a></h2>
      <p>{en ? `Vanilla x1, Europe, teams up to ${server.teamLimit}, ${server.maxPlayers} slots` : `Vanilla x1, Европа, команды до ${server.teamLimit}, ${server.maxPlayers} слотов`}</p>
      <OnlineCount id={currentServer.battlemetricsId} lang={lang} />
      <NextWipe lang={lang} />
      {hasStatus && currentServer.statusAvailable && <ServerStatus language={lang} />}
    </div>
    <div className="server-list-actions">
      <a className="btn btn-red" href={"steam://connect/" + server.address}>{en ? "Play" : "Играть"}</a>
      <a className="btn btn-ghost" href={prefix + "/servers/" + server.slug}>{en ? "Map and connection" : "Карта и подключение"}</a>
    </div>
  </li>)}</ul>;
}

export function ServerShowcase({ server, lang }: { server: Server; lang: Lang }) {
  const en = lang === "en";
  const { server: liveServer } = usePublicSiteConfig();
  const currentServer = server.id === liveServer.id ? liveServer : server;
  const mapUrl = currentServer.rustMapsUrl || RUSTMAPS_URL;
  const mapImage = currentServer.rustMapsImageUrl || RUSTMAPS_EMBED_IMAGE;
  return <>
    <section className="showcase">
      <div className="showcase-info">
        <h1>{currentServer.name}</h1>
        <p className="showcase-lead">{en ? "European vanilla x1, no gameplay plugins." : "Европейский Vanilla x1 без игровых плагинов."}</p>
        <OnlineCount id={currentServer.battlemetricsId} lang={lang} />
        {hasStatus && currentServer.statusAvailable && <ServerStatus language={lang} />}
        <NextWipe lang={lang} />
        <WipeCountdown lang={lang} />
        <ConnectBox server={currentServer} lang={lang} />
        <BattleMetricsLinks lang={lang} />
      </div>
      <figure className="showcase-map">
        <a href={mapUrl} target="_blank" rel="noreferrer"><img src={mapImage} width="1200" height="1200" alt={en ? "Current server map" : "Текущая карта сервера"} /></a>
        <figcaption><a href={mapUrl} target="_blank" rel="noreferrer">{en ? "Open the full map on RustMaps" : "Открыть полную карту на RustMaps"}</a></figcaption>
      </figure>
    </section>
    <section className="content-section">
      <h2>{en ? "What the server is like" : "Что за сервер"}</h2>
      <p>{en ? "Classic Vanilla gameplay with no gameplay plugins or boosted rates. No donations. Clans and alliances are allowed; one team can have up to 12 players." : "Классический Vanilla без игровых плагинов и повышенных рейтов. Без доната. Кланы и альянсы разрешены, в одной команде — до 12 игроков."}</p>
      <ServerFacts server={currentServer} lang={lang} />
    </section>
  </>;
}

export function WipeDays({ lang }: { lang: Lang }) {
  const en = lang === "en";
  return <>
    <dl className="wipe-days">
      <div><dt>{en ? "1st Thu" : "1-й чт"}</dt><dd><strong>Global wipe</strong>{en ? "First Thursday of the month, with the game update. Blueprints are reset." : "Первый четверг месяца, вместе с обновлением игры. Чертежи сбрасываются."}</dd></div>
      <div><dt>{en ? "3rd Thu" : "3-й чт"}</dt><dd><strong>{en ? "Map wipe" : "Вайп карты"}</strong>{en ? "Third Thursday, two weeks after the global wipe. Blueprints stay." : "Третий четверг, через две недели после Global. Чертежи остаются."}</dd></div>
    </dl>
    <p>{en ? "22:00 Moscow time in winter and 21:00 in summer. Changes are announced on Discord." : "Зимой — 22:00 МСК, летом — 21:00 МСК. О переносах сообщаем в Discord."}</p>
  </>;
}

export function UpcomingWipes({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const { wipes, hasWipeRecords } = usePublicSiteConfig();
  const fallback = hasWipeRecords ? [] : getUpcomingWipes(6);
  const format = new Intl.DateTimeFormat(en ? "en-GB" : "ru-RU", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
  });
  return <div className="upcoming-wipes">
    <h2>{en ? "Coming dates" : "Ближайшие даты"}</h2>
    {hasWipeRecords && !wipes.length ? <p>{en ? "No upcoming wipes are scheduled." : "Предстоящих вайпов пока нет."}</p> : <ul>{wipes.length ? wipes.map(wipe => {
      const label = remoteWipeLabel(wipe, en ? "en-GB" : "ru-RU");
      return <li key={wipe.id}>
        <span>{label.date}, {label.time} {en ? "Moscow time" : "МСК"}</span>
        <strong>{wipe.type === "global" ? "Global wipe" : (en ? "Map wipe" : "Вайп карты")}</strong>
      </li>;
    }) : fallback.map(wipe => <li key={wipe.date.toISOString()}>
      <span>{format.format(wipe.date)}</span>
      <strong>{wipe.kind === "global" ? "Global wipe" : (en ? "Map wipe" : "Вайп карты")}</strong>
    </li>)}</ul>
  </div>;
}

export function ServerOverview({ server, lang }: { server: Server; lang: Lang }) {
  const en = lang === "en";
  const { server: liveServer } = usePublicSiteConfig();
  const currentServer = server.id === liveServer.id ? liveServer : server;
  const mapUrl = currentServer.rustMapsUrl || RUSTMAPS_URL;
  const mapImage = currentServer.rustMapsImageUrl || RUSTMAPS_EMBED_IMAGE;
  return <article className="server-card server-overview">
    <div className="server-overview-heading">
      <div>
        <p className="eyebrow">RUSTY.LUB · EU MEDIUM</p>
        <h2>{currentServer.name}</h2>
        <p>{en
          ? "Classic Rust Vanilla x1: standard gathering and crafting rates, no paid items or gameplay advantages."
          : "Классический Rust Vanilla x1: стандартные рейты добычи и крафта, никаких платных предметов и игровых преимуществ."}</p>
      </div>
    </div>
    <div className="server-overview-toolbar">
      <figure className="server-overview-map">
        <a href={mapUrl} target="_blank" rel="noreferrer">
          <img src={mapImage} width="1200" height="1200" loading="lazy" alt={en ? "Rusty.Lub current server map on RustMaps" : "Мини-карта Rusty.Lub на RustMaps"} />
        </a>
        <figcaption><a href={mapUrl} target="_blank" rel="noreferrer">{en ? "RustMaps" : "Rust Maps"}</a></figcaption>
      </figure>
      <BattleMetricsLinks lang={lang} />
    </div>
    <div className="server-overview-details">
      <div>
        <h3>{en ? "Server settings" : "Параметры сервера"}</h3>
        <ServerFacts server={currentServer} lang={lang} />
        <p className="server-overview-rules">{en
          ? "Clans and alliances are allowed. A single team can have up to 12 players."
          : "Кланы и союзы разрешены. В одной команде — до 12 игроков."}</p>
      </div>
      <div>
        <h3>{en ? "Two wipes a month" : "Два вайпа в месяц"}</h3>
        <WipeDays lang={lang} />
        <a className="text-link" href={(en ? "/en" : "") + "/wipes"}>{en ? "Full wipe schedule" : "Полное расписание вайпов"}</a>
      </div>
    </div>
  </article>;
}

export function Home({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const prefix = en ? "/en" : "";
  const { server } = usePublicSiteConfig();
  return <>
    <section className="hero">
      <h1>{en ? "Welcome to Rusty.Lub" : "Добро пожаловать на Rusty.Lub"}</h1>
      <p>{en ? "Classic Vanilla with no gameplay-altering plugins. X1 rates, teams of up to 12, alliances allowed." : "Классический Vanilla без плагинов и упрощений. Рейты X1, команды до 12 игроков, союзы разрешены."}</p>
      <div className="hero-actions">
        <a className="btn btn-red" href={"steam://connect/" + server.address}>{en ? "Play" : "Играть"}</a>
        <a className="btn btn-ghost" href="https://discord.gg/rustylub" target="_blank" rel="noreferrer">{en ? "Join Discord" : "Зайти в Discord"}</a>
      </div>
    </section>
    <section className="content-section">
      <ServerOverview server={server} lang={lang} />
    </section>
    <section className="content-section">
      <h2>{en ? "Three rules" : "Три правила"}</h2>
      <div className="rules-grid">
        <div><h3>{en ? "No cheats" : "Без читов"}</h3><p>{en ? "Cheats and third-party software that give an unfair advantage are prohibited." : "Читы и сторонние программы, дающие нечестное преимущество, запрещены."}</p></div>
        <div><h3>{en ? "No harassment" : "Без травли"}</h3><p>{en ? "No harassment, threats or targeted abuse." : "Нельзя травить, угрожать и целенаправленно оскорблять игроков."}</p></div>
        <div><h3>{en ? "Teams up to 12" : "Команда до 12"}</h3><p>{en ? "Clans and alliances are allowed, one team holds up to 12 players." : "Кланы и альянсы разрешены, в одной команде не больше 12 человек."}</p></div>
      </div>
      <a className="text-link" href={prefix + "/rules"}>{en ? "All community rules" : "Все правила"}</a>
    </section>
  </>;
}
