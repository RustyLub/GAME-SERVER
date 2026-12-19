import { useEffect, useState } from "react";
import { SITE_CONFIG, formatNextWipe, getNextWipe, getUpcomingWipes } from "../config/site";
import ServerStatus from "./ServerStatus";
import OnlineCount from "./OnlineCount";
import { NewsSection } from "./SiteNews";
import { useSiteContent } from "../lib/siteContent";
import { usePublicSiteConfig } from "../lib/publicSiteConfig";

export type Lang = "ru" | "en";
type Server = { id: string; slug: string; name: string; host: string; port: number; address: string; maxPlayers: number; region: string; rates: string; teamLimit: number; wipe: string; statusAvailable: boolean; battlemetricsId: string; map: string };
const hasStatus = Boolean(import.meta.env.VITE_API_BASE_URL?.trim());
const RUSTMAPS_URL = "https://rustmaps.com/map/3750_1616269750";
const RUSTMAPS_EMBED_IMAGE = "https://content.rustmaps.com/maps/291/9327d54a462e489e85b4aa93fec2c3fd/map_icons.png";

function configuredWipe(config: ReturnType<typeof usePublicSiteConfig>, lang: Lang) {
  const timestamp = config?.wipeSchedule?.nextWipeAt;
  const date = timestamp ? new Date(timestamp) : null;
  if (!date || Number.isNaN(date.getTime())) return formatNextWipe(lang === "en" ? "en-GB" : "ru-RU");
  const kind = config?.wipeSchedule?.nextWipeKind || "map";
  const dateText = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Moscow" }).format(date);
  const timeText = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/Moscow" }).format(date) + " MSK";
  return { kind, date: dateText, time: timeText };
}
function configuredServer(server: Server, config: ReturnType<typeof usePublicSiteConfig>): Server {
  const value = config?.server;
  if (!value) return server;
  return {
    ...server,
    name: value.serverName || server.name,
    address: value.serverAddress || server.address,
    host: value.serverHost || server.host,
    port: Number(value.serverPort) || server.port,
    maxPlayers: Number(value.maxPlayers) || server.maxPlayers,
    teamLimit: Number(value.teamLimit) || server.teamLimit,
    rates: value.serverMode || server.rates,
    region: value.region || server.region,
    map: value.map || server.map,
  };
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
  const config = usePublicSiteConfig();
  const battleMetricsUrl = config?.server?.battleMetricsUrl || "https://battlemetrics.ru/game/rust/server/54724752?from=widget";
  const connectAddress = config?.server?.serverAddress || SITE_CONFIG.server.address;
  return <div className="battlemetrics-links" style={{ display: "flex", flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 14, marginTop: 22, width: "100%" }}>
    <a href={battleMetricsUrl} target="_blank" rel="noreferrer" aria-label={en ? "Open Rusty.Lub EU Medium on BattleMetrics" : "Открыть Rusty.Lub EU Medium на BattleMetrics"} style={{ display: "block", flex: "1 1 320px", width: "100%", maxWidth: 560 }}>
      <img src="https://battlemetrics.ru/w/560/54724752-light-ff5d6e.svg" alt="Rusty.Lub EU Medium" width="560" style={{ display: "block", width: "100%", maxWidth: 560, height: "auto" }} />
    </a>
    <a href={"steam://connect/" + connectAddress} aria-label={en ? "Connect to Rusty.Lub EU Medium" : "Подключиться к Rusty.Lub EU Medium"} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "0 0 auto" }}>
      <img src="https://battlemetrics.ru/w/connect/54724752-light.svg" alt={en ? "Connect" : "Подключиться"} width="160" style={{ display: "block", width: 160, maxWidth: "100%", height: "auto" }} />
    </a>
  </div>;
}

