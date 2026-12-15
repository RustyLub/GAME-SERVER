import { useEffect, useState, type ReactNode } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "./lib/firebase";
import { SITE_CONFIG, isNoindexRoute } from "./config/site";
import { WipeBanner } from "./components/Server";
import {
  HomePage, ServersPage, ServerDetailsPage, WipesPage, RulesPage, SupportPage, PrivacyPage, CookiesPage, TermsPage,
  AccountPage, LinkPage, LeaderboardsPage, StorePage, NotFoundPage, pageMeta,
} from "./pages/Pages";
import {
  HomePageEn, ServersPageEn, ServerDetailsPageEn, WipesPageEn, RulesPageEn, SupportPageEn, PrivacyPageEn, CookiesPageEn,
  TermsPageEn, AccountPageEn, LinkPageEn, LeaderboardsPageEn, StorePageEn, NotFoundPageEn,
} from "./pages/EnglishPages";

type NavItem = readonly [string, string];
type NavEntry = NavItem | { label: string; items: readonly NavItem[] };
const ruNav: readonly NavEntry[] = [
  ["/", "Главная"],
  { label: "Серверы", items: [["/servers", "Servers"], ["/leaderboards", "Leaderboards"], ["/wipes", "Map Votes"], ["/leaderboards", "Clans"]] },
  ["/store", "Магазин"],
  ["/store", "Награды"],
  { label: "Сообщество", items: [["/rules", "Правила"], ["/link", "Привязка аккаунтов"]] },
  { label: "Поддержка", items: [["/support", "Поддержка"], ["/support", "Discord"]] },
];
const enNav: readonly NavEntry[] = [
  ["/", "Home"],
  { label: "Servers", items: [["/servers", "Servers"], ["/leaderboards", "Leaderboards"], ["/wipes", "Map Votes"], ["/clans", "Clans"]] },
  ["/store", "Store"],
  ["/store", "Rewards · New"],
  { label: "Community", items: [["/rules", "Rules"], ["/link", "Link Accounts"]] },
  { label: "Support", items: [["/support", "Support"], ["/support", "Discord"]] },
];
function App({ initialPath }: { initialPath?: string } = {}) {
  const getPath = () => initialPath ?? (typeof window !== "undefined" ? window.location.pathname.replace(/\/$/, "") || "/" : "/");
  const [path, setPath] = useState(getPath);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [cookieAccepted, setCookieAccepted] = useState(false);
  const isEnglish = path === "/en" || path.startsWith("/en/");
  const routePath = isEnglish ? path.slice(3) || "/" : path;
  const nav = isEnglish ? enNav : ruNav;
  const localize = (route: string) => isEnglish
    ? (route === "/" ? "/en" : "/en" + route)
    : route;
  const languageHref = isEnglish
    ? (routePath === "/" ? "/" : routePath)
    : (routePath === "/" ? "/en" : "/en" + routePath);

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, (user) => setSignedIn(!!user));
  }, []);
  useEffect(() => {
    try { setCookieAccepted(window.localStorage.getItem("rustylub-cookie-accepted") === "1"); }
    catch { setCookieAccepted(false); }
  }, []);

  // Close an open header dropdown on an outside click or Escape.
  useEffect(() => {
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      document.querySelectorAll<HTMLDetailsElement>(".nav-group[open]").forEach((group) => {
        if (event instanceof KeyboardEvent || !group.contains(event.target as Node)) group.open = false;
      });
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);
  useEffect(() => {
    const onPop = () => { setPath(window.location.pathname.replace(/\/$/, "") || "/"); setMenuOpen(false); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    const meta = pageMeta[path] || {
      title: isEnglish ? "Page not found — Rusty.Lub" : "Страница не найдена — Rusty.Lub",
      description: isEnglish ? "The requested page could not be found." : "Запрошенная страница не найдена.",
    };
    document.documentElement.lang = isEnglish ? "en" : "ru";
    document.title = meta.title;
    const siteOrigin = ["https://rusty-lub.online", "https://rusty-lub.ru"].includes(window.location.origin)
      ? window.location.origin
      : "https://rusty-lub.online";
    const canonicalUrl = siteOrigin + (path === "/" ? "/" : path);
    const imageUrl = siteOrigin + (isEnglish ? "/og-en.png" : "/og-ru.png");
    const setMetaContent = (selector: string, content: string) => {
      const element = document.querySelector(selector);
      if (element) element.setAttribute("content", content);
    };
    setMetaContent('meta[name="description"]', meta.description);
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.setAttribute("href", canonicalUrl);
    setMetaContent('meta[property="og:title"]', meta.title);
    setMetaContent('meta[property="og:description"]', meta.description);
    setMetaContent('meta[property="og:url"]', canonicalUrl);
    setMetaContent('meta[property="og:image"]', imageUrl);
    setMetaContent('meta[property="og:locale"]', isEnglish ? "en_US" : "ru_RU");
    setMetaContent('meta[name="twitter:title"]', meta.title);
    setMetaContent('meta[name="twitter:description"]', meta.description);
    setMetaContent('meta[name="twitter:image"]', imageUrl);
    const robots = document.querySelector('meta[name="robots"]');
    if (robots) robots.setAttribute("content", pageMeta[path] && !isNoindexRoute(path) ? "index, follow" : "noindex, nofollow");
  }, [path, isEnglish]);

  const ruPages: Record<string, ReactNode> = {
    "/": <HomePage />, "/servers": <ServersPage />, "/wipes": <WipesPage />,
    "/rules": <RulesPage />, "/support": <SupportPage />, "/privacy": <PrivacyPage />, "/cookies": <CookiesPage />,
    "/terms": <TermsPage />, "/account": <AccountPage />, "/link": <LinkPage />,
    "/leaderboards": <LeaderboardsPage />, "/store": <StorePage />,
  };
  const enPages: Record<string, ReactNode> = {
    "/": <HomePageEn />, "/servers": <ServersPageEn />, "/wipes": <WipesPageEn />,
    "/rules": <RulesPageEn />, "/support": <SupportPageEn />, "/privacy": <PrivacyPageEn />, "/cookies": <CookiesPageEn />,
    "/terms": <TermsPageEn />, "/account": <AccountPageEn />, "/link": <LinkPageEn />,
    "/leaderboards": <LeaderboardsPageEn />, "/store": <StorePageEn />,
  };
  const currentPages = isEnglish ? enPages : ruPages;
  const serverSlug = /^\/servers\/([a-z0-9-]+)$/.exec(routePath)?.[1];
  const configuredServer = serverSlug ? SITE_CONFIG.servers.find((server) => server.slug === serverSlug) : undefined;
  const dynamicServerPage = configuredServer
    ? isEnglish ? <ServerDetailsPageEn slug={configuredServer.slug} /> : <ServerDetailsPage slug={configuredServer.slug} />
    : null;
  const activePage = currentPages[routePath] ?? dynamicServerPage;

  const navLink = ([url, label]: NavItem) => <a key={url} href={localize(url)} aria-current={routePath === url ? "page" : undefined} onClick={() => setMenuOpen(false)}>{label}</a>;

  return <div className="app-shell">
    <a className="skip-link" href="#main-content">{isEnglish ? "Skip to content" : "Перейти к содержимому"}</a>
    {routePath === "/" && <WipeBanner lang={isEnglish ? "en" : "ru"} href={localize("/servers")} />}
    {routePath === "/account" && <div className="rustoria-announcement"><span>{isEnglish ? "Your 2026 Wrapped is Here" : "Итоги 2026 уже здесь"}</span><p>{isEnglish ? "Discover your stats, rankings, and memorable moments from the year." : "Посмотри статистику, рейтинги и самые яркие моменты года."}</p><a href="#profile-stats">{isEnglish ? "VIEW" : "СМОТРЕТЬ"}</a></div>}
    <header className="header">
      <a className="logo" href={localize("/")} aria-label="Rusty.Lub — home">
        <img src="/brand/rustylub-logo.jpeg" width="1280" height="853" alt="" /><span>Rusty.Lub</span>
      </a>
      <nav id="primary-navigation" className={"main-nav " + (menuOpen ? "nav-open" : "")} aria-label={isEnglish ? "Main navigation" : "Основная навигация"}>
        {nav.map((entry) => "items" in entry
          ? <details className="nav-group" name="nav-group" key={entry.label}>
              <summary className={entry.items.some(([url]) => routePath === url) ? "is-current" : undefined}>{entry.label}</summary>
              <div>{entry.items.map(navLink)}</div>
            </details>
          : navLink(entry))}
        <a href="https://discord.gg/rustylub" target="_blank" rel="noreferrer">Discord</a>
      </nav>
      <div className="header-actions">
        <a className="language-switch" href={languageHref} lang={isEnglish ? "ru" : "en"} aria-label={isEnglish ? "Switch to Russian" : "Switch to English"}>{isEnglish ? "RU" : "EN"}</a>
        <a className="steam-button" href={localize("/account")}>{signedIn ? (isEnglish ? "My account" : "Личный кабинет") : (isEnglish ? "Sign in with Steam" : "Войти через Steam")}</a>
      </div>
      <button className="mobile-menu" type="button" onClick={() => setMenuOpen(!menuOpen)} aria-label={menuOpen ? (isEnglish ? "Close menu" : "Закрыть меню") : (isEnglish ? "Open menu" : "Открыть меню")} aria-expanded={menuOpen} aria-controls="primary-navigation">{menuOpen ? "✕" : "☰"}</button>
    </header>
    <main id="main-content">{activePage || (isEnglish ? <NotFoundPageEn /> : <NotFoundPage />)}</main>
    {routePath === "/account" && !cookieAccepted && <div className="rustoria-cookie"><p>{isEnglish ? "By using our website you agree to the Privacy Policy and Terms and Conditions." : "Используя сайт, вы соглашаетесь с Политикой конфиденциальности и Условиями использования."}</p><button type="button" onClick={() => { try { window.localStorage.setItem("rustylub-cookie-accepted", "1"); } catch {} setCookieAccepted(true); }}>UNDERSTOOD</button></div>}
    <footer className="footer">
      <p>© 2026 Rusty.Lub. {isEnglish ? "An unofficial project, not affiliated with Facepunch Studios." : "Неофициальный проект, не связан с Facepunch Studios."}</p>
      <nav aria-label={isEnglish ? "Footer" : "Нижнее меню"}>
        <a href={localize("/privacy")}>{isEnglish ? "Privacy" : "Конфиденциальность"}</a>
        <a href={localize("/terms")}>{isEnglish ? "Terms" : "Условия"}</a>
        <a href={localize("/cookies")}>Cookies</a>
        <a href="https://discord.gg/rustylub" target="_blank" rel="noreferrer">Discord</a>
        <a href="mailto:rusty.lub-slq@inbox.ru">rusty.lub-slq@inbox.ru</a>
      </nav>
    </footer>
  </div>;
}

export default App;
