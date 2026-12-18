import { useEffect, useRef, useState, type ReactNode } from "react";
import { auth, onAuthStateChanged } from "./lib/auth";
import { apiBase } from "./lib/api";
import { usePublicSiteConfig } from "./lib/publicSiteConfig";
import { SITE_CONFIG, isNoindexRoute } from "./config/site";
import { WipeBanner } from "./components/Server";
import { SiteBanner } from "./components/SiteNews";
import { CmsPageFallback } from "./components/CmsPage";
import GiveawaysPage from "./pages/GiveawaysPage";
import TextOverrides from "./components/TextOverrides";
import { CookieConsent } from "./components/CookieConsent";
import {
  HomePage, ServersPage, CommunityPage, ServerDetailsPage, WipesPage, RulesPage, SupportPage, PrivacyPage, CookiesPage, TermsPage,
  AccountPage, LinkPage, LeaderboardsPage, StorePage, StoreVipPage, StoreVipSuccessPage, StoreDiscordBoostsPage, NotFoundPage, pageMeta,
} from "./pages/Pages";
import ClansPage from "./components/ClansPage";
import PublicPlayerProfile from "./components/PublicPlayerProfile";
import { NotificationsBell } from "./components/NotificationsBell";
import { SupportChatWidget } from "./components/SupportChatWidget";
import AdminPage from "./pages/AdminPage";
import {
  HomePageEn, ServersPageEn, CommunityPageEn, ServerDetailsPageEn, WipesPageEn, RulesPageEn, SupportPageEn, PrivacyPageEn, CookiesPageEn,
  TermsPageEn, AccountPageEn, LinkPageEn, LeaderboardsPageEn, StorePageEn, StoreVipPageEn, StoreDiscordBoostsPageEn, NotFoundPageEn,
} from "./pages/EnglishPages";

type ToastType = "success" | "error";
type ToastItem = { id: number; type: ToastType; message: string; closing?: boolean };

function ToastViewport({ language }: { language: "ru" | "en" }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);
  const timers = useRef(new Map<number, number[]>());

  const removeToast = (id: number) => {
    const activeTimers = timers.current.get(id) || [];
    activeTimers.forEach((timer) => window.clearTimeout(timer));
    timers.current.delete(id);
    setToasts((current) => current.map((toast) => toast.id === id ? { ...toast, closing: true } : toast));
    const timer = window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 260);
    timers.current.set(id, [timer]);
  };

  useEffect(() => {
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: ToastType; message?: string }>).detail;
      if (!detail?.message) return;
      const id = ++nextId.current;
      setToasts((current) => [...current.slice(-3), { id, type: detail.type === "error" ? "error" : "success", message: detail.message! }]);
      const timer = window.setTimeout(() => removeToast(id), 9740);
      timers.current.set(id, [timer]);
    };
    window.addEventListener("rustylub:toast", receive);
    return () => {
      window.removeEventListener("rustylub:toast", receive);
      timers.current.forEach((activeTimers) => activeTimers.forEach((timer) => window.clearTimeout(timer)));
      timers.current.clear();
    };
  }, []);

  return <div className="site-toast-viewport" aria-live="polite" aria-relevant="additions text">
    {toasts.map((toast) => <div key={toast.id} className={"site-toast site-toast-" + toast.type + (toast.closing ? " is-closing" : "")} role={toast.type === "error" ? "alert" : "status"}>
      <span className="site-toast-mark" aria-hidden="true">{toast.type === "error" ? "!" : "✓"}</span>
      <span className="site-toast-message">{toast.message}</span>
      <button type="button" className="site-toast-copy" onClick={() => { void navigator.clipboard.writeText(toast.message).catch(() => {}); }} aria-label={language === "en" ? "Copy notification" : "Копировать уведомление"}>{language === "en" ? "Copy" : "Копировать"}</button>
      <button type="button" className="site-toast-close" onClick={() => removeToast(toast.id)} aria-label={language === "en" ? "Close notification" : "Закрыть уведомление"}>×</button>
      <span className="site-toast-progress" aria-hidden="true" />
    </div>)}
  </div>;
}