export function NextWipe({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const config = usePublicSiteConfig();
  const wipe = configuredWipe(config, lang);
  return <p className="next-wipe">{en ? (wipe.kind === "global" ? "Next Global wipe: " : "Next map wipe: ") : (wipe.kind === "global" ? "Следующий Global wipe: " : "Следующий вайп карты: ")}<strong suppressHydrationWarning>{wipe.date.replace(/\s?г\.$/, "")}, {wipe.time.replace("MSK", en ? "Moscow time" : "МСК")}</strong></p>;
}

// Rendered only in the browser, so the prerendered page never shows a stale number.
export function WipeCountdown({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const config = usePublicSiteConfig();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const update = () => setNow(new Date());
    update();
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!now) return null;
  const configuredTarget = config?.wipeSchedule?.nextWipeAt ? Date.parse(config.wipeSchedule.nextWipeAt) : NaN;
  const wipe = getNextWipe(now);
  const target = Number.isFinite(configuredTarget) ? configuredTarget : wipe.date.getTime() + (wipe.hour - 3) * 3_600_000;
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
  const config = usePublicSiteConfig();
  const wipe = configuredWipe(config, lang);
  return <a className="wipe-banner" href={href} suppressHydrationWarning>{en ? (wipe.kind === "global" ? "Next Global wipe: " : "Next map wipe: ") : (wipe.kind === "global" ? "Следующий Global wipe: " : "Следующий вайп карты: ")}{wipe.date.replace(/\s?г\.$/, "")}, {wipe.time.replace("MSK", en ? "Moscow time" : "МСК")}</a>;
}

export function ServerFacts({ server, lang }: { server: Server; lang: Lang }) {
  const en = lang === "en";
  const rows = [
    [en ? "Mode" : "Режим", server.rates],
    [en ? "Map" : "Карта", server.map],
    [en ? "Team limit" : "Команда", en ? `up to ${server.teamLimit} players` : `до ${server.teamLimit} человек`],
    [en ? "Slots" : "Слоты", String(server.maxPlayers)],
    [en ? "Region" : "Регион", en ? server.region : server.region === "Europe" ? "Европа" : server.region],
    [en ? "Wipe" : "Вайп", en ? "Global on the 1st Thursday · map on the 3rd Thursday" : "Global — 1-й четверг · карта — 3-й четверг"],
  ];
  return <dl className="facts">{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

export function ServerList({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const prefix = en ? "/en" : "";
  const config = usePublicSiteConfig();
  const servers = SITE_CONFIG.servers.map((server) => configuredServer(server, config));
  return <ul className="server-list">{servers.map((server) => <li key={server.id}>
    <div>
      <h2><a href={prefix + "/servers/" + server.slug}>{server.name}</a></h2>
      <p>{en ? `${server.rates}, ${server.region}, teams up to ${server.teamLimit}, ${server.maxPlayers} slots` : `${server.rates}, ${server.region === "Europe" ? "Европа" : server.region}, команды до ${server.teamLimit}, ${server.maxPlayers} слотов`}</p>
      <OnlineCount id={server.battlemetricsId} lang={lang} />
      <NextWipe lang={lang} />
      {hasStatus && server.statusAvailable && <ServerStatus language={lang} />}
    </div>
    <div className="server-list-actions">
      <a className="btn btn-red" href={"steam://connect/" + server.address}>{en ? "Play" : "Играть"}</a>
      <a className="btn btn-ghost" href={prefix + "/servers/" + server.slug}>{en ? "Map and connection" : "Карта и подключение"}</a>
    </div>
  </li>)}</ul>;
}

export function ServerShowcase({ server, lang }: { server: Server; lang: Lang }) {
  const en = lang === "en";
  const config = usePublicSiteConfig();
  const activeServer = configuredServer(server, config);
  const mapUrl = RUSTMAPS_URL;
  return <>
    <section className="showcase showcase-premium">
      <div className="showcase-info">
        <p className="eyebrow">{en ? "RUSTY.LUB · EUROPE" : "RUSTY.LUB · ЕВРОПА"}</p>
        <h1>{activeServer.name}</h1>
        <p className="showcase-lead">{en ? "European vanilla x1, no gameplay plugins." : "Европейский Vanilla x1 без игровых плагинов."}</p>
        <div className="showcase-live">
          <OnlineCount id={activeServer.battlemetricsId} lang={lang} />
          {hasStatus && activeServer.statusAvailable && <ServerStatus language={lang} />}
        </div>
        <div className="showcase-wipe">
          <div><span>{en ? "NEXT WIPE" : "СЛЕДУЮЩИЙ ВАЙП"}</span><NextWipe lang={lang} /></div>
          <WipeCountdown lang={lang} />
        </div>
        <ConnectBox server={activeServer} lang={lang} />
        <BattleMetricsLinks lang={lang} />
      </div>
      <aside className="showcase-aside">
        <figure className="showcase-map">
          <a href={mapUrl} target="_blank" rel="noreferrer"><img src={RUSTMAPS_EMBED_IMAGE} width="1200" height="1200" alt={en ? "Current server map" : "Текущая карта сервера"} /></a>
          <figcaption><a href={mapUrl} target="_blank" rel="noreferrer">{en ? "Open the full map on RustMaps" : "Открыть полную карту на RustMaps"}</a></figcaption>
        </figure>
        <div className="showcase-aside-facts">
          <ServerFacts server={activeServer} lang={lang} />
        </div>
      </aside>
    </section>
    <section className="content-section">
      <h2>{en ? "What the server is like" : "Что за сервер"}</h2>
      <p>{en ? "Classic Vanilla gameplay with no gameplay plugins or boosted rates. No donations. Clans and alliances are allowed; one team can have up to 12 players." : "Классический Vanilla без игровых плагинов и повышенных рейтов. Без доната. Кланы и альянсы разрешены, в одной команде — до 12 игроков."}</p>
      <ServerFacts server={activeServer} lang={lang} />
    </section>
  </>;
}

export function WipeDays({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const config = usePublicSiteConfig();
  const globalRule = config?.wipeSchedule?.globalRule || (en ? "First Thursday of the month" : "Первый четверг месяца");
  const mapRule = config?.wipeSchedule?.mapRule || (en ? "Third Thursday of the month" : "Третий четверг месяца");
  return <>
    <dl className="wipe-days">
      <div><dt>{en ? "1st Thu" : "1-й чт"}</dt><dd><strong>Global wipe</strong>{globalRule}{en ? ", with the game update. Blueprints are reset." : ", вместе с обновлением игры. Чертежи сбрасываются."}</dd></div>
      <div><dt>{en ? "3rd Thu" : "3-й чт"}</dt><dd><strong>{en ? "Map wipe" : "Вайп карты"}</strong>{mapRule}{en ? ", two weeks after the global wipe. Blueprints stay." : ", через две недели после Global. Чертежи остаются."}</dd></div>
    </dl>
    <p>{en ? "22:00 Moscow time in winter and 21:00 in summer. Changes are announced on Discord." : "Зимой — 22:00 МСК, летом — 21:00 МСК. О переносах сообщаем в Discord."}</p>
  </>;
}

export function UpcomingWipes({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const [wipes, setWipes] = useState<ReturnType<typeof getUpcomingWipes>>([]);
  useEffect(() => setWipes(getUpcomingWipes(6)), []);
  const format = new Intl.DateTimeFormat(en ? "en-GB" : "ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return <div className="upcoming-wipes">
    <h2>{en ? "Coming dates" : "Ближайшие даты"}</h2>
    <ul>{wipes.map((wipe) => <li key={wipe.date.toISOString()}>
      <span>{format.format(wipe.date)}</span>
      <strong>{wipe.kind === "global" ? "Global wipe" : (en ? "Map wipe" : "Вайп карты")}</strong>
    </li>)}</ul>
  </div>;
}

export function ServerOverview({ server, lang }: { server: Server; lang: Lang }) {
  const en = lang === "en";
  const config = usePublicSiteConfig();
  const activeServer = configuredServer(server, config);
  const mapUrl = RUSTMAPS_URL;
  return <article className="server-card server-overview">
    <div className="server-overview-heading">
      <div>
        <p className="eyebrow">RUSTY.LUB · EU MEDIUM</p>
        <h2>{activeServer.name}</h2>
        <p>{en
          ? "Classic Rust Vanilla x1: standard gathering and crafting rates, no paid items or gameplay advantages."
          : "Классический Rust Vanilla x1: стандартные рейты добычи и крафта, никаких платных предметов и игровых преимуществ."}</p>
      </div>
    </div>
    <div className="server-overview-toolbar">
      <figure className="server-overview-map">
        <a href={mapUrl} target="_blank" rel="noreferrer">
          <img src={RUSTMAPS_EMBED_IMAGE} width="1200" height="1200" loading="lazy" alt={en ? "Rusty.Lub current server map on RustMaps" : "Мини-карта Rusty.Lub на RustMaps"} />
        </a>
        <figcaption><a href={mapUrl} target="_blank" rel="noreferrer">{en ? "RustMaps" : "Rust Maps"}</a></figcaption>
      </figure>
      <BattleMetricsLinks lang={lang} />
    </div>
    <div className="server-overview-details">
      <div>
        <h3>{en ? "Server settings" : "Параметры сервера"}</h3>
        <ServerFacts server={activeServer} lang={lang} />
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
  const config = usePublicSiteConfig();
  const server = configuredServer(SITE_CONFIG.server, config);
  const edited = useSiteContent()?.home;
  const title = (en ? edited?.titleEn : edited?.titleRu) || (en ? "Welcome to Rusty.Lub" : "Добро пожаловать на Rusty.Lub");
  const edtag = en ? edited?.taglineEn : edited?.taglineRu;
  return <>
    <section className="hero hero-premium">
      <div className="hero-copy">
        <p className="eyebrow">RUSTY.LUB · OFFICIAL SERVER</p>
        <h1>{title}</h1>
        <p>{edtag || (en ? "Classic Vanilla with no gameplay-altering plugins. X1 rates, teams of up to 12, alliances allowed." : "Классический Vanilla без плагинов и упрощений. Рейты X1, команды до 12 игроков, союзы разрешены.")}</p>
        <div className="hero-actions">
          <a className="btn btn-red" href={"steam://connect/" + server.address}>{en ? "Play" : "Играть"}</a>
          <a className="btn btn-ghost" href={config?.contacts?.discord || "https://discord.gg/rustylub"} target="_blank" rel="noreferrer">{en ? "Join Discord" : "Зайти в Discord"}</a>
        </div>
        <ul className="hero-meta">
          <li><strong>Vanilla x1</strong><span>{en ? "Mode" : "Режим"}</span></li>
          <li><strong>{en ? "Up to 12" : "До 12"}</strong><span>{en ? "Team size" : "В команде"}</span></li>
          <li><strong>2 {en ? "wipes" : "вайпа"}</strong><span>{en ? "Per month" : "В месяц"}</span></li>
          <li><strong>EU</strong><span>{en ? "Region" : "Регион"}</span></li>
        </ul>
      </div>
    </section>
    <NewsSection lang={lang} />
    <section className="content-section home-overview-section">
      <div className="home-overview-layout">
        <ServerOverview server={server} lang={lang} />
        <aside className="hero-server-rail">
          <div className="hero-server-rail-head"><span>{en ? "LIVE SERVER" : "СЕРВЕР СЕЙЧАС"}</span><strong>{server.name}</strong></div>
          <OnlineCount id={server.battlemetricsId} lang={lang} />
          {hasStatus && server.statusAvailable && <ServerStatus language={lang} />}
          <div className="hero-rail-wipe"><span>{en ? "NEXT WIPE" : "СЛЕДУЮЩИЙ ВАЙП"}</span><NextWipe lang={lang} /><WipeCountdown lang={lang} /></div>
          <ConnectBox server={server} lang={lang} />
        </aside>
      </div>
    </section>
    <section className="content-section home-rules-section">
      <div className="home-section-heading"><p className="eyebrow">{en ? "THE BASICS" : "ОСНОВНОЕ"}</p><h2>{en ? "Three simple principles" : "Три простых правила"}</h2><a className="text-link" href={prefix + "/rules"}>{en ? "All rules" : "Все правила"}</a></div>
      <div className="rules-grid">
        <div><h3>{en ? "No cheats" : "Без читов"}</h3><p>{en ? "Cheats and third-party software that give an unfair advantage are prohibited." : "Читы и сторонние программы, дающие нечестное преимущество, запрещены."}</p></div>
        <div><h3>{en ? "No harassment" : "Без травли"}</h3><p>{en ? "No harassment, threats or targeted abuse." : "Нельзя травить, угрожать и целенаправленно оскорблять игроков."}</p></div>
        <div><h3>{en ? "Teams up to 12" : "Команда до 12"}</h3><p>{en ? "Clans and alliances are allowed, one team holds up to 12 players." : "Кланы и альянсы разрешены, в одной команде не больше 12 человек."}</p></div>
      </div>
    </section>
  </>;
}