type NavItem = readonly [string, string];
type NavEntry = NavItem | { label: string; items: readonly NavItem[] };
const ruNav: readonly NavEntry[] = [
  ["/", "Главная"],
  { label: "Серверы", items: [["/servers", "Серверы"], ["/leaderboards", "Статистика"], ["/wipes", "Расписание вайпов"], ["/clans", "Кланы"]] },
  ["/store", "Магазин"],
  { label: "Официальные площадки", items: [["/community", "Все площадки"]] },
  { label: "Игрокам", items: [["/rules", "Правила"], ["/link", "Привязка аккаунтов"], ["/giveaways", "Розыгрыши"]] },
  { label: "Поддержка", items: [["/support", "Поддержка"]] },
];
const enNav: readonly NavEntry[] = [
  ["/", "Home"],
  { label: "Servers", items: [["/servers", "Servers"], ["/leaderboards", "Leaderboards"], ["/wipes", "Wipe schedule"], ["/clans", "Clans"]] },
  ["/store", "Store"],
  { label: "Official platforms", items: [["/community", "All platforms"]] },
  { label: "Players", items: [["/rules", "Rules"], ["/link", "Link Accounts"], ["/giveaways", "Giveaways"]] },
  { label: "Support", items: [["/support", "Support"]] },
];
function App({ initialPath }: { initialPath?: string } = {}) {
  const getPath = () => initialPath ?? (typeof window !== "undefined" ? window.location.pathname.replace(/\/$/, "") || "/" : "/");
  const [path, setPath] = useState(getPath);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [userPublicId, setUserPublicId] = useState("");
  const [analyticsConsent, setAnalyticsConsent] = useState<boolean | null>(null);
  const [cookieSettingsOpen, setCookieSettingsOpen] = useState(false);
  const publicConfig = usePublicSiteConfig();
  const isEnglish = path === "/en" || path.startsWith("/en/");
  const routePath = isEnglish ? path.slice(3) || "/" : path;
  const publicProfileId = /^\/(?:profile|account)\/(RL-\d{6,})$/.exec(routePath)?.[1] || "";
  const isKnownPublicPath = new Set(["/", "/servers", "/community", "/wipes", "/rules", "/support", "/privacy", "/cookies", "/terms", "/account", "/link", "/leaderboards", "/store", "/store/vip", "/store/vip/success", "/store/discord-boosts", "/clans", "/giveaways", "/admin-v2"]).has(routePath) || /^\/servers\/[a-z0-9-]+$/.test(routePath) || Boolean(publicProfileId);
  const nav = isEnglish ? enNav : ruNav;
  const localize = (route: string) => isEnglish
    ? (route === "/" ? "/en" : "/en" + route)
    : route;
  const languageHref = isEnglish
    ? (routePath === "/" ? "/" : routePath)
    : (routePath === "/" ? "/en" : "/en" + routePath);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("rl-cookie-consent-v1");
      if (saved) {
        const parsed = JSON.parse(saved) as { analytics?: unknown };
        if (typeof parsed.analytics === "boolean") setAnalyticsConsent(parsed.analytics);
      }
    } catch { /* consent remains unset when storage is unavailable */ }
  }, []);

  const saveAnalyticsConsent = (enabled: boolean) => {
    try { localStorage.setItem("rl-cookie-consent-v1", JSON.stringify({ analytics: enabled, updatedAt: new Date().toISOString() })); } catch { /* the choice still applies for this page session */ }
    setAnalyticsConsent(enabled);
  };

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, async (user) => {
      setSignedIn(!!user);
      if (!user) { setUserPublicId(""); return; }
      try {
        const token = await user.getIdToken();
        const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");
        const response = await fetch(apiBase + "/auth/steam/profile", {
          headers: { Authorization: "Bearer " + token },
          cache: "no-store",
        });
        const profile = response.ok ? await response.json() : null;
        const publicId = typeof profile?.publicId === "string" && /^RL-\d{6,}$/.test(profile.publicId) ? profile.publicId : "";
        setUserPublicId(publicId);
        if (publicId && !new URLSearchParams(window.location.search).has("orderId") && window.location.pathname.replace(/\/$/, "") === (isEnglish ? "/en/account" : "/account")) {
          const destination = (isEnglish ? "/en" : "") + "/profile/" + publicId;
          window.history.replaceState(null, "", destination);
          setPath(destination);
        }
      } catch {
        setUserPublicId("");
      }
    });
  }, [isEnglish]);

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
    if (analyticsConsent !== true) return;
    let visitorSessionId = "";
    try {
      visitorSessionId = sessionStorage.getItem("rl-visitor-session") || "";
      if (!visitorSessionId) {
        visitorSessionId = crypto.randomUUID();
        sessionStorage.setItem("rl-visitor-session", visitorSessionId);
      }
    } catch { visitorSessionId = crypto.randomUUID(); }
    const sendVisit = async () => {
      const currentUser = auth?.currentUser;
      const token = currentUser ? await currentUser.getIdToken().catch(() => "") : "";
      const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");
      const screen = typeof window !== "undefined" ? window.screen.width + "x" + window.screen.height : "";
      void fetch(apiBase + "/public/track", {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          "X-Visitor-Session": visitorSessionId,
          "X-Visitor-Screen": screen,
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify({ path, referrer: document.referrer, screen, statusCode: isKnownPublicPath ? 200 : 404 }),
      }).catch(() => {});
    };
    void sendVisit();
  }, [path, signedIn, analyticsConsent]);

  useEffect(() => {
    const onPop = () => { setPath(window.location.pathname.replace(/\/$/, "") || "/"); setMenuOpen(false); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    const legacyProfile = /^\/account\/(RL-\d{6,})$/.exec(routePath);
    if (!legacyProfile) return;
    const canonicalPath = (isEnglish ? "/en" : "") + "/profile/" + legacyProfile[1];
    window.history.replaceState(null, "", canonicalPath);
    setPath(canonicalPath);
  }, [path, routePath, isEnglish]);
  useEffect(() => {
    const meta = publicProfileId ? {
      title: (isEnglish ? "Player profile " : "Профиль игрока ") + publicProfileId + " — Rusty.Lub",
      description: isEnglish ? "Public Rusty.Lub player profile." : "Публичный профиль игрока Rusty.Lub.",
    } : pageMeta[path] || {
      title: isEnglish ? "Page not found — Rusty.Lub" : "Страница не найдена — Rusty.Lub",
      description: isEnglish ? "The requested page could not be found." : "Запрошенная страница не найдена.",
    };
    document.documentElement.lang = isEnglish ? "en" : "ru";
    document.title = meta.title;
    const siteOrigin = ["https://rusty-lub.online", "https://rusty-lub.ru"].includes(window.location.origin)
      ? window.location.origin
      : "https://rusty-lub.online";
    const canonicalUrl = siteOrigin + (path === "/" ? "/" : path);
    const imageUrl = siteOrigin + "/brand/rustylub-logo.jpeg";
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
    "/": <HomePage />, "/servers": <ServersPage />, "/community": <CommunityPage />, "/wipes": <WipesPage />,
    "/rules": <RulesPage />, "/support": <SupportPage />, "/privacy": <PrivacyPage />, "/cookies": <CookiesPage />,
    "/terms": <TermsPage />, "/account": <AccountPage />, "/link": <LinkPage />,
    "/leaderboards": <LeaderboardsPage />, "/store": <StorePage />, "/store/vip": <StoreVipPage />, "/store/vip/success": <StoreVipSuccessPage />, "/store/discord-boosts": <StoreDiscordBoostsPage />, "/clans": <ClansPage language="ru" />, "/giveaways": <GiveawaysPage />,
  };
  const enPages: Record<string, ReactNode> = {
    "/": <HomePageEn />, "/servers": <ServersPageEn />, "/community": <CommunityPageEn />, "/wipes": <WipesPageEn />,
    "/rules": <RulesPageEn />, "/support": <SupportPageEn />, "/privacy": <PrivacyPageEn />, "/cookies": <CookiesPageEn />,
    "/terms": <TermsPageEn />, "/account": <AccountPageEn />, "/link": <LinkPageEn />,
    "/leaderboards": <LeaderboardsPageEn />, "/store": <StorePageEn />, "/store/vip": <StoreVipPageEn />, "/store/vip/success": <StoreVipSuccessPage language="en" />, "/store/discord-boosts": <StoreDiscordBoostsPageEn />, "/clans": <ClansPage language="en" />, "/giveaways": <GiveawaysPage language="en" />,
  };
  const currentPages = isEnglish ? enPages : ruPages;
  const serverSlug = /^\/servers\/([a-z0-9-]+)$/.exec(routePath)?.[1];
  const configuredServer = serverSlug ? SITE_CONFIG.servers.find((server) => server.slug === serverSlug) : undefined;
  const dynamicServerPage = configuredServer
    ? isEnglish ? <ServerDetailsPageEn slug={configuredServer.slug} /> : <ServerDetailsPage slug={configuredServer.slug} />
    : null;
  const activePage = routePath === "/admin-v2" ? <AdminPage language={isEnglish ? "en" : "ru"} api={apiBase} /> : currentPages[routePath] ?? (publicProfileId ? <PublicPlayerProfile publicId={publicProfileId} language={isEnglish ? "en" : "ru"} /> : null) ?? dynamicServerPage;

  const navLink = ([url, label]: NavItem) => <a key={url} href={localize(url)} aria-current={routePath === url || (url === "/store" && routePath.startsWith("/store/")) ? "page" : undefined} onClick={() => setMenuOpen(false)}>{label}</a>;

  return <div className="app-shell">
    <ToastViewport language={isEnglish ? "en" : "ru"} />
    <SiteBanner lang={isEnglish ? "en" : "ru"} />
    <TextOverrides />
    <CookieConsent consent={analyticsConsent} onConsentChange={saveAnalyticsConsent} settingsOpen={cookieSettingsOpen} onSettingsOpen={() => setCookieSettingsOpen(true)} onSettingsClose={() => setCookieSettingsOpen(false)} language={isEnglish ? "en" : "ru"} />
    <a className="skip-link" href="#main-content">{isEnglish ? "Skip to content" : "Перейти к содержимому"}</a>
    <svg aria-hidden="true" focusable="false" width="0" height="0" style={{ position: "absolute", overflow: "hidden" }}>
      <filter id="rustylub-logo-cutout" colorInterpolationFilters="sRGB">
        <feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 1 1 1 0 0" />
        <feComponentTransfer><feFuncA type="linear" slope="1.4" intercept="-0.03" /></feComponentTransfer>
      </filter>
    </svg>
    {routePath === "/" && <WipeBanner lang={isEnglish ? "en" : "ru"} href={localize("/servers")} />}
    <header className="header">
      <a className="logo" href={localize("/")} aria-label="Rusty.Lub — home">
        <img src={publicConfig?.server?.logoUrl || "/brand/rustylub-logo.jpeg"} width="1280" height="853" alt="" />
      </a>
      <nav id="primary-navigation" className={"main-nav " + (menuOpen ? "nav-open" : "")} aria-label={isEnglish ? "Main navigation" : "Основная навигация"}>
        {nav.map((entry) => "items" in entry
          ? <details className="nav-group" name="nav-group" key={entry.label}>
              <summary className={entry.items.some(([url]) => routePath === url) ? "is-current" : undefined}>{entry.label}</summary>
              <div>{entry.items.map(navLink)}</div>
            </details>
          : navLink(entry))}
      </nav>
      <div className="header-actions">
        <a className="language-switch" href={languageHref} lang={isEnglish ? "ru" : "en"} aria-label={isEnglish ? "Switch to Russian" : "Switch to English"}>{isEnglish ? "RU" : "EN"}</a>
        {signedIn && <NotificationsBell language={isEnglish ? "en" : "ru"} />}
        <a className="steam-button" href={signedIn && userPublicId ? (isEnglish ? "/en" : "") + "/profile/" + userPublicId : localize("/account")}>{signedIn ? (isEnglish ? "My profile" : "Мой профиль") : (isEnglish ? "Sign in with Steam" : "Войти через Steam")}</a>
      </div>
      <button className="mobile-menu" type="button" onClick={() => setMenuOpen(!menuOpen)} aria-label={menuOpen ? (isEnglish ? "Close menu" : "Закрыть меню") : (isEnglish ? "Open menu" : "Открыть меню")} aria-expanded={menuOpen} aria-controls="primary-navigation">{menuOpen ? "✕" : "☰"}</button>
    </header>
    <main id="main-content"><CmsPageFallback path={routePath} existingPage={activePage || (isEnglish ? <NotFoundPageEn /> : <NotFoundPage />)} isEnglish={isEnglish} /></main>
    <footer className="footer">
      <p>© 2026 Rusty.Lub. {isEnglish ? "An unofficial project, not affiliated with Facepunch Studios." : "Неофициальный проект, не связан с Facepunch Studios."}</p>
      <nav aria-label={isEnglish ? "Footer" : "Нижнее меню"}>
        <a href={localize("/privacy")}>{isEnglish ? "Privacy" : "Конфиденциальность"}</a>
        <a href={localize("/terms")}>{isEnglish ? "User Agreement" : "Пользовательское соглашение"}</a>
        <a href={localize("/cookies")}>Cookies</a>
        <button type="button" className="footer-cookie-settings" onClick={() => setCookieSettingsOpen(true)}>{isEnglish ? "Cookie settings" : "Настройки cookies"}</button>
        <a href={localize("/rules")}>{isEnglish ? "Server rules" : "Правила сервера"}</a>
        <a href={publicConfig?.contacts?.discord || "https://discord.gg/rustylub"} target="_blank" rel="noreferrer">Discord</a>
        <a href={"mailto:" + (publicConfig?.contacts?.email || "rusty.lub-slq@inbox.ru")}>{publicConfig?.contacts?.email || "rusty.lub-slq@inbox.ru"}</a>
      </nav>
    </footer>
    <SupportChatWidget language={isEnglish ? "en" : "ru"} />
  </div>;
}

export default App;
