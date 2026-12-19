import crypto from "node:crypto";
import net from "node:net";
import {
  cleanReason, cleanText, normalizePromoCode, sanitizeSiteContent, validatePromoInput,
} from "./admin-tools.js";
import { getActiveBan } from "./user-registry.js";
import { createAdminStateStore } from "./admin-state.js";
import { escapeRconArgument, isValidBanDuration, isValidSteamId64, normalizeModerationReason, normalizeRustBanList, normalizeRustPlayerList, normalizeRustServerInfo, renderMuteCommand } from "./rust-rcon.js";

const STEAM_UID = /^steam_\d{17}$/;
const CONTENT_DOC = ["siteContent", "main"];
const normalizeSteamId64 = (value) => {
  const id = String(value ?? "").trim();
  return /^\d{17}$/.test(id) ? id : null;
};

// Admin panel API. Every route needs a verified Steam session of an owner or admin.
export function registerAdminRoutes({
  app, db, auth, supabaseAuth = null, supabaseNotifications = null, supabaseAdminOrders = null, supabaseSupportChats = null, supabaseCommerceRead = null, supabaseAdminOverviewRead = null, supabaseCmsRead = null, supabaseCommerceEnabled = false, supabaseRustStats = null, supabaseRustStatsRead = null, supabaseRustStatsSessionRead = null, supabaseRustStatsSessionWrite = null, supabaseUserActivityLog = null, FieldValue, Timestamp, authenticatedSteamUid, requestFrontendOrigin,
  ownerIds, setBlockedIpCache = () => {}, onBanChanged = () => {}, sendRconCommand, sendWebRconCommand, webRconEventStream, muteCommandTemplate = "mute {steamId64}", unmuteCommandTemplate = "unmute {steamId64}", f7ServerToken = "", status, ensurePublicId, listRecentAccess = () => [],
  recordUserEvent = () => {}, getUserActivityPlayers = () => [], getUserActivityLogs = () => [],
  getUserDirectoryUsers = () => [], upsertUserDirectory = () => null,
}) {
  const cmsRead = supabaseCmsRead || supabaseCommerceRead;
  const configuredOwnerIds = new Set([...ownerIds].map(normalizeSteamId64).filter(Boolean));
  const stateStore = createAdminStateStore({ db, FieldValue });
  const publicConfigCache = new Map();
  const invalidatePublicConfig = (siteId = "rusty-lub-online") => {
    const id = String(siteId || "rusty-lub-online");
    publicConfigCache.delete(id);
    stateStore.invalidate(id + ":/public/site-config");
  };
  const notifyPublishedPage = async (pageId, slug, title) => {
    if (!supabaseNotifications) return;
    try {
      await supabaseNotifications.createAnnouncement({
        category: "update", titleRu: "Новый раздел сайта", bodyRu: title + " — теперь доступен на сайте.",
        titleEn: "New site section", bodyEn: title + " is now available on the site.",
        href: "/" + encodeURIComponent(slug), dedupeKey: "cms-page-published:" + pageId,
      });
    } catch (error) { console.warn("Published page notification failed:", error?.message || "unknown error"); }
  };
  const notifyPublishedNews = async (item) => {
    if (!supabaseNotifications) return;
    try {
      await supabaseNotifications.createAnnouncement({
        category: "news", titleRu: item.titleRu || item.titleEn || "Новости Rusty.Lub",
        bodyRu: item.bodyRu || item.bodyEn || "На сайте опубликована новость.",
        titleEn: item.titleEn || item.titleRu || "Rusty.Lub news",
        bodyEn: item.bodyEn || item.bodyRu || "A new update has been published.",
        href: "/#news", dedupeKey: "site-news:" + item.id,
      });
    } catch (error) { console.warn("News notification failed:", error?.message || "unknown error"); }
  };
  const attachStateCache = (req, res, siteId) => {
    const key = String(siteId || "rusty-lub-online") + ":" + String(req.originalUrl || req.url);
    const sendJson = res.json.bind(res);
    res.json = (body) => {
      if (req.method === "GET" && res.statusCode >= 200 && res.statusCode < 300 && body?.quotaExceeded !== true) stateStore.set(key, body, req.path);
      return sendJson(body);
    };
    return key;
  };

  async function contextFor(req) {
    const uid = await authenticatedSteamUid(req);
    const steamId = normalizeSteamId64(uid.startsWith("steam_") ? uid.slice("steam_".length) : "");
    if (!steamId) throw new Error("unauthorized");
    if (configuredOwnerIds.has(steamId)) {
      // The configured owner allowlist is authoritative; do not write a role
      // document on every request or make owner access depend on Firestore quota.
      return { uid: "steam_" + steamId, steamId, role: "owner", isSupabase: Boolean(req.supabaseIdentity) };
    }
    if (req.supabaseIdentity) {
      const role = req.supabaseAppUser?.role;
      if (role === "admin" || role === "moderator") return { uid, steamId, role, isSupabase: true };
      throw new Error("forbidden");
    }
    const userRef = db.collection("users").doc("steam_" + steamId);
    const authUser = typeof auth.getUser === "function" ? await auth.getUser(uid).catch(() => null) : null;
    if (authUser?.customClaims?.role === "admin") return { uid, steamId, role: "admin", isSupabase: false };
    if (authUser?.customClaims?.role === "moderator") return { uid, steamId, role: "moderator", isSupabase: false };
    if (authUser?.customClaims?.role === "user") throw new Error("forbidden");
    const snapshot = await userRef.get().catch((error) => {
      console.warn("Admin role Firestore lookup unavailable:", error?.message || "unknown error");
      return null;
    });
    if (snapshot?.data()?.role === "admin") return { uid, steamId, role: "admin", isSupabase: false };
    if (snapshot?.data()?.role === "moderator") return { uid, steamId, role: "moderator", isSupabase: false };
    if (!snapshot) {
      const directoryRole = getUserDirectoryUsers().find((row) => row.steamId64 === steamId)?.role;
      if (directoryRole === "admin" || directoryRole === "moderator") return { uid, steamId, role: directoryRole, isSupabase: false };
    }
    throw new Error("forbidden");
  }

  const isQuotaError = (error) => error?.code === 8 || /RESOURCE_EXHAUSTED|quota/i.test(String(error?.message || ""));
  // Empty-but-valid bodies served for GET routes when the Firestore quota is spent.
  const quotaFallback = (path) => {
    const exact = {
      "/cms/sites": { sites: [DEFAULT_SITE] }, "/cms/users": { users: [], next: null }, "/cms/orders": { orders: [] },
      "/cms/pages": { pages: [] }, "/cms/rust/punishments": { entries: [] }, "/cms/rust/f7-reports": { reports: [], newCount: 0 },
      "/cms/wipes": { wipes: [], currentWipeId: null }, "/cms/promos": { promos: [] }, "/cms/audit": { entries: [] },
      "/cms/content": { content: sanitizeSiteContent({}), updatedAt: null },
      "/cms/settings": { settings: cleanSettings(defaultSettings()), apiKeys: [] },
      "/cms/private-logs": { entries: [], total: 0, page: 1, limit: 50, hasMore: false },
      "/cms/private-logs/online": { visitors: [], total: 0, windowMinutes: 5 },
      "/cms/overview": { counts: { users: 0, banned: 0, orders: 0, paid: 0, activeVip: 0, promos: 0, wipes: 0 }, recentUsers: [], recentOrders: [], status: {} },
    };
    if (path === "/cms/users") return { users: [...configuredOwnerIds].map((steamId64) => ({
      uid: "steam_" + steamId64, publicId: null, steamId64, displayName: steamId64 === "76561199180387602" ? "[EAC]{CHEATER} Rusty.Lub" : "Owner",
      avatarUrl: null, profileUrl: "https://steamcommunity.com/profiles/" + steamId64, role: "owner", discord: null, multiAccount: 0,
      createdAt: null, updatedAt: null, lastIp: null, lastIpAt: null, banned: false, ban: null,
    })), next: null };
    if (path === "/cms/pages") return { pages: DEFAULT_PAGE_FALLBACK };
    return exact[path] || null;
  };
  const buildOverviewQuotaFallback = async () => {
    const fallback = quotaFallback("/cms/overview");
    const now = Date.now();
    const recent = listRecentAccess(DEFAULT_SITE.id, 2000) || [];
    const liveRows = recent.filter((row) => Date.parse(row.lastSeenAt || 0) >= now - 5 * 60_000);
    const sessions = new Map();
    for (const row of liveRows) { const previous = sessions.get(row.sessionHash); if (!previous || Date.parse(row.lastSeenAt || 0) > Date.parse(previous.lastSeenAt || 0)) sessions.set(row.sessionHash, row); }
    const visitors = [...sessions.values()];
    const ips = new Map();
    for (const row of recent) if (row.ip && row.steamId64) { const ids = ips.get(row.ip) || new Set(); ids.add(row.steamId64); ips.set(row.ip, ids); }
    const pageCounts = new Map();
    for (const row of recent) if (row.path) pageCounts.set(row.path, (pageCounts.get(row.path) || 0) + 1);
    const sessionEntries = visitors.filter((row) => configuredOwnerIds.has(row.steamId64)).map((row) => ({ id: "session-" + row.id, actor: row.uid || "steam_" + row.steamId64, role: "owner", action: "admin_session", target: "/admin-v2", at: row.lastSeenAt }));
    let rust = { available: false, online: null, slots: null, fps: null, status: "offline", players: [], lastWipeAt: null, nextWipeAt: "2026-12-17T16:00:00.000Z" };
    try {
      const raw = await sendRconCommand("serverinfo", 4500);
      const info = typeof raw === "string" ? JSON.parse(raw) : raw;
      const online = Number(info?.Players ?? info?.players);
      const slots = Number(info?.MaxPlayers ?? info?.maxPlayers ?? info?.maxplayers);
      if (Number.isInteger(online) && online >= 0 && Number.isInteger(slots) && slots > 0 && online <= slots) rust = { ...rust, available: true, online, slots, fps: Number(info?.Framerate ?? info?.fps) || null, status: "online" };
    } catch {}
    try {
      const raw = await sendRconCommand("playerlist", 4500);
      const players = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (Array.isArray(players)) { rust.players = players; if (rust.online === null) rust.online = players.length; }
    } catch {}
    fallback.counts = { ...fallback.counts, users: configuredOwnerIds.size, activeUsers: configuredOwnerIds.size, pages: 5, publishedPages: 4, drafts: 1 };
    fallback.recentActivity = sessionEntries;
    fallback.recentUsers = [...configuredOwnerIds].map((steamId64) => ({ uid: "steam_" + steamId64, name: steamId64 === "76561199180387602" ? "[EAC]{CHEATER} Rusty.Lub" : "Owner", steamId64, at: null }));
    fallback.rust = rust;
    fallback.services = { backend: "online", firestore: "offline", steamAuth: "unknown", rust: rust.status };
    fallback.privateMetrics = { live: { total: visitors.length, steam: visitors.filter((row) => Boolean(row.steamId64)).length, guests: visitors.filter((row) => !row.steamId64).length }, popularPages: [...pageCounts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([path, views]) => ({ path, views })), newIpMatches: [...ips.values()].filter((ids) => ids.size > 1).length, anomalies1h: recent.filter((row) => Number(row.statusCode) === 403 || Number(row.statusCode) === 404).filter((row) => Date.parse(row.lastSeenAt || 0) >= now - 3600_000).length };
    return fallback;
  };

  // Dashboard-only restriction: the "admin" role is a separate, narrower role. Only the owner manages site pages/sections,
  // SEO and site settings, backups, and the Rust server section (monitor, moderation tools and the RCON console).
  const ADMIN_RESTRICTED_AREAS = [
    { area: "pages", test: /^\/cms\/(pages|content)(\/|$)/ },
    { area: "seo", test: /^\/cms\/(settings|backup)(\/|$)/ },
    { area: "server", test: /^\/cms\/rust(\/|$)/ },
  ];
  const restrictedAreasFor = (role) => (role === "admin" ? ADMIN_RESTRICTED_AREAS.map((entry) => entry.area) : []);

  const guard = (minimum, handler) => async (req, res) => {
    if (!requestFrontendOrigin(req)) return res.sendStatus(403);
    res.setHeader("Cache-Control", "no-store");
    let context;
    try { context = await contextFor(req); }
    catch (error) {
      if (isQuotaError(error)) return res.status(503).json({ error: "quota_exceeded", quotaExceeded: true });
      return res.status(error?.message === "forbidden" ? 403 : 401).json({ error: error?.message === "forbidden" ? "forbidden" : "unauthorized" });
    }
    if (context.role === "admin" && ADMIN_RESTRICTED_AREAS.some((entry) => entry.test.test(req.path))) return res.status(403).json({ error: "owner_only", restricted: true });
    if (minimum === "owner" && context.role !== "owner") return res.status(403).json({ error: "owner_only" });
    if (minimum === "admin" && !["owner", "admin"].includes(context.role)) return res.status(403).json({ error: "admin_only" });
    if (minimum === "moderator" && !["owner", "admin", "moderator"].includes(context.role)) return res.status(403).json({ error: "moderator_only" });
    const requestedSiteId = String(req.headers["x-site-id"] || "").trim();
    if (requestedSiteId && !req.path.startsWith("/cms/sites") && req.path !== "/cms/me") {
      try {
        const isOverview = req.path === "/cms/overview";
        if (context.isSupabase && !cmsRead && !(isOverview && supabaseAdminOverviewRead)) {
          return res.status(503).json({ error: "supabase_commerce_unavailable" });
        }
        if (requestedSiteId === "rusty-lub-online" && (!isOverview || !context.isSupabase)) await ensureDefaultSite(context.isSupabase);
        const site = context.isSupabase
          ? await (cmsRead || supabaseAdminOverviewRead).getCmsSite(requestedSiteId)
          : await db.collection("cmsSites").doc(requestedSiteId).get().then((snapshot) => snapshot.exists ? snapshot.data() : null);
        if (!site || site.status !== "active") return res.status(404).json({ error: "site_not_available" });
        context.siteId = requestedSiteId;
      } catch (error) {
        if (isQuotaError(error) && requestedSiteId === "rusty-lub-online") context.siteId = requestedSiteId;
        else return res.status(isQuotaError(error) ? 503 : 500).json({ error: isQuotaError(error) ? "quota_exceeded" : "site_context_failed", ...(isQuotaError(error) ? { quotaExceeded: true } : {}) });
      }
    }
    const stateCacheKey = attachStateCache(req, res, context.siteId || DEFAULT_SITE.id);
    try { return await handler(req, res, context); }
    catch (error) {
      const punishmentMatch = /\/cms\/rust\/(?:players|bans)\/(\d{17})\/(kick|ban|mute|unmute|unban)$/.exec(req.path);
      if (punishmentMatch) recordUserEvent({ steamId64: punishmentMatch[1], personaName: cleanText(req.body?.nickname, 64) || "Steam Player", status: "error", action: "server_punishment", message: "Не удалось выполнить наказание на сервере.", details: error?.message || punishmentMatch[2] });
      console.error("Admin request failed:", req.method, req.path, error?.message || "unknown error");
      if (error?.statusCode === 503) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      if (isQuotaError(error)) {
        const cached = req.method === "GET" ? stateStore.get(stateCacheKey) : null;
        if (req.path === "/cms/overview") {
          const live = await buildOverviewQuotaFallback();
          const base = cached || live;
          return res.status(200).json({ ...base, rust: live.rust, services: { ...(base.services || {}), ...live.services }, privateMetrics: live.privateMetrics, quotaExceeded: true, stale: Boolean(cached) });
        }
        if (req.path === "/cms/audit") {
          const siteId = context.siteId || DEFAULT_SITE.id;
          const sessions = listRecentAccess(siteId, 1000).filter((row) => row.path === "/cms/me" && configuredOwnerIds.has(row.steamId64)).map((row) => ({ id: "session-" + row.id, actor: row.uid || "steam_" + row.steamId64, role: "owner", action: "admin_session", target: "/admin-v2", details: { ip: row.ip, browser: row.browser, os: row.os }, at: row.lastSeenAt, siteId }));
          const entriesById = new Map((cached?.entries || []).map((row) => [row.id, row]));
          for (const row of sessions) entriesById.set(row.id, row);
          const entries = [...entriesById.values()].sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0)).slice(0, 200);
          return res.status(200).json({ entries, quotaExceeded: true, stale: true });
        }
        if (cached && !res.headersSent) return res.status(200).json({ ...cached, quotaExceeded: true, stale: true });
        const fallback = req.method === "GET" ? quotaFallback(req.path) : null;
        if (fallback && !res.headersSent) return res.status(200).json({ ...fallback, quotaExceeded: true });
        if (!res.headersSent) return res.status(503).json({ error: "quota_exceeded", quotaExceeded: true });
        return;
      }
      return res.status(500).json({ error: "admin_request_failed" });
    }
  };

  const audit = (context, action, target, details = {}) =>
    context.isSupabase
      ? (cmsRead
        ? cmsRead.recordAdminAudit({ actorUid: context.uid, role: context.role, action, target, details, siteId: context.siteId || DEFAULT_SITE.id })
        : Promise.reject(Object.assign(new Error("supabase_commerce_unavailable"), { statusCode: 503 })))
      : db.collection("adminAudit").add({ actor: context.uid, role: context.role, action, target, details, at: FieldValue.serverTimestamp() });
  const auditSite = (context, siteId, action, target, details = {}) =>
    context.isSupabase
      ? (cmsRead
        ? cmsRead.recordAdminAudit({ actorUid: context.uid, role: context.role, action, target, details, siteId })
        : Promise.reject(Object.assign(new Error("supabase_commerce_unavailable"), { statusCode: 503 })))
      : db.collection("adminAudit").add({ actor: context.uid, role: context.role, siteId, action, target, details, at: FieldValue.serverTimestamp() });

  const recordPunishment = async (context, type, steamId64, nickname, reason, durationSeconds = 0) => {
    const punishment = {
      siteId: context.siteId || "rusty-lub-online",
      actor: context.uid,
      administrator: context.uid,
      steamId64,
      nickname: cleanText(nickname, 64) || "—",
      type,
      reason: normalizeModerationReason(reason) || "—",
      durationSeconds: Number(durationSeconds) || 0,
      permanent: ["ban", "mute"].includes(type) && Number(durationSeconds) === 0,
    };
    if (context.isSupabase) {
      if (!cmsRead?.recordPunishment) throw Object.assign(new Error("supabase_commerce_unavailable"), { statusCode: 503 });
      await cmsRead.recordPunishment(punishment);
    } else {
      await db.collection("punishments").add({ ...punishment, at: FieldValue.serverTimestamp() });
    }
    const messages = { kick: "Игрок кикнут с сервера.", ban: "Игрок заблокирован на сервере.", mute: "Игроку выдан мут.", unban: "Блокировка игрока снята.", unmute: "Мут игрока снят." };
    recordUserEvent({ steamId64, personaName: cleanText(nickname, 64) || "Steam Player", status: "success", action: "server_punishment", message: messages[type] || "Наказание игрока выполнено.", details: { type, reason: normalizeModerationReason(reason), durationSeconds: Number(durationSeconds) || 0, administrator: context.uid } });
  };


  const iso = (value) => {
    const date = value?.toDate?.() || (value instanceof Date ? value : (typeof value === "string" || typeof value === "number" ? new Date(value) : null));
    return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
  };

  const privateLogsFromMemory = (req, context, onlineOnly = false) => {
    const allRows = listRecentAccess(context.siteId, 2000) || [];
    if (onlineOnly) {
      const cutoff = Date.now() - 5 * 60 * 1000;
      const sessions = new Map();
      for (const row of allRows) {
        if (Date.parse(row.lastSeenAt || 0) < cutoff) continue;
        const previous = sessions.get(row.sessionHash);
        if (!previous || Date.parse(row.lastSeenAt || 0) > Date.parse(previous.lastSeenAt || 0)) sessions.set(row.sessionHash, row);
      }
      const visitors = [...sessions.values()].sort((a, b) => Date.parse(b.lastSeenAt || 0) - Date.parse(a.lastSeenAt || 0));
      return { visitors, total: visitors.length, windowMinutes: 5, stale: true };
    }
    const byIp = new Map();
    for (const row of allRows) { if (!row.ip || !row.steamId64) continue; const ids = byIp.get(row.ip) || new Set(); ids.add(row.steamId64); byIp.set(row.ip, ids); }
    const q = String(req.query.q || "").trim().toLowerCase().slice(0, 120);
    const ip = String(req.query.ip || "").trim();
    const steamId64 = String(req.query.steamId64 || "").trim();
    const nickname = String(req.query.nickname || "").trim().toLowerCase();
    const path = String(req.query.path || "").trim().toLowerCase();
    const onlyMatches = req.query.onlyMatches === "true";
    const restrictedOnly = req.query.restrictedOnly === "true";
    const statusCode = [403, 404].includes(Number(req.query.statusCode)) ? Number(req.query.statusCode) : null;
    const filtered = allRows.map((row) => ({ ...row, matchingSteamIds: [...(byIp.get(row.ip) || [])], ipMatchCount: (byIp.get(row.ip) || new Set()).size })).filter((row) =>
      (!ip || row.ip === ip) && (!steamId64 || row.steamId64 === steamId64) && (!nickname || String(row.nickname || "").toLowerCase().includes(nickname)) &&
      (!path || String(row.path || "").toLowerCase().includes(path)) && (!onlyMatches || row.ipMatchCount > 1) && (!restrictedOnly || row.restrictedAttempt === true) &&
      (!statusCode || Number(row.statusCode) === statusCode) && (!q || [row.ip, row.steamId64, row.nickname, row.path].some((value) => String(value || "").toLowerCase().includes(q)))
    );
    const page = Math.max(1, Math.min(10000, Number.parseInt(String(req.query.page || "1"), 10) || 1));
    const limit = Math.max(1, Math.min(100, Number.parseInt(String(req.query.limit || "50"), 10) || 50));
    const start = (page - 1) * limit;
    return { entries: filtered.slice(start, start + limit), total: filtered.length, page, limit, hasMore: start + limit < filtered.length, stale: true };
  };

  // This guard is intentionally stricter than the general CMS guard:
  // visitor IPs and session trails are visible only to owner/admin.
  const privateGuard = (handler) => async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const denied = async (actor, role, reason) => {
      if (req.supabaseIdentity) {
        if (cmsRead) await cmsRead.recordAdminAudit({
          actorUid: actor || "guest", role: role || "guest", action: "private_access_denied",
          target: req.path, details: { method: req.method, reason }, siteId: "rusty-lub-online",
        }).catch(() => {});
        return;
      }
      await db.collection("adminAudit").add({
        actor: actor || null, role: role || "guest",
        action: "private_access_denied", target: req.path,
        details: { method: req.method, reason }, at: FieldValue.serverTimestamp(),
      }).catch(() => {});
    };
    if (!requestFrontendOrigin(req)) {
      await denied(null, "guest", "origin_rejected");
      return res.sendStatus(403);
    }
    let context;
    try {
      context = await contextFor(req);
    } catch (error) {
      let uid = null;
      try { uid = await authenticatedSteamUid(req); } catch {}
      await denied(uid, uid ? "user" : "guest", error?.message || "unauthorized");
      return res.status(403).json({ error: "forbidden" });
    }
    if (!["owner", "admin"].includes(context.role)) {
      await denied(context.uid, context.role, "role_not_allowed");
      return res.status(403).json({ error: "forbidden" });
    }
    const requestedSiteId = String(req.headers["x-site-id"] || "rusty-lub-online").trim();
    try {
      if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      if (requestedSiteId === "rusty-lub-online") await ensureDefaultSite(context.isSupabase);
      const site = context.isSupabase
        ? await cmsRead.getCmsSite(requestedSiteId)
        : await db.collection("cmsSites").doc(requestedSiteId).get().then((snapshot) => snapshot.exists ? snapshot.data() : null);
      if (!site || site.status !== "active") return res.status(404).json({ error: "site_not_available" });
      context.siteId = requestedSiteId;
    } catch (error) {
      if (isQuotaError(error) && requestedSiteId === DEFAULT_SITE.id) context.siteId = requestedSiteId;
      else {
        console.error("Private log request failed:", req.method, req.path, error?.message || "unknown error");
        return res.status(isQuotaError(error) ? 503 : 500).json({ error: isQuotaError(error) ? "quota_exceeded" : "private_logs_unavailable", ...(isQuotaError(error) ? { quotaExceeded: true } : {}) });
      }
    }
    const stateCacheKey = attachStateCache(req, res, context.siteId || DEFAULT_SITE.id);
    try { return await handler(req, res, context); }
    catch (error) {
      console.error("Private log request failed:", req.method, req.path, error?.message || "unknown error");
      if (isQuotaError(error) && req.method === "GET") {
        const cached = stateStore.get(stateCacheKey);
        if (req.path === "/cms/private-logs/online") {
          const memory = privateLogsFromMemory(req, context, true);
          const visitors = new Map((cached?.visitors || []).map((row) => [row.sessionHash, row]));
          for (const row of memory.visitors) visitors.set(row.sessionHash, row);
          const merged = [...visitors.values()].sort((a, b) => Date.parse(b.lastSeenAt || 0) - Date.parse(a.lastSeenAt || 0));
          return res.status(200).json({ ...cached, ...memory, visitors: merged, total: merged.length, quotaExceeded: true, stale: true });
        }
        if (req.path === "/cms/private-logs") {
          const memory = privateLogsFromMemory(req, context);
          const entries = new Map((cached?.entries || []).map((row) => [row.id, row]));
          for (const row of memory.entries) entries.set(row.id, row);
          const merged = [...entries.values()].sort((a, b) => Date.parse(b.lastSeenAt || 0) - Date.parse(a.lastSeenAt || 0));
          return res.status(200).json({ ...cached, ...memory, entries: merged.slice(0, memory.limit), total: Math.max(Number(cached?.total) || 0, memory.total), quotaExceeded: true, stale: true });
        }
        if (cached) return res.status(200).json({ ...cached, quotaExceeded: true, stale: true });
        const fallback = quotaFallback(req.path);
        if (fallback) return res.status(200).json({ ...fallback, quotaExceeded: true });
      }
      return res.status(isQuotaError(error) ? 503 : 500).json({ error: isQuotaError(error) ? "quota_exceeded" : "private_logs_unavailable", ...(isQuotaError(error) ? { quotaExceeded: true } : {}) });
    }
  };


  app.get("/cms/me", guard("moderator", async (_req, res, context) => {
    const publicId = context.role === "owner" ? null : await ensurePublicId(context.uid).catch(() => null);
    return res.json({ role: context.role, steamId64: context.steamId, publicId, restrictedAreas: restrictedAreasFor(context.role) });
  }));

  // --- Multi-site registry ------------------------------------------------
  // The primary Rusty.Lub site is provisioned lazily and idempotently.
  const DEFAULT_SITE = {
    id: "rusty-lub-online",
    domain: "rusty-lub.online",
    name: "Rusty.Lub",
    status: "active",
  };

  app.get("/cms/user-logs", guard("admin", async (req, res) => {
    const search = cleanText(String(req.query.search || ""), 120).toLowerCase();
    const selectedSteamId = normalizeSteamId64(req.query.steamId64);
    const status = String(req.query.status || "all");
    if (!["all", "success", "error"].includes(status)) return res.status(400).json({ error: "invalid_log_status" });
    const [storedUsers, logUsers, directoryUsers] = await Promise.all([
      req.supabaseIdentity ? Promise.resolve({ docs: [] }) : db.collection("users").limit(2000).get().catch(() => ({ docs: [] })),
      req.supabaseIdentity && supabaseUserActivityLog
        ? supabaseUserActivityLog.getPlayers().catch((error) => {
          console.warn("Supabase user activity list unavailable:", error?.message || "unknown error");
          return getUserActivityPlayers();
        })
        : Promise.resolve(getUserActivityPlayers()),
      Promise.resolve(getUserDirectoryUsers()),
    ]);
    const authPlayers = [];
    if (req.supabaseIdentity && supabaseAuth?.listAdminUsers) {
      try {
        const users = await supabaseAuth.listAdminUsers();
        for (const user of users) if (user.steamId64) {
          authPlayers.push({
            steamId64: user.steamId64,
            personaName: user.displayName || ("Игрок " + user.steamId64.slice(-4)),
            count: 0,
            lastEventAt: user.updatedAt || user.createdAt || null,
          });
        }
      } catch (error) {
        console.warn("Supabase users unavailable for user logs:", error?.message || "unknown error");
      }
    } else {
      try {
        let pageToken;
        do {
          const page = await auth.listUsers(1000, pageToken);
          for (const user of page.users) {
            const match = /^steam_(\d{17})$/.exec(user.uid);
            if (match) authPlayers.push({ steamId64: match[1], personaName: user.displayName || ("Игрок " + match[1].slice(-4)), count: 0, lastEventAt: user.metadata?.lastSignInTime || null });
          }
          pageToken = page.pageToken;
        } while (pageToken);
      } catch (error) {
        console.warn("Auth users unavailable for user logs:", error?.message || "unknown error");
      }
    }
    const allPlayers = new Map();
    for (const player of logUsers) allPlayers.set(player.steamId64, { ...player });
    for (const player of directoryUsers) allPlayers.set(player.steamId64, { ...(allPlayers.get(player.steamId64) || {}), ...player, personaName: player.personaName || player.displayName });
    for (const player of authPlayers) allPlayers.set(player.steamId64, { ...(allPlayers.get(player.steamId64) || {}), ...player, personaName: player.personaName || allPlayers.get(player.steamId64)?.personaName });
    for (const doc of storedUsers.docs) {
      const data = doc.data() || {};
      const steamId64 = normalizeSteamId64(data.steamId64 || data.steamId || doc.id.replace(/^steam_/, ""));
      if (!steamId64) continue;
      const previous = allPlayers.get(steamId64) || {};
      allPlayers.set(steamId64, { ...previous, steamId64, personaName: String(data.customDisplayName || data.displayName || previous.personaName || "Steam Player").slice(0, 64) });
    }
    for (const steamId64 of configuredOwnerIds) {
      const previous = allPlayers.get(steamId64) || {};
      allPlayers.set(steamId64, { ...previous, steamId64, personaName: previous.personaName || (steamId64 === "76561199180387602" ? "[EAC]{CHEATER} Rusty.Lub" : "Owner") });
    }
    const players = [...allPlayers.values()]
      .filter((player) => !search || player.steamId64.includes(search) || String(player.personaName || "").toLowerCase().includes(search))
      .map((player) => ({ steamId64: player.steamId64, personaName: player.personaName || "Steam Player", count: player.count || 0, lastEventAt: player.lastEventAt || null }))
      .sort((a, b) => a.personaName.localeCompare(b.personaName, "ru"));
    const selectedUser = selectedSteamId ? {
      steamId64: selectedSteamId,
      personaName: allPlayers.get(selectedSteamId)?.personaName || "Steam Player",
      events: req.supabaseIdentity && supabaseUserActivityLog
        ? await supabaseUserActivityLog.getLogs(selectedSteamId, status).catch((error) => {
          console.warn("Supabase user activity detail unavailable:", error?.message || "unknown error");
          return getUserActivityLogs(selectedSteamId, status);
        })
        : getUserActivityLogs(selectedSteamId, status),
    } : null;
    res.setHeader("Cache-Control", "private, no-store");
    return res.json({ players, selectedUser });
  }));
  const DEFAULT_PAGE_FALLBACK = [
    { id: "home", slug: "/", title: "Главная", order: 0, status: "draft", seo: { title: "Rusty.Lub — европейский сервер Rust Vanilla x1", description: "Rusty.Lub EU Medium — классический Vanilla x1.", image: "/brand/rustylub-logo.jpeg" }, createdAt: null, updatedAt: null, sections: [
      { id: "hero", type: "hero", title: "Добро пожаловать на Rusty.Lub", visible: true, content: { eyebrow: "RUSTY.LUB · EU MEDIUM", text: "Классический Vanilla без плагинов и упрощений. Рейты X1, команды до 12 игроков, союзы разрешены.", buttonText: "Подключиться", buttonUrl: "/servers" } },
      { id: "server", type: "cards", title: "Rusty.Lub EU Medium", visible: true, content: { items: [{ title: "Режим", text: "Vanilla x1" }, { title: "Карта", text: "Процедурная" }, { title: "Команда", text: "До 12 игроков" }, { title: "Слоты", text: "200" }, { title: "Регион", text: "Европа" }, { title: "Подключение", text: "202.36.95.233:26536" }] } },
      { id: "wipes", type: "cards", title: "Два вайпа в месяц", visible: true, content: { items: [{ title: "Global wipe", text: "Первый четверг месяца вместе с обновлением игры. Чертежи сбрасываются." }, { title: "Вайп карты", text: "Третий четверг месяца. Чертежи сохраняются." }] } },
      { id: "rules", type: "cards", title: "Три правила", visible: true, content: { items: [{ title: "Без читов", text: "Читы и сторонние программы, дающие нечестное преимущество, запрещены." }, { title: "Без травли", text: "Нельзя травить, угрожать и целенаправленно оскорблять игроков." }, { title: "Команда до 12", text: "Кланы и альянсы разрешены, в одной команде не больше 12 человек." }] } },
    ] },
    { id: "server", slug: "servers", title: "Сервер", order: 1, status: "draft", seo: { title: "Сервер Rusty.Lub EU Medium", description: "Параметры и подключение к Rusty.Lub EU Medium." }, createdAt: null, updatedAt: null, sections: [{ id: "server-hero", type: "hero", title: "Rusty.Lub EU Medium", visible: true, content: { eyebrow: "ЕВРОПА · VANILLA X1", text: "Европейский Vanilla x1 без игровых плагинов. Без доната. Команды до 12 игроков.", buttonText: "Подключиться", buttonUrl: "/servers" } }] },
    { id: "rules", slug: "rules", title: "Правила", order: 2, status: "draft", seo: { title: "Правила Rusty.Lub", description: "Правила сервера Rusty.Lub." }, createdAt: null, updatedAt: null, sections: [{ id: "rules-list", type: "cards", title: "Правила Rusty.Lub", visible: true, content: { items: [{ title: "Без читов", text: "Читы и сторонние программы, дающие нечестное преимущество, запрещены." }, { title: "Без травли", text: "Нельзя травить, угрожать и целенаправленно оскорблять игроков." }, { title: "Команда до 12", text: "Кланы и альянсы разрешены, в одной команде не больше 12 человек." }] } }] },
    { id: "wipe", slug: "wipes", title: "Вайпы", order: 3, status: "draft", seo: { title: "Расписание вайпов Rusty.Lub", description: "Global wipe в первый четверг, вайп карты в третий четверг." }, createdAt: null, updatedAt: null, sections: [{ id: "wipe-schedule", type: "cards", title: "Расписание вайпов", visible: true, content: { items: [{ title: "Global wipe", text: "Первый четверг месяца вместе с обновлением игры. Чертежи сбрасываются." }, { title: "Вайп карты", text: "Третий четверг месяца, через две недели после Global. Чертежи сохраняются." }, { title: "Время", text: "22:00 МСК зимой, 21:00 МСК летом." }, { title: "Ближайший вайп", text: "17 декабря 2026 года, 22:00 МСК." }] } }] },
    { id: "news", slug: "news", title: "Новости", order: 4, status: "draft", seo: { title: "Новости Rusty.Lub", description: "Новости и объявления Rusty.Lub." }, createdAt: null, updatedAt: null, sections: [] },
  ];

  const siteRow = (doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      domain: data.domain,
      name: data.name,
      status: data.status || "active",
      createdAt: iso(data.createdAt),
      updatedAt: iso(data.updatedAt),
    };
  };
  async function ensureDefaultSite(isSupabase = Boolean(supabaseCommerceRead)) {
    if (isSupabase && !cmsRead) throw Object.assign(new Error("supabase_commerce_unavailable"), { statusCode: 503 });
    if (isSupabase) {
      const existing = await cmsRead.getCmsSite(DEFAULT_SITE.id);
      if (!existing) await cmsRead.saveCmsSite(DEFAULT_SITE.id, { ...DEFAULT_SITE, createdAt: new Date().toISOString() }, { createOnly: true });
      return;
    }
    const ref = db.collection("cmsSites").doc(DEFAULT_SITE.id);
    const snapshot = await ref.get();
    if (!snapshot.exists) {
      await ref.create({
        ...DEFAULT_SITE,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }).catch((error) => {
        if (error?.code !== 6 && !/already exists/i.test(error?.message || "")) throw error;
      });
    }
  }
  const normalizeSiteDomain = (value) => {
    if (typeof value !== "string") return null;
    const domain = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    if (domain.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) return null;
    return domain;
  };

  app.get("/cms/sites", guard("moderator", async (_req, res, context) => {
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    await ensureDefaultSite(context.isSupabase);
    if (context.isSupabase) {
      const sites = await cmsRead.listCmsSites();
      const primary = sites.find((site) => site.id === DEFAULT_SITE.id) || { ...DEFAULT_SITE, createdAt: null };
      return res.json({ sites: [primary, ...sites.filter((site) => site.id !== DEFAULT_SITE.id)] });
    }
    const snapshot = await db.collection("cmsSites").orderBy("createdAt", "asc").get();
    const sites = snapshot.docs.map(siteRow);
    const primary = sites.find((site) => site.id === DEFAULT_SITE.id) || { ...DEFAULT_SITE, createdAt: null };
    return res.json({ sites: [primary, ...sites.filter((site) => site.id !== DEFAULT_SITE.id)] });
  }));

  app.post("/cms/sites", guard("admin", async (req, res, context) => {
    const domain = normalizeSiteDomain(req.body?.domain);
    const name = cleanText(req.body?.name || domain || "", 80);
    if (!domain || !name) return res.status(400).json({ error: "invalid_site" });
    const id = domain.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    if (context.isSupabase) {
      if (await cmsRead.getCmsSite(id) || await cmsRead.findCmsSiteByDomain(domain)) return res.status(409).json({ error: "site_exists" });
      const site = await cmsRead.saveCmsSite(id, { id, domain, name, status: "active", createdBy: context.uid, createdAt: new Date().toISOString() }, { createOnly: true });
      await audit(context, "site_create", id, { domain, name });
      return res.status(201).json({ site });
    }
    const ref = db.collection("cmsSites").doc(id);
    try {
      await ref.create({
        id, domain, name, status: "active",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdBy: context.uid,
      });
    } catch (error) {
      if (error?.code === 6 || /already exists/i.test(error?.message || "")) return res.status(409).json({ error: "site_exists" });
      throw error;
    }
    await audit(context, "site_create", id, { domain, name });
    return res.status(201).json({ site: siteRow(await ref.get()) });
  }));

  app.patch("/cms/sites/:siteId", guard("admin", async (req, res, context) => {
    const id = cleanText(req.params.siteId, 80);
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    if (context.isSupabase) {
      const existing = await cmsRead.getCmsSite(id);
      if (!existing) return res.status(404).json({ error: "site_not_found" });
      const update = {};
      if (req.body?.status !== undefined) {
        if (!["active", "inactive"].includes(req.body.status)) return res.status(400).json({ error: "invalid_site_status" });
        if (id === DEFAULT_SITE.id && req.body.status !== "active") return res.status(409).json({ error: "primary_site_cannot_be_disabled" });
        update.status = req.body.status;
      }
      if (req.body?.name !== undefined) {
        const nextName = cleanText(req.body.name, 80);
        if (!nextName) return res.status(400).json({ error: "invalid_site_name" });
        update.name = nextName;
      }
      if (req.body?.domain !== undefined) {
        const nextDomain = normalizeSiteDomain(req.body.domain);
        if (!nextDomain) return res.status(400).json({ error: "invalid_site_domain" });
        const duplicate = await cmsRead.findCmsSiteByDomain(nextDomain);
        if (duplicate && duplicate.id !== id) return res.status(409).json({ error: "site_domain_exists" });
        update.domain = nextDomain;
      }
      if (!Object.keys(update).length) return res.status(400).json({ error: "empty_site_update" });
      const site = await cmsRead.saveCmsSite(id, { ...existing, ...update });
      await audit(context, "site_update", id, update);
      return res.json({ site });
    }
    const ref = db.collection("cmsSites").doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) return res.status(404).json({ error: "site_not_found" });
    const update = { updatedAt: FieldValue.serverTimestamp() };
    if (req.body?.status !== undefined) {
      if (!["active", "inactive"].includes(req.body.status)) return res.status(400).json({ error: "invalid_site_status" });
      if (id === DEFAULT_SITE.id && req.body.status !== "active") return res.status(409).json({ error: "primary_site_cannot_be_disabled" });
      update.status = req.body.status;
    }
    if (req.body?.name !== undefined) {
      const name = cleanText(req.body.name, 80);
      if (!name) return res.status(400).json({ error: "invalid_site_name" });
      update.name = name;
    }
    if (req.body?.domain !== undefined) {
      const domain = normalizeSiteDomain(req.body.domain);
      if (!domain) return res.status(400).json({ error: "invalid_site_domain" });
      const duplicate = await db.collection("cmsSites").where("domain", "==", domain).limit(1).get();
      if (duplicate.docs.some((doc) => doc.id !== id)) return res.status(409).json({ error: "site_domain_exists" });
      update.domain = domain;
    }
    if (Object.keys(update).length === 1) return res.status(400).json({ error: "empty_site_update" });
    await ref.update(update);
    await audit(context, "site_update", id, {
      ...(update.domain ? { domain: update.domain } : {}),
      ...(update.name ? { name: update.name } : {}),
      ...(update.status ? { status: update.status } : {}),
    });
    return res.json({ site: siteRow(await ref.get()) });
  }));

  // Lightweight activity snapshot polled by the dashboard every few seconds (orders, chats, pages, players, F7).
  app.get("/cms/live", guard("moderator", async (_req, res, context) => {
    const reader = supabaseAdminOverviewRead;
    if (!context.isSupabase || !reader?.getLiveSnapshot) return res.status(503).json({ error: "live_snapshot_unavailable" });
    res.set("Cache-Control", "no-store");
    return res.json(await reader.getLiveSnapshot(context.siteId || DEFAULT_SITE.id));
  }));

  app.get("/cms/overview", guard("moderator", async (req, res, context) => {
    const siteId = context.siteId || DEFAULT_SITE.id;
    const privileged = ["owner", "admin"].includes(context.role);
    const nowMs = Date.now();

    if (req.supabaseIdentity) {
      if (!supabaseAdminOverviewRead || !supabaseAuth?.listAdminUsers) {
        return res.status(503).json({ error: "supabase_admin_overview_unavailable" });
      }
      const [
        users, pages, news, auditRows, orders, promos, wipes, entitlements, settings,
        recentLogsRows,
      ] = await Promise.all([
        supabaseAuth.listAdminUsers(),
        supabaseAdminOverviewRead.listCmsPages(siteId),
        supabaseAdminOverviewRead.getSiteContent(),
        supabaseAdminOverviewRead.listAdminAudit({ siteId, limit: 500 }),
        supabaseAdminOverviewRead.listOverviewOrders(siteId, { limit: 500 }),
        supabaseAdminOverviewRead.listPromoCodes(siteId, { limit: 200 }),
        supabaseAdminOverviewRead.listOverviewWipes(siteId, { limit: 100 }),
        supabaseAdminOverviewRead.listOverviewEntitlements(siteId, { limit: 500 }),
        supabaseAdminOverviewRead.getCmsPrivateData(siteId, "settings"),
        privileged ? supabaseAdminOverviewRead.listPrivateAccess(siteId, { limit: 2000 }) : Promise.resolve([]),
      ]);
      const userCount = Math.max(users.length, configuredOwnerIds.size);
      const banned = users.filter((row) => row.banned === true).length;
      const toMillis = (value) => value?.toMillis?.() ?? (typeof value === "number" ? value : (value ? new Date(value).getTime() : 0));
      const orderDate = (data) => toMillis(data.paidAt || data.createdAt);
      const paidOrders = orders.filter((row) => row.status === "paid");
      const sumAmount = (rows) => rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
      const todayStart = new Date(nowMs); todayStart.setHours(0, 0, 0, 0);
      const inWindow = (days) => paidOrders.filter((row) => orderDate(row) >= nowMs - days * 86400_000);
      const paidToday = paidOrders.filter((row) => orderDate(row) >= todayStart.getTime());
      const paid7 = inWindow(7);
      const paid30 = inWindow(30);
      const recentUsers = users.slice().sort((left, right) =>
        toMillis(right.createdAt) - toMillis(left.createdAt)
      ).slice(0, 6).map((row) => ({
        uid: row.uid,
        name: configuredOwnerIds.has(row.steamId64) && row.steamId64 === "76561199180387602"
          ? "[EAC]{CHEATER} Rusty.Lub" : row.displayName || null,
        steamId64: row.steamId64,
        at: iso(row.createdAt),
      }));
      for (const steamId64 of configuredOwnerIds) {
        if (!recentUsers.some((row) => row.steamId64 === steamId64)) {
          recentUsers.unshift({
            uid: "steam_" + steamId64,
            name: steamId64 === "76561199180387602" ? "[EAC]{CHEATER} Rusty.Lub" : "Owner",
            steamId64,
            at: null,
          });
        }
      }
      recentUsers.splice(6);
      const recentOrders = orders.slice(0, 6).map((row) => ({
        id: row.id, amount: row.amount ?? null, status: row.status || "",
        promoCode: row.promoCode || null, at: iso(row.createdAt),
      }));
      const siteAuditDocs = auditRows.filter((row) => row.siteId === siteId && toMillis(row.at) >= nowMs - 86400_000);
      const recentActivity = siteAuditDocs.map((row) => ({ ...row, at: iso(row.at) }))
        .sort((left, right) => toMillis(right.at) - toMillis(left.at)).slice(0, 10);
      const revenueByDay = Array.from({ length: 30 }, (_, index) => {
        const day = new Date(nowMs); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - (29 - index));
        const next = day.getTime() + 86400_000;
        const rows = paidOrders.filter((row) => orderDate(row) >= day.getTime() && orderDate(row) < next);
        return { date: day.toISOString().slice(0, 10), revenue: sumAmount(rows), orders: rows.length };
      });
      const productTotals = new Map();
      for (const row of paidOrders) {
        const product = String(row.product || row.productName || row.vipTitle || "Товар").slice(0, 100);
        productTotals.set(product, (productTotals.get(product) || 0) + 1);
      }
      const topProducts = [...productTotals].sort((left, right) => right[1] - left[1])
        .slice(0, 3).map(([name, count]) => ({ name, count }));
      const deliveryQueue = orders.filter((row) =>
        ["retry_pending", "pending", "failed", "error"].includes(String(row.vipStatus || row.fulfillmentStatus || "").toLowerCase()) ||
        Boolean(row.vipDeliveryError)
      ).slice(0, 10).map((row) => ({
        id: row.id, product: row.product || row.productName || "VIP",
        status: row.vipDeliveryError ? "error" : (row.vipStatus || row.fulfillmentStatus || "pending"),
        error: row.vipDeliveryError || null, amount: row.amount ?? null,
      }));
      const activePromos = promos.map((row) => ({
        code: row.code, usedCount: Number(row.usedCount) || 0, maxUses: Number(row.maxUses) || 0,
        active: row.active !== false, expiresAt: iso(row.expiresAt),
      })).filter((promo) => promo.active && (!promo.expiresAt || toMillis(promo.expiresAt) > nowMs)).slice(0, 8);
      const latestWipe = wipes.slice().sort((left, right) =>
        toMillis(right.createdAt || right.wipedAt) - toMillis(left.createdAt || left.wipedAt)
      )[0] || null;
      const [rustProbe, steamProbe] = await Promise.allSettled([
        sendRconCommand("serverinfo", 4500).then((raw) => {
          const info = typeof raw === "string" ? JSON.parse(raw) : raw;
          const players = Number(info?.Players ?? info?.players);
          const maxPlayers = Number(info?.MaxPlayers ?? info?.maxPlayers ?? info?.maxplayers);
          if (!Number.isInteger(players) || players < 0 ||
              !Number.isInteger(maxPlayers) || maxPlayers < 1 || players > maxPlayers) {
            throw new Error("Invalid Rust serverinfo response");
          }
          return { players, maxPlayers, status: "online" };
        }),
        process.env.NODE_ENV === "test"
          ? Promise.resolve(null)
          : fetch("https://steamcommunity.com/openid/login", { signal: AbortSignal.timeout(4000) })
              .then((response) => {
                if (!response.ok) throw new Error("Steam OpenID returned HTTP " + response.status);
                return true;
              }),
      ]);
      const rustStatus = rustProbe.status === "fulfilled" ? rustProbe.value : { status: "offline" };
      const result = {
        recentUsers, recentOrders, recentActivity, siteId,
        counts: {
          users: userCount, activeUsers: Math.max(0, userCount - banned), banned,
          orders: orders.length, paid: paidOrders.length,
          activeVip: entitlements.filter((row) => row.status === "active" && toMillis(row.expiresAt) > nowMs).length,
          promos: promos.length, wipes: wipes.length, pages: pages.length,
          drafts: pages.filter((page) => page.status === "draft").length,
          publishedPages: pages.filter((page) => page.status !== "draft").length,
          events24h: siteAuditDocs.length,
        },
        finance: {
          today: { revenue: sumAmount(paidToday), orders: paidToday.length },
          days7: { revenue: sumAmount(paid7), orders: paid7.length },
          days30: { revenue: sumAmount(paid30), orders: paid30.length },
          averageCheck: paidOrders.length ? sumAmount(paidOrders) / paidOrders.length : 0,
          paidOrders: paidOrders.length, topProducts, chart: revenueByDay,
        },
        deliveryQueue,
        rust: {
          available: rustProbe.status === "fulfilled",
          online: rustProbe.status === "fulfilled" ? rustStatus.players : null,
          players: rustProbe.status === "fulfilled" ? rustStatus.players : null,
          slots: rustProbe.status === "fulfilled" ? rustStatus.maxPlayers : null,
          fps: null, status: rustStatus.status,
          lastWipeAt: iso(latestWipe?.wipedAt || latestWipe?.createdAt),
          nextWipeAt: iso(latestWipe?.nextWipeAt),
        },
        activePromos,
        maintenanceMode: settings?.maintenanceMode === true,
        services: {
          backend: "online", database: "online", supabase: "online", firestore: "not_used",
          steamAuth: steamProbe.status === "fulfilled" ? (steamProbe.value === null ? "unknown" : "online") : "offline",
          rust: rustStatus.status,
        },
      };
      if (privileged) {
        const liveRowsBySession = new Map();
        for (const row of recentLogsRows.filter((entry) => toMillis(entry.lastSeenAt) >= nowMs - 5 * 60_000).slice(0, 1000)) {
          const key = row.sessionHash || row.id;
          const previous = liveRowsBySession.get(key);
          if (!previous || toMillis(row.lastSeenAt) > toMillis(previous.lastSeenAt)) liveRowsBySession.set(key, row);
        }
        const liveRows = [...liveRowsBySession.values()];
        const popular = new Map();
        for (const row of recentLogsRows) {
          if (toMillis(row.lastSeenAt || row.createdAt) < nowMs - 86400_000) continue;
          const path = String(row.path || "/").slice(0, 200);
          popular.set(path, (popular.get(path) || 0) + (Number(row.hits) || 1));
        }
        const byIp = new Map();
        for (const row of recentLogsRows) {
          if (!row.ip || !row.steamId64 || toMillis(row.lastSeenAt || row.createdAt) < nowMs - 30 * 86400_000) continue;
          const ids = byIp.get(row.ip) || new Set();
          ids.add(row.steamId64);
          byIp.set(row.ip, ids);
        }
        const anomalies = recentLogsRows.filter((row) =>
          row.restrictedAttempt === true && toMillis(row.lastSeenAt || row.createdAt) >= nowMs - 3600_000 &&
          [403, 404].includes(Number(row.statusCode || row.httpStatus))
        );
        result.privateMetrics = {
          live: {
            total: liveRows.length,
            steam: liveRows.filter((row) => Boolean(row.steamId64)).length,
            guests: liveRows.filter((row) => !row.steamId64).length,
          },
          popularPages: [...popular].sort((left, right) => right[1] - left[1])
            .slice(0, 5).map(([path, views]) => ({ path, views })),
          newIpMatches: [...byIp].filter(([, ids]) => ids.size > 1).length,
          anomalies1h: anomalies.length,
        };
      }
      return res.json({ ...result, newsCount: news?.news?.length || 0, status });
    }

    const count = async (query) => (await query.count().get()).data().count;
    const now = Timestamp.fromMillis(nowMs);
    const since24h = Timestamp.fromMillis(nowMs - 86400_000);
    const since5m = Timestamp.fromMillis(nowMs - 5 * 60_000);
    const sinceHour = Timestamp.fromMillis(nowMs - 3600_000);
    await ensureDefaultSite(false);
    await ensurePrimaryPages(siteId, false);

    // Commerce and game records are legacy top-level collections. Filter in memory
    // so records explicitly assigned to another site never leak into this overview.
    const [rawUserCount, banned, pageCount, draftCount, news, auditSnapshot,
      orderSnapshot, promoSnapshot, wipeSnapshot, entitlementSnapshot, settingsSnapshot] = await Promise.all([
      count(db.collection("users")),
      count(db.collection("bans")),
      count(pageCollection(siteId, false)),
      count(pageCollection(siteId, false).where("status", "==", "draft")),
      db.collection(CONTENT_DOC[0]).doc(CONTENT_DOC[1]).get(),
      db.collection("adminAudit").where("at", ">", since24h).get(),
      db.collection("orders").orderBy("createdAt", "desc").limit(500).get(),
      db.collection("promoCodes").orderBy("createdAt", "desc").limit(200).get(),
      db.collection("rustStatsWipes").orderBy("createdAt", "desc").limit(100).get().catch(() => ({ docs: [] })),
      db.collection("entitlements").limit(500).get(),
      settingsRef(siteId, false).get(),
    ]);
    const userCount = Math.max(Number(rawUserCount) || 0, configuredOwnerIds.size);
    const belongsToSite = (data) => !data.siteId ? siteId === DEFAULT_SITE.id : data.siteId === siteId;
    const orders = orderSnapshot.docs.filter((doc) => belongsToSite(doc.data()));
    const paidOrders = orders.filter((doc) => doc.data().status === "paid");
    const promos = promoSnapshot.docs.filter((doc) => belongsToSite(doc.data()));
    const wipes = wipeSnapshot.docs.filter((doc) => belongsToSite(doc.data()));
    const entitlements = entitlementSnapshot.docs.filter((doc) => belongsToSite(doc.data()));
    const toMillis = (value) => value?.toMillis?.() ?? (typeof value === "number" ? value : (value ? new Date(value).getTime() : 0));
    const orderDate = (data) => toMillis(data.paidAt || data.createdAt);
    const sumAmount = (rows) => rows.reduce((sum, doc) => sum + (Number(doc.data().amount) || 0), 0);
    const todayStart = new Date(nowMs); todayStart.setHours(0, 0, 0, 0);
    const inWindow = (days) => paidOrders.filter((doc) => orderDate(doc.data()) >= nowMs - days * 86400_000);
    const paidToday = paidOrders.filter((doc) => orderDate(doc.data()) >= todayStart.getTime());
    const paid7 = inWindow(7);
    const paid30 = inWindow(30);
    const paidInSelectedWindow = paid30;
    const averageCheck = paidOrders.length ? sumAmount(paidOrders) / paidOrders.length : 0;

    const recentUsersSnapshot = await db.collection("users").orderBy("createdAt", "desc").limit(6).get();
    const recentUsers = recentUsersSnapshot.docs.map((doc) => {
      const data = doc.data();
      const steamId64 = data.steamId64 || doc.id.replace(/^steam_/, "");
      return { uid: doc.id, name: configuredOwnerIds.has(steamId64) && steamId64 === "76561199180387602" ? "[EAC]{CHEATER} Rusty.Lub" : data.displayName || null, steamId64, at: iso(data.createdAt) };
    });
    for (const steamId64 of configuredOwnerIds) if (!recentUsers.some((row) => row.steamId64 === steamId64)) recentUsers.unshift({ uid: "steam_" + steamId64, name: steamId64 === "76561199180387602" ? "[EAC]{CHEATER} Rusty.Lub" : "Owner", steamId64, at: null });
    recentUsers.splice(6);
    const recentOrders = orders.slice(0, 6).map((doc) => {
      const data = doc.data();
      return { id: doc.id, amount: data.amount ?? null, status: data.status || "", promoCode: data.promoCode || null, at: iso(data.createdAt) };
    });
    const siteAuditDocs = auditSnapshot.docs.filter((doc) => doc.data().siteId === siteId);
    const recentActivity = siteAuditDocs.map((doc) => ({ ...doc.data(), id: doc.id, at: iso(doc.data().at) }))
      .sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime()).slice(0, 10);

    const revenueByDay = Array.from({ length: 30 }, (_, index) => {
      const day = new Date(nowMs); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - (29 - index));
      const next = day.getTime() + 86400_000;
      const rows = paidOrders.filter((doc) => orderDate(doc.data()) >= day.getTime() && orderDate(doc.data()) < next);
      return { date: day.toISOString().slice(0, 10), revenue: sumAmount(rows), orders: rows.length };
    });
    const productTotals = new Map();
    for (const doc of paidOrders) {
      const data = doc.data();
      const product = String(data.product || data.productName || data.vipTitle || "Товар").slice(0, 100);
      productTotals.set(product, (productTotals.get(product) || 0) + 1);
    }
    const topProducts = [...productTotals].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, count]) => ({ name, count }));
    const deliveryQueue = orders.filter((doc) => {
      const data = doc.data();
      return ["retry_pending", "pending", "failed", "error"].includes(String(data.vipStatus || data.fulfillmentStatus || "").toLowerCase())
        || Boolean(data.vipDeliveryError);
    }).slice(0, 10).map((doc) => {
      const data = doc.data();
      return { id: doc.id, product: data.product || data.productName || "VIP", status: data.vipDeliveryError ? "error" : (data.vipStatus || data.fulfillmentStatus || "pending"), error: data.vipDeliveryError || null, amount: data.amount ?? null };
    });
    const activePromos = promos.map((doc) => ({ code: doc.id, usedCount: Number(doc.data().usedCount) || 0, maxUses: Number(doc.data().maxUses) || 0, active: doc.data().active !== false, expiresAt: iso(doc.data().expiresAt) }))
      .filter((promo) => promo.active && (!promo.expiresAt || new Date(promo.expiresAt).getTime() > nowMs)).slice(0, 8);
    const latestWipeDoc = wipes.slice().sort((a, b) => toMillis(b.data().createdAt || b.data().wipedAt) - toMillis(a.data().createdAt || a.data().wipedAt))[0];
    const latestWipe = latestWipeDoc?.data() || null;
    // Report live dependency checks, not configuration flags. The previous
    // implementation passed static config into this field, which made Rust and
    // Steam permanently appear as "unknown" and Firestore always appear online.
    const [firestoreProbe, rustProbe, steamProbe] = await Promise.allSettled([
      db.collection("users").limit(1).get(),
      sendRconCommand("serverinfo", 4500).then((raw) => {
        const info = typeof raw === "string" ? JSON.parse(raw) : raw;
        const players = Number(info?.Players ?? info?.players);
        const maxPlayers = Number(info?.MaxPlayers ?? info?.maxPlayers ?? info?.maxplayers);
        if (!Number.isInteger(players) || players < 0 ||
            !Number.isInteger(maxPlayers) || maxPlayers < 1 || players > maxPlayers) {
          throw new Error("Invalid Rust serverinfo response");
        }
        return { players, maxPlayers, status: "online" };
      }),
      process.env.NODE_ENV === "test"
        ? Promise.resolve(null)
        : fetch("https://steamcommunity.com/openid/login", { signal: AbortSignal.timeout(4000) })
            .then((response) => {
              if (!response.ok) throw new Error("Steam OpenID returned HTTP " + response.status);
              return true;
            }),
    ]);
    const rustStatus = rustProbe.status === "fulfilled" ? rustProbe.value : { status: "offline" };
    const services = {
      backend: "online",
      firestore: firestoreProbe.status === "fulfilled" ? "online" : "offline",
      steamAuth: steamProbe.status === "fulfilled" ? (steamProbe.value === null ? "unknown" : "online") : "offline",
      rust: rustStatus.status,
    };
    const settings = settingsSnapshot.data() || {};
    const result = {
      recentUsers, recentOrders, recentActivity, siteId,
      counts: {
        users: userCount, activeUsers: Math.max(0, userCount - banned), banned,
        orders: orders.length, paid: paidOrders.length, activeVip: entitlements.filter((doc) => doc.data().status === "active" && toMillis(doc.data().expiresAt) > nowMs).length,
        promos: promos.length, wipes: wipes.length, pages: pageCount, drafts: draftCount,
        publishedPages: Math.max(0, pageCount - draftCount), events24h: siteAuditDocs.length,
      },
      finance: {
        today: { revenue: sumAmount(paidToday), orders: paidToday.length },
        days7: { revenue: sumAmount(paid7), orders: paid7.length },
        days30: { revenue: sumAmount(paid30), orders: paid30.length },
        averageCheck, paidOrders: paidOrders.length, topProducts, chart: revenueByDay,
      },
      deliveryQueue,
      rust: {
        available: rustProbe.status === "fulfilled",
        online: rustProbe.status === "fulfilled" ? rustStatus.players : null,
        players: rustProbe.status === "fulfilled" ? rustStatus.players : null,
        slots: rustProbe.status === "fulfilled" ? rustStatus.maxPlayers : null,
        fps: null, status: rustStatus.status,
        lastWipeAt: iso(latestWipe?.wipedAt || latestWipe?.createdAt),
        nextWipeAt: iso(latestWipe?.nextWipeAt),
      },
      activePromos,
      maintenanceMode: settings.maintenanceMode === true,
      services,
    };

    if (privileged) {
      if (context.isSupabase && !cmsRead?.listPrivateAccess) {
        return res.status(503).json({ error: "supabase_private_logs_unavailable" });
      }
      const recentLogsRows = context.isSupabase
        ? await cmsRead.listPrivateAccess(siteId, { limit: 2000 })
        : (await db.collection("cmsSites").doc(siteId).collection("privateAccessLogs").limit(2000).get())
          .docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      const liveRowsBySession = new Map();
      for (const row of recentLogsRows.filter((entry) => toMillis(entry.lastSeenAt) >= since5m.toMillis()).slice(0, 1000)) {
        const key = row.sessionHash || row.id;
        const previous = liveRowsBySession.get(key);
        if (!previous || toMillis(row.lastSeenAt) > toMillis(previous.lastSeenAt)) liveRowsBySession.set(key, row);
      }
      const liveRows = [...liveRowsBySession.values()];
      const popular = new Map();
      for (const row of recentLogsRows) {
        if (toMillis(row.lastSeenAt || row.createdAt) < nowMs - 86400_000) continue;
        const path = String(row.path || "/").slice(0, 200);
        popular.set(path, (popular.get(path) || 0) + (Number(row.hits) || 1));
      }
      const byIp = new Map();
      for (const row of recentLogsRows) {
        if (!row.ip || !row.steamId64 || toMillis(row.lastSeenAt || row.createdAt) < nowMs - 30 * 86400_000) continue;
        const ids = byIp.get(row.ip) || new Set(); ids.add(row.steamId64); byIp.set(row.ip, ids);
      }
      const anomalies = recentLogsRows.filter((row) =>
        row.restrictedAttempt === true && toMillis(row.lastSeenAt || row.createdAt) >= nowMs - 3600_000 &&
        [403, 404].includes(Number(row.statusCode || row.httpStatus))
      );
      result.privateMetrics = {
        live: { total: liveRows.length, steam: liveRows.filter((row) => Boolean(row.steamId64)).length, guests: liveRows.filter((row) => !row.steamId64).length },
        popularPages: [...popular].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([path, views]) => ({ path, views })),
        newIpMatches: [...byIp].filter(([, ids]) => ids.size > 1).length,
        anomalies1h: anomalies.length,
      };
    }
    return res.json({ ...result, newsCount: news.data()?.news?.length || 0, status });
  }));

  async function userRows(docs) {
    const refs = docs.flatMap((doc) => [db.collection("bans").doc(doc.id), db.collection("userAccess").doc(doc.id)]);
    const extra = refs.length ? await db.getAll(...refs) : [];
    return docs.map((doc, index) => {
      const data = doc.data();
      const ban = extra[index * 2];
      const access = extra[index * 2 + 1];
      const banData = ban.exists ? ban.data() : null;
      const banActive = !!banData && !(banData.expiresAt?.toMillis?.() <= Date.now());
      return {
        uid: doc.id,
        publicId: data.publicId || null,
        steamId64: data.steamId64 || doc.id.slice("steam_".length),
        displayName: data.displayName || null,
        avatarUrl: data.avatarUrl || null,
        profileUrl: "https://steamcommunity.com/profiles/" + (data.steamId64 || doc.id.slice("steam_".length)),
        role: configuredOwnerIds.has(normalizeSteamId64(data.steamId64 || doc.id.slice("steam_".length))) ? "owner" : ["admin", "moderator"].includes(data.role) ? data.role : "user",
        roleStored: typeof data.role === "string" && data.role.length > 0,
        discord: data.discordUsername || null,
        multiAccount: data.possibleMultiAccount === true ? Number(data.registrationIpAccountCount) || 2 : 0,
        createdAt: iso(data.createdAt),
        updatedAt: iso(data.updatedAt),
        lastIp: access.data()?.lastIp || null,
        lastIpAt: iso(access.data()?.lastIpAt),
        banned: banActive,
        ban: banActive ? { reason: banData.reason, expiresAt: iso(banData.expiresAt), at: iso(banData.bannedAt) } : null,
      };
    });
  }

  app.get("/cms/users", guard("moderator", async (req, res, context) => {
    const q = cleanText(String(req.query.q || ""), 64).toLowerCase();
    const roleFilter = ["owner", "admin", "moderator", "user"].includes(req.query.role) ? req.query.role : "";
    const statusFilter = ["active", "banned"].includes(req.query.status) ? req.query.status : "";
    if (req.supabaseIdentity && supabaseAuth?.listAdminUsers) {
      const rows = await supabaseAuth.listAdminUsers();
      let users = rows.filter((row) =>
        (!q || [row.displayName, row.steamId64, row.publicId].some((value) => String(value || "").toLowerCase().includes(q))) &&
        (!roleFilter || row.role === roleFilter) &&
        (!statusFilter || (statusFilter === "banned" ? row.banned : !row.banned))
      );
      if (context.role === "moderator") users = users.filter((row) => row.role === "user").map((row) => ({ ...row, lastIp: null, lastIpAt: null }));
      users.sort((left, right) => String(right.lastIpAt || right.createdAt || "").localeCompare(String(left.lastIpAt || left.createdAt || "")));
      res.setHeader("Cache-Control", "private, no-store");
      return res.json({ users, next: null });
    }
    const merged = new Map();
    const authUsers = [];
    try {
      let pageToken;
      do {
        const page = await auth.listUsers(1000, pageToken);
        authUsers.push(...page.users);
        pageToken = page.pageToken;
      } while (pageToken);
    } catch (error) {
      console.warn("Firebase Auth user listing unavailable:", error?.message || "unknown error");
    }
    for (const user of authUsers) {
      const match = /^steam_(\d{17})$/.exec(user.uid);
      if (!match) continue;
      const steamId64 = match[1];
      merged.set(steamId64, {
        uid: user.uid, steamId64, displayName: user.displayName || ("Игрок " + steamId64.slice(-4)),
        avatarUrl: user.photoURL || null, profileUrl: "https://steamcommunity.com/profiles/" + steamId64,
        role: configuredOwnerIds.has(steamId64) ? "owner" : (["admin", "moderator"].includes(user.customClaims?.role) ? user.customClaims.role : "user"),
        authRole: ["owner", "admin", "moderator", "user"].includes(user.customClaims?.role) ? user.customClaims.role : null,
        discord: null, multiAccount: 0, createdAt: user.metadata?.creationTime || null,
        updatedAt: user.metadata?.lastRefreshTime || null, lastIp: null, lastIpAt: user.metadata?.lastSignInTime || null,
        banned: user.disabled === true, authDisabled: user.disabled === true, ban: null, publicId: null,
      });
    }
    for (const row of getUserDirectoryUsers()) {
      if (!row?.steamId64) continue;
      const previous = merged.get(row.steamId64) || {};
      merged.set(row.steamId64, { ...previous, ...row, uid: "steam_" + row.steamId64,
        displayName: row.displayName || row.personaName || previous.displayName,
        avatarUrl: row.avatarUrl || previous.avatarUrl,
        role: configuredOwnerIds.has(row.steamId64) ? "owner" : (row.role || previous.role || "user"),
        profileUrl: "https://steamcommunity.com/profiles/" + row.steamId64,
        createdAt: previous.createdAt || row.createdAt || null,
        lastIp: previous.lastIp || null, lastIpAt: previous.lastIpAt || row.lastSeenAt || null,
        banned: typeof row.banned === "boolean" ? row.banned : previous.banned === true,
        directoryBanned: typeof row.banned === "boolean" ? row.banned : previous.directoryBanned,
        ban: previous.ban || null,
      });
    }
    let docs = [];
    let firestoreAvailable = true;
    try {
      const snapshot = await db.collection("users").limit(5000).get();
      docs = snapshot.docs;
    } catch (error) {
      firestoreAvailable = false;
      console.warn("Firestore user listing unavailable; using Auth/RAM registry:", error?.message || "unknown error");
    }
    if (docs.length) {
      try {
        const rows = await userRows(docs);
        for (const row of rows) {
          const previous = merged.get(row.steamId64) || {};
          merged.set(row.steamId64, { ...previous, ...row,
            displayName: previous.displayName || row.displayName,
            avatarUrl: previous.avatarUrl || row.avatarUrl,
            role: configuredOwnerIds.has(row.steamId64) ? "owner" : (previous.authRole || (row.roleStored ? row.role : (previous.role || row.role))),
            banned: typeof previous.directoryBanned === "boolean" ? previous.directoryBanned : (row.banned === true || previous.banned === true),
          });
        }
      } catch (error) {
        console.warn("Firestore user enrichment skipped:", error?.message || "unknown error");
      }
    }
    for (const steamId64 of configuredOwnerIds) {
      const previous = merged.get(steamId64) || {};
      merged.set(steamId64, { uid: "steam_" + steamId64, steamId64, displayName: previous.displayName || (steamId64 === "76561199180387602" ? "[EAC]{CHEATER} Rusty.Lub" : "Owner"), avatarUrl: previous.avatarUrl || null, profileUrl: "https://steamcommunity.com/profiles/" + steamId64, role: "owner", publicId: previous.publicId || null, discord: previous.discord || null, multiAccount: previous.multiAccount || 0, createdAt: previous.createdAt || null, updatedAt: previous.updatedAt || null, lastIp: previous.lastIp || null, lastIpAt: previous.lastIpAt || null, banned: previous.banned === true, ban: previous.ban || null });
    }
    let users = [...merged.values()].filter((row) =>
      (!q || [row.displayName, row.steamId64, row.publicId].some((value) => String(value || "").toLowerCase().includes(q))) &&
      (!roleFilter || row.role === roleFilter) &&
      (!statusFilter || (statusFilter === "banned" ? row.banned : !row.banned))
    );
    if (context.role === "moderator") users = users.filter((row) => row.role === "user").map((row) => ({ ...row, lastIp: null, lastIpAt: null }));
    users.sort((a, b) => String(b.lastIpAt || b.createdAt || "").localeCompare(String(a.lastIpAt || a.createdAt || "")));
    res.setHeader("Cache-Control", "private, no-store");
    return res.json({ users, next: null, ...(!firestoreAvailable ? { quotaExceeded: true } : {}) });
  }));

  app.get("/cms/users/:uid", guard("moderator", async (req, res, context) => {
    if (!STEAM_UID.test(req.params.uid)) return res.status(400).json({ error: "invalid_user" });
    if (req.supabaseIdentity && supabaseAuth?.getAdminUserDetails) {
      const detail = await supabaseAuth.getAdminUserDetails(req.params.uid.slice("steam_".length));
      if (!detail) return res.status(404).json({ error: "not_found" });
      if (context.role === "moderator" && detail.user.role !== "user") return res.status(403).json({ error: "moderator_user_only" });
      res.setHeader("Cache-Control", "private, no-store");
      return res.json({
        user: detail.user,
        ips: context.role === "moderator" ? [] : detail.ips,
        orders: context.role === "moderator" ? [] : detail.orders,
      });
    }
    const uid = req.params.uid;
    const steamId64 = uid.slice("steam_".length);
    const [doc, authUser] = await Promise.all([
      db.collection("users").doc(uid).get().catch((error) => {
        console.warn("User detail Firestore lookup unavailable:", error?.message || "unknown error");
        return null;
      }),
      typeof auth.getUser === "function" ? auth.getUser(uid).catch(() => null) : Promise.resolve(null),
    ]);
    const data = doc?.exists ? doc.data() : null;
    const directoryUser = getUserDirectoryUsers().find((player) => player.steamId64 === steamId64) || null;
    if (!data && !authUser && !directoryUser) return res.status(doc ? 404 : 503).json({ error: doc ? "not_found" : "user_lookup_unavailable" });
    const profileRole = configuredOwnerIds.has(normalizeSteamId64(steamId64)) ? "owner" :
      (authUser?.customClaims?.role || data?.role || directoryUser?.role || "user");
    if (context.role === "moderator" && profileRole !== "user") return res.status(403).json({ error: "moderator_user_only" });
    let row;
    if (doc?.exists) {
      try { [row] = await userRows([doc]); } catch (error) {
        console.warn("User detail enrichment unavailable:", error?.message || "unknown error");
      }
    }
    row ||= {
      uid, publicId: null, steamId64, displayName: authUser?.displayName || directoryUser?.displayName || directoryUser?.personaName || ("Игрок " + steamId64.slice(-4)),
      avatarUrl: authUser?.photoURL || directoryUser?.avatarUrl || null,
      profileUrl: "https://steamcommunity.com/profiles/" + steamId64, role: profileRole,
      discord: null, multiAccount: 0, createdAt: authUser?.metadata?.creationTime || directoryUser?.createdAt || null,
      updatedAt: null, lastIp: null, lastIpAt: authUser?.metadata?.lastSignInTime || directoryUser?.lastSeenAt || null,
      banned: authUser?.disabled === true || directoryUser?.banned === true, ban: null,
    };
    row.role = profileRole;
    const [gameStats, access, orders, privateSecurity, entitlementSnapshot] = await Promise.all([
      db.collection("rustStatsPlayers").doc(steamId64).get().catch(() => null),
      db.collection("userAccess").doc(uid).get().catch(() => null),
      db.collection("orders").where("userId", "==", uid).limit(10).get().catch(() => ({ docs: [] })),
      db.collection("users").doc(uid).collection("privateSecurity").doc("access").get().catch(() => null),
      db.collection("entitlements").where("userId", "==", uid).limit(20).get().catch(() => ({ docs: [] })),
    ]);
    const gameData = gameStats?.data() || {};
    const vipDoc = [...entitlementSnapshot.docs].sort((a, b) =>
      (b.data()?.permanent === true ? Number.MAX_SAFE_INTEGER : (b.data()?.expiresAt?.toMillis?.() || 0)) -
      (a.data()?.permanent === true ? Number.MAX_SAFE_INTEGER : (a.data()?.expiresAt?.toMillis?.() || 0)))[0];
    const vipData = vipDoc?.data() || null;
    const vipExpiryMs = vipData?.expiresAt?.toMillis?.() ?? null;
    const vip = vipData ? {
      entitlementId: vipDoc.id,
      status: vipData.status || "unknown",
      permanent: vipData.permanent === true,
      expiresAt: orderTime(vipData.expiresAt),
      remainingMs: vipData.permanent === true ? null : Math.max(0, (vipExpiryMs || 0) - Date.now()),
      active: vipData.status === "active" && (vipData.permanent === true || (vipExpiryMs !== null && vipExpiryMs > Date.now())),
      canRevoke: ["active", "grant_pending", "revoke_pending"].includes(vipData.status),
      deliveryAttempts: Number(vipData.deliveryAttempts) || 0,
      lastDeliveryError: vipData.lastDeliveryError || null,
    } : null;
    return res.json({
      user: { ...row, activityPoints:Math.max(0,Number(gameData.activityPoints)||0),playtimeSeconds:Math.max(0,Number(gameData.playtimeSeconds)||0),unrewardedPlaytimeSec:Math.max(0,Number(gameData.unrewardedPlaytimeSec)||0), vip },
      ips: context.role === "moderator" ? [] : (privateSecurity?.data()?.knownIps || access?.data()?.ips || []).map((item) => ({ ip: item.ip, firstAt: item.firstAt?.toDate?.().toISOString?.() || (typeof item.firstAt === "number" ? new Date(item.firstAt).toISOString() : null), lastAt: item.lastAt?.toDate?.().toISOString?.() || (typeof item.lastAt === "number" ? new Date(item.lastAt).toISOString() : null), count: item.count })),
      orders: context.role === "moderator" ? [] : (orders?.docs || []).map((order) => ({
        id: order.id, amount: order.data().amount, status: order.data().status,
        promoCode: order.data().promoCode || null, createdAt: iso(order.data().createdAt),
        vipStatus: order.data().vipStatus || null,
        expiresAt: iso(order.data().vipExpiresAt || order.data().vipPeriodEndsAt),
        vipExpiresAt: iso(order.data().vipExpiresAt || order.data().vipPeriodEndsAt),
        vipActive: order.data().vipStatus === "active" && (order.data().vipPermanent === true || (order.data().vipExpiresAt || order.data().vipPeriodEndsAt)?.toMillis?.() > Date.now()),
        vipRemainingMs: order.data().vipPermanent === true ? null : Math.max(0, ((order.data().vipExpiresAt || order.data().vipPeriodEndsAt)?.toMillis?.() || 0) - Date.now()),
      })),
    });
  }));

  async function loadTarget(req, res, context) {
    const uid = req.params.uid;
    if (!STEAM_UID.test(uid)) { res.status(400).json({ error: "invalid_user" }); return null; }
    const steamId = uid.slice("steam_".length);
    if (configuredOwnerIds.has(normalizeSteamId64(steamId))) { res.status(400).json({ error: "cannot_touch_owner" }); return null; }
    if (req.supabaseIdentity && supabaseAuth?.getAdminUserDetails) {
      const detail = await supabaseAuth.getAdminUserDetails(steamId);
      if (!detail) { res.status(404).json({ error: "not_found" }); return null; }
      const data = {
        steamId64: steamId, displayName: detail.user.displayName,
        avatarUrl: detail.user.avatarUrl, role: detail.user.role,
      };
      if (context.role === "moderator" && data.role !== "user") { res.status(403).json({ error: "moderator_user_only" }); return null; }
      if (data.role === "admin" && context.role !== "owner") { res.status(403).json({ error: "owner_only" }); return null; }
      return { uid, steam: steamId, data };
    }
    const snapshot = await db.collection("users").doc(uid).get().catch((error) => {
      console.warn("Target user Firestore lookup unavailable:", error?.message || "unknown error");
      return null;
    });
    let data = snapshot?.exists ? snapshot.data() : null;
    const directoryUser = getUserDirectoryUsers().find((row) => row.steamId64 === steamId) || null;
    const authUser = typeof auth.getUser === "function" ? await auth.getUser(uid).catch(() => null) : null;
    if (!data && !directoryUser && !authUser) { res.status(snapshot ? 404 : 503).json({ error: snapshot ? "not_found" : "user_lookup_unavailable" }); return null; }
    data = {
      ...(data || {}), steamId64: steamId,
      displayName: data?.displayName || authUser?.displayName || directoryUser?.displayName || directoryUser?.personaName || ("Игрок " + steamId.slice(-4)),
      avatarUrl: data?.avatarUrl || authUser?.photoURL || directoryUser?.avatarUrl || null,
      role: authUser?.customClaims?.role || data?.role || directoryUser?.role || "user",
    };
    const targetRole = ["admin", "moderator"].includes(data.role) ? data.role : "user";
    if (context.role === "moderator" && targetRole !== "user") { res.status(403).json({ error: "moderator_user_only" }); return null; }
    if (targetRole === "admin" && context.role !== "owner") { res.status(403).json({ error: "owner_only" }); return null; }
    return { uid, steamId, data };
  }

  app.post("/cms/users/:uid/ban", guard("moderator", async (req, res, context) => {
    const target = await loadTarget(req, res, context);
    if (!target) return;
    const reason = cleanReason(req.body?.reason);
    if (reason.length < 3) return res.status(400).json({ error: "reason_required" });
    const days = Number(req.body?.days || 0);
    if (!Number.isInteger(days) || days < 0 || days > 3650) return res.status(400).json({ error: "invalid_days" });
    if (req.supabaseIdentity && supabaseAuth?.setAdminBan) {
      await supabaseAuth.setAdminBan(target.steam, reason, days, context.uid, context.role);
      onBanChanged(target.uid);
      let game = "skipped";
      if (req.body?.gameBan === true) {
        try {
          await sendRconCommand('banid ' + target.steam + ' "' + escapeRconArgument(cleanReason(target.data.displayName || "player")) + '" "' + escapeRconArgument(reason) + '"');
          game = "done";
        } catch { game = "failed"; }
      }
      return res.json({ ok: true, game });
    }
    await db.collection("bans").doc(target.uid).set({
      uid: target.uid, steamId64: target.steamId, reason, bannedBy: context.uid, bannedAt: FieldValue.serverTimestamp(),
      expiresAt: days ? Timestamp.fromMillis(Date.now() + days * 86400_000) : null,
    }).catch((error) => {
      if (isQuotaError(error)) console.warn("Ban Firestore write deferred; Firebase Auth and RAM registry remain authoritative:", error?.message || "quota");
      else throw error;
    });
    upsertUserDirectory({ steamId64: target.steamId, personaName: target.data.displayName || ("Игрок " + target.steamId.slice(-4)), displayName: target.data.displayName || ("Игрок " + target.steamId.slice(-4)), avatarUrl: target.data.avatarUrl || null, role: target.data.role || "user", banned: true, updatedAt: new Date().toISOString() });
    onBanChanged(target.uid);
    // A disabled Firebase user cannot refresh tokens; revoking drops the sessions that already exist.
    await auth.updateUser(target.uid, { disabled: true }).catch(() => {});
    await auth.revokeRefreshTokens(target.uid).catch(() => {});
    let game = "skipped";
    if (req.body?.gameBan === true) {
      try {
        await sendRconCommand('banid ' + target.steamId + ' "' + escapeRconArgument(cleanReason(target.data.displayName || "player")) + '" "' + escapeRconArgument(reason) + '"');
        game = "done";
      } catch { game = "failed"; }
    }
    if (context.siteId) await auditSite(context, context.siteId, "ban", target.uid, { reason, days, game }).catch((error) => console.warn("Ban audit write deferred:", error?.message || "unknown error")); else await audit(context, "ban", target.uid, { reason, days, game }).catch((error) => console.warn("Ban audit write deferred:", error?.message || "unknown error"));
    return res.json({ ok: true, game });
  }));

  app.post("/cms/users/:uid/unban", guard("moderator", async (req, res, context) => {
    const target = await loadTarget(req, res, context);
    if (!target) return;
    if (req.supabaseIdentity && supabaseAuth?.revokeAdminBan) {
      await supabaseAuth.revokeAdminBan(target.steam, context.uid, context.role);
      onBanChanged(target.uid);
      let game = "skipped";
      if (req.body?.gameBan === true) {
        try { await sendRconCommand("unban " + target.steam); game = "done"; } catch { game = "failed"; }
      }
      return res.json({ ok: true, game });
    }
    await db.collection("bans").doc(target.uid).delete().catch((error) => {
      if (isQuotaError(error)) console.warn("Unban Firestore delete deferred; Firebase Auth and RAM registry remain authoritative:", error?.message || "quota");
      else throw error;
    });
    upsertUserDirectory({ steamId64: target.steamId, personaName: target.data.displayName || ("Игрок " + target.steamId.slice(-4)), displayName: target.data.displayName || ("Игрок " + target.steamId.slice(-4)), avatarUrl: target.data.avatarUrl || null, role: target.data.role || "user", banned: false, updatedAt: new Date().toISOString() });
    onBanChanged(target.uid);
    await auth.updateUser(target.uid, { disabled: false }).catch(() => {});
    let game = "skipped";
    if (req.body?.gameBan === true) {
      try { await sendRconCommand("unban " + target.steamId); game = "done"; } catch { game = "failed"; }
    }
    if (context.siteId) await auditSite(context, context.siteId, "unban", target.uid, { game }).catch((error) => console.warn("Unban audit write deferred:", error?.message || "unknown error")); else await audit(context, "unban", target.uid, { game }).catch((error) => console.warn("Unban audit write deferred:", error?.message || "unknown error"));
    return res.json({ ok: true, game });
  }));

  app.post("/cms/users/:uid/role", guard("admin", async (req, res, context) => {
    if (req.params.uid === context.uid) return res.status(409).json({ error: "cannot_change_own_role" });
    const target = await loadTarget(req, res, context);
    if (!target) return;
    const role = req.body?.role;
    if (!["admin", "moderator", "user"].includes(role)) return res.status(400).json({ error: "invalid_role" });
    if (role === "admin" && context.role !== "owner") return res.status(403).json({ error: "owner_only" });
    if (context.role !== "owner" && target.data.role === "admin") return res.status(403).json({ error: "owner_only" });
    if (req.supabaseIdentity && supabaseAuth?.updateAppUserRole) {
      await supabaseAuth.updateAppUserRole(target.steam, role, context.uid, context.role);
      upsertUserDirectory({ steamId64: target.steam, personaName: target.data.displayName || ("Игрок " + target.steam.slice(-4)), displayName: target.data.displayName || ("Игрок " + target.steam.slice(-4)), avatarUrl: target.data.avatarUrl || null, role, updatedAt: new Date().toISOString() });
      return res.json({ ok: true, role, firestoreSynced: false });
    }
    const targetAuth = typeof auth.getUser === "function" ? await auth.getUser(target.uid).catch(() => null) : null;
    if (typeof auth.setCustomUserClaims === "function") await auth.setCustomUserClaims(target.uid, { ...(targetAuth?.customClaims || {}), role });
    let firestoreSynced = true;
    await db.collection("users").doc(target.uid).set({ role, roleUpdatedAt: FieldValue.serverTimestamp(), roleUpdatedBy: context.uid }, { merge: true }).catch((error) => {
      if (isQuotaError(error)) { firestoreSynced = false; console.warn("Role Firestore write deferred; Firebase Auth and RAM registry updated:", error?.message || "quota"); }
      else throw error;
    });
    upsertUserDirectory({ steamId64: target.steamId, personaName: target.data.displayName || ("Игрок " + target.steamId.slice(-4)), displayName: target.data.displayName || ("Игрок " + target.steamId.slice(-4)), avatarUrl: target.data.avatarUrl || null, role, updatedAt: new Date().toISOString() });
    if (context.siteId) await auditSite(context, context.siteId, "role", target.uid, { role }).catch((error) => console.warn("Role audit write deferred:", error?.message || "unknown error")); else await audit(context, "role", target.uid, { role }).catch((error) => console.warn("Role audit write deferred:", error?.message || "unknown error"));
    return res.json({ ok: true, role, firestoreSynced });
  }));


  // --- Order support and fulfillment ------------------------------------
  const orderIdIsValid = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
  const orderTime = (value) => value?.toDate?.()?.toISOString?.() || (value instanceof Date ? value.toISOString() : null);
  const orderRow = (doc) => {
    const data = doc.data() || {};
    return {
      id: doc.id, userId: data.userId || null, steamId64: data.steamId64 || null,
      displayName: data.displayName || "Steam Player", product: data.product || "unknown",
      amount: Number.isFinite(data.amount) ? data.amount : null, currency: data.currency || "RUB",
      status: data.status || "unknown", fulfillmentStatus: data.fulfillmentStatus || null,
      paymentMode: data.paymentMode || "provider", paymentProvider: data.provider || data.paymentProvider || null,
      paymentMethod: data.paymentMethod || null, paymentMethodId: data.paymentMethodId ?? null,
      providerTransactionId: data.providerTransactionId || data.transactionId || null,
      promoCode: data.promoCode || null, isTest: data.isTest === true,
      createdAt: orderTime(data.createdAt), updatedAt: orderTime(data.updatedAt), paidAt: orderTime(data.paidAt),
      expiresAt: orderTime(data.expiresAt), vipStatus: data.vipStatus || null,
      vipExpiresAt: orderTime(data.vipExpiresAt || data.vipPeriodEndsAt),
      vipRemainingMs: data.vipPermanent === true ? null : Math.max(0, (data.vipExpiresAt || data.vipPeriodEndsAt)?.toMillis?.() - Date.now() || 0),
      vipActive: data.vipStatus === "active" && (data.vipPermanent === true || (data.vipExpiresAt || data.vipPeriodEndsAt)?.toMillis?.() > Date.now()),
      vipPeriodStartsAt: orderTime(data.vipPeriodStartsAt),
      vipPeriodEndsAt: orderTime(data.vipPeriodEndsAt), vipPermanent: data.vipPermanent === true,
      vipReason: data.vipReason || null, vipDeliveryError: data.vipDeliveryError || null,
      vipRevocationReason: data.vipRevocationReason || null,
      server: data.server || data.serverName || null,
      deliveryLogs: Array.isArray(data.deliveryLogs) ? data.deliveryLogs.slice(-100) : [],
      customerReplies: Array.isArray(data.customerReplies) ? data.customerReplies.slice(-50) : [],
    };
  };
  const auditOrder = (context, action, orderId, details = {}) =>
    context.siteId ? auditSite(context, context.siteId, action, orderId, details) : audit(context, action, orderId, details);
  app.get("/cms/support/chats", guard("moderator", async (req, res) => {
    if (!req.supabaseIdentity || !supabaseSupportChats) return res.status(503).json({ error: "support_chats_unavailable" });
    const type = ["order", "user"].includes(String(req.query.type || "")) ? String(req.query.type) : "user";
    const status = String(req.query.status || "all");
    const limit = Math.max(1, Math.min(200, Number.parseInt(String(req.query.limit || "200"), 10) || 200));
    const conversations = await supabaseSupportChats.listAdminConversations(type, status, limit);
    return res.json({ conversations });
  }));
  app.get("/cms/support/chats/:conversationId", guard("moderator", async (req, res, context) => {
    if (!req.supabaseIdentity || !supabaseSupportChats) return res.status(503).json({ error: "support_chats_unavailable" });
    const conversation = await supabaseSupportChats.getAdminConversation(req.params.conversationId);
    if (!conversation) return res.status(404).json({ error: "conversation_not_found" });
    const canManage = context.role !== "moderator";
    return res.json({ conversation, permissions: { canReply: canManage, canManage, role: context.role } });
  }));
  app.post("/cms/support/chats", guard("admin", async (req, res, context) => {
    if (!req.supabaseIdentity || !supabaseSupportChats) return res.status(503).json({ error: "support_chats_unavailable" });
    const userId = String(req.body?.userId || "");
    const subject = cleanText(req.body?.subject, 120);
    const message = cleanText(req.body?.message, 2000);
    if (!userId || subject.length < 3 || !message) return res.status(400).json({ error: "invalid_support_chat" });
    const result = await supabaseSupportChats.createAdminConversation({ userId, subject, message, role: context.role === "owner" ? "owner" : "admin" });
    if (!result?.ok) return res.status(400).json({ error: result?.error || "support_chat_create_failed" });
    if (supabaseNotifications && result.message?.id) {
      try { await supabaseNotifications.notifySupportReply(result.conversationId, result.message.id); }
      catch (error) { console.warn("New support chat notification failed:", error?.message || "unknown error"); }
    }
    return res.status(201).json({ ok: true, conversationId: result.conversationId });
  }));
  app.post("/cms/support/chats/:conversationId/reply", guard("admin", async (req, res, context) => {
    if (!req.supabaseIdentity || !supabaseSupportChats) return res.status(503).json({ error: "support_chats_unavailable" });
    const message = cleanText(req.body?.message, 2000);
    const internalOnly = req.body?.internalOnly === true;
    if (!message) return res.status(400).json({ error: "message_required" });
    const conversation = await supabaseSupportChats.getConversation(req.params.conversationId);
    if (!conversation) return res.status(404).json({ error: "conversation_not_found" });
    const result = await supabaseSupportChats.sendMessage({ conversationId: conversation.id, userId: null, role: context.role === "owner" ? "owner" : "admin", message, internalOnly });
    if (!result) return res.status(503).json({ error: "support_message_failed" });
    if (!internalOnly && supabaseNotifications) {
      try { await supabaseNotifications.notifySupportReply(conversation.id, result.id); }
      catch (error) { console.warn("Support chat notification failed:", error?.message || "unknown error"); }
    }
    if (!internalOnly && conversation.status === "open") await supabaseSupportChats.updateConversation(conversation.id, { status: "waiting_user" });
    return res.status(201).json({ ok: true, message: result });
  }));
  app.patch("/cms/support/chats/:conversationId", guard("admin", async (req, res) => {
    if (!req.supabaseIdentity || !supabaseSupportChats) return res.status(503).json({ error: "support_chats_unavailable" });
    const patch = {};
    if (req.body?.status !== undefined) patch.status = req.body.status;
    if (req.body?.assignedAdminUid !== undefined) patch.assignedAdminUid = req.body.assignedAdminUid;
    const updated = await supabaseSupportChats.updateConversation(req.params.conversationId, patch);
    if (!updated) return res.status(404).json({ error: "conversation_not_found" });
    return res.json({ conversation: updated });
  }));

  app.get("/cms/orders", guard("moderator", async (req, res) => {
    const limit = Math.max(1, Math.min(100, Number.parseInt(String(req.query.limit || "100"), 10) || 100));
    if (req.supabaseIdentity) {
      if (!supabaseAdminOrders) return res.status(503).json({ error: "supabase_admin_orders_unavailable" });
      const orders = await supabaseAdminOrders.listOrders({ limit });
      return res.json({ orders });
    }
    const snapshot = await db.collection("orders").orderBy("createdAt", "desc").limit(limit).get();
    const orders = snapshot.docs.map(orderRow);
    return res.json({ orders });
  }));
  app.get("/cms/orders/:orderId", guard("moderator", async (req, res, context) => {
    if (!orderIdIsValid(req.params.orderId)) return res.status(400).json({ error: "invalid_order_id" });
    if (req.supabaseIdentity) {
      if (!supabaseAdminOrders) return res.status(503).json({ error: "supabase_admin_orders_unavailable" });
      const detail = await supabaseAdminOrders.getOrderDetail(req.params.orderId);
      if (!detail) return res.status(404).json({ error: "order_not_found" });
      return res.json({ ...detail, permissions: { canReply: context.role !== "moderator", canManage: context.role !== "moderator", role: context.role } });
    }
    const orderRef = db.collection("orders").doc(req.params.orderId);
    const snapshot = await orderRef.get();
    if (!snapshot.exists) return res.status(404).json({ error: "order_not_found" });
    const order = orderRow(snapshot);
    const [userSnapshot, entitlementSnapshot, messagesSnapshot] = await Promise.all([
      order.userId ? db.collection("users").doc(order.userId).get() : Promise.resolve(null),
      order.userId ? db.collection("entitlements").where("userId", "==", order.userId).limit(20).get() : Promise.resolve({ docs: [] }),
      orderRef.collection("adminMessages").orderBy("createdAt", "asc").limit(100).get(),
    ]);
    const profile = userSnapshot?.exists ? userSnapshot.data() || {} : {};
    const entitlement = [...(entitlementSnapshot?.docs || [])].sort((a,b) =>
      (b.data()?.updatedAt?.toMillis?.() || 0) - (a.data()?.updatedAt?.toMillis?.() || 0))[0];
    const entitlementData = entitlement?.data?.() || null;
    const messages = messagesSnapshot.docs.map((doc) => {
      const item = doc.data() || {};
      return { id: doc.id, type: item.type, message: item.message, author: item.author, role: item.role, createdAt: orderTime(item.createdAt) };
    });
    const technicalLogs = [
      ...order.deliveryLogs,
      ...(order.vipDeliveryError ? [{ at: order.updatedAt, source: "order", status: "error", message: order.vipDeliveryError }] : []),
      ...(entitlementData?.lastDeliveryError ? [{ at: orderTime(entitlementData.updatedAt), source: "carbon", status: "error", message: String(entitlementData.lastDeliveryError).slice(0, 500) }] : []),
    ].slice(-100);
    return res.json({
      order: {
        ...order,
        customer: {
          uid: order.userId, displayName: profile.customDisplayName || profile.displayName || order.displayName,
          avatarUrl: profile.avatarUrl || null, steamId64: order.steamId64 || profile.steamId64 || null,
          profileUrl: order.steamId64 || profile.steamId64 ? "https://steamcommunity.com/profiles/" + (order.steamId64 || profile.steamId64) : null,
          adminUrl: order.userId ? "/admin-v2/users/" + encodeURIComponent(order.userId) : null,
        },
        payment: {
          provider: order.paymentProvider, method: order.paymentMethod, methodId: order.paymentMethodId,
          transactionId: order.providerTransactionId, mode: order.paymentMode,
        },
        entitlement: entitlementData ? {
          status: entitlementData.status || null, permanent: entitlementData.permanent === true,
          expiresAt: orderTime(entitlementData.expiresAt),
          remainingMs: entitlementData.permanent === true ? null : Math.max(0, (entitlementData.expiresAt?.toMillis?.() || 0) - Date.now()),
          active: entitlementData.status === "active" && (entitlementData.permanent === true || entitlementData.expiresAt?.toMillis?.() > Date.now()),
          deliveryAttempts: Number(entitlementData.deliveryAttempts) || 0,
          lastDeliveryError: entitlementData.lastDeliveryError || null,
          lastDeliveryAt: orderTime(entitlementData.updatedAt),
        } : null,
      },
      messages, technicalLogs, permissions: { canReply: context.role !== "moderator", canManage: context.role !== "moderator", role: context.role },
    });
  }));
  app.post("/cms/orders/:orderId/reply", guard("admin", async (req, res, context) => {
    if (!orderIdIsValid(req.params.orderId)) return res.status(400).json({ error: "invalid_order_id" });
    const type = req.body?.type;
    if (!["public", "internal"].includes(type)) return res.status(400).json({ error: "invalid_reply_type" });
    const message = cleanText(req.body?.message, 2000);
    if (message.length < 1) return res.status(400).json({ error: "message_required" });
    if (req.supabaseIdentity) {
      if (!supabaseAdminOrders) return res.status(503).json({ error: "supabase_admin_orders_unavailable" });
      const result = await supabaseAdminOrders.addMessage({ orderId: req.params.orderId, authorUid: context.uid, role: context.role, type, message });
      if (!result?.ok) return res.status(result?.error === "order_not_found" ? 404 : 409).json({ error: result?.error || "order_message_failed" });
      if (type === "public" && supabaseNotifications) {
        try { await supabaseNotifications.notifyPublicOrderReply(req.params.orderId, result.messageId); }
        catch (error) { console.warn("Order reply notification failed:", error?.message || "unknown error"); }
      }
      return res.status(201).json({ ok: true, type });
    }
    const orderRef = db.collection("orders").doc(req.params.orderId);
    const snapshot = await orderRef.get();
    if (!snapshot.exists) return res.status(404).json({ error: "order_not_found" });
    const item = { type, message, author: context.uid, role: context.role, createdAt: FieldValue.serverTimestamp() };
    await orderRef.collection("adminMessages").add(item);
    if (type === "public") {
      const current = Array.isArray(snapshot.data()?.customerReplies) ? snapshot.data().customerReplies : [];
      await orderRef.update({ customerReplies: [...current.slice(-49), item], updatedAt: FieldValue.serverTimestamp() });
    }
    await auditOrder(context, type === "public" ? "order_public_reply" : "order_internal_note", req.params.orderId, { type });
    return res.status(201).json({ ok: true, type });
  }));
  app.patch("/cms/orders/:orderId", guard("admin", async (req, res, context) => {
    if (!orderIdIsValid(req.params.orderId)) return res.status(400).json({ error: "invalid_order_id" });
    const body = req.body || {};
    if (req.supabaseIdentity) {
      if (!supabaseAdminOrders) return res.status(503).json({ error: "supabase_admin_orders_unavailable" });
      if (body.retryDelivery === true) {
        const result = await supabaseAdminOrders.retryDelivery({ orderId: req.params.orderId, actorUid: context.uid });
        if (!result?.ok) {
          const status = result?.error === "order_not_found" ? 404 : ["order_not_paid","order_user_missing","vip_already_active","pending_vip_entitlement_not_found"].includes(result?.error) ? 409 : 400;
          return res.status(status).json({ error: result?.error || "order_delivery_retry_failed" });
        }
        const detail = await supabaseAdminOrders.getOrderDetail(req.params.orderId);
        return res.json({ ok: true, order: detail?.order || null, retryQueued: true });
      }
      const result = await supabaseAdminOrders.updateOrder({ orderId: req.params.orderId, actorUid: context.uid, status: body.status === undefined ? null : body.status, fulfillmentStatus: body.fulfillmentStatus === undefined ? null : body.fulfillmentStatus });
      if (!result?.ok) {
        const status = result?.error === "order_not_found" ? 404 : result?.error === "only_paid_orders_can_be_marked_refunded" ? 409 : 400;
        return res.status(status).json({ error: result?.error || "order_update_failed" });
      }
      const detail = await supabaseAdminOrders.getOrderDetail(req.params.orderId);
      return res.json({ ok: true, order: detail?.order || null, retryQueued: false });
    }
    const orderRef = db.collection("orders").doc(req.params.orderId);
    const snapshot = await orderRef.get();
    if (!snapshot.exists) return res.status(404).json({ error: "order_not_found" });
    const update = { updatedAt: FieldValue.serverTimestamp() };
    if (body.status !== undefined) {
      if (!["pending", "paid", "canceled", "cancelled", "refunded", "expired"].includes(body.status)) return res.status(400).json({ error: "invalid_order_status" });
      if (body.status === "refunded" && snapshot.data()?.status !== "paid") return res.status(409).json({ error: "only_paid_orders_can_be_marked_refunded" });
      update.status = body.status;
      update.statusUpdatedBy = context.uid;
      update.statusUpdatedAt = FieldValue.serverTimestamp();
    }
    if (body.fulfillmentStatus !== undefined) {
      if (!["issued_manual", "failed", "pending"].includes(body.fulfillmentStatus)) return res.status(400).json({ error: "invalid_fulfillment_status" });
      update.fulfillmentStatus = body.fulfillmentStatus;
      update.fulfillmentUpdatedBy = context.uid;
      update.fulfillmentUpdatedAt = FieldValue.serverTimestamp();
    }
    if (body.retryDelivery === true) {
      const order = snapshot.data() || {};
      if (order.status !== "paid") return res.status(409).json({ error: "order_not_paid" });
      if (!order.userId) return res.status(409).json({ error: "order_user_missing" });
      const entitlementQuery = await db.collection("entitlements").where("userId", "==", order.userId).limit(20).get();
      const pending = entitlementQuery.docs.find((doc) => doc.data()?.status === "grant_pending");
      const active = entitlementQuery.docs.find((doc) => doc.data()?.status === "active" &&
        (doc.data()?.permanent === true || doc.data()?.expiresAt?.toMillis?.() > Date.now()));
      if (active) return res.status(409).json({ error: "vip_already_active" });
      if (!pending) return res.status(409).json({ error: "pending_vip_entitlement_not_found" });
      await pending.ref.update({
        processingToken: null, processingUntil: Timestamp.fromMillis(Date.now()),
        actionType: "grant", actionReason: "Повторная выдача из админ-панели",
        updatedAt: FieldValue.serverTimestamp(),
      });
      update.vipStatus = "grant_pending";
      update.vipDeliveryError = null;
      update.fulfillmentStatus = "pending";
    }
    if (Object.keys(update).length === 1) return res.status(400).json({ error: "empty_order_update" });
    await orderRef.update(update);
    const actions = Object.keys(body).filter((key) => ["status", "fulfillmentStatus", "retryDelivery"].includes(key));
    await auditOrder(context, body.retryDelivery === true ? "order_delivery_retry" : "order_update", req.params.orderId, { actions, status: body.status || null, fulfillmentStatus: body.fulfillmentStatus || null });
    return res.json({ ok: true, order: orderRow(await orderRef.get()), retryQueued: body.retryDelivery === true });
  }));

  // --- Site-scoped pages and section builder ----------------------------
  const PAGE_SECTION_TYPES = new Set(["hero", "text", "cards", "table", "gallery", "html"]);
  const pageCollection = (siteId, isSupabase = Boolean(supabaseCommerceRead)) => {
    if (isSupabase && !cmsRead) throw Object.assign(new Error("supabase_commerce_unavailable"), { statusCode: 503 });
    if (!isSupabase) return db.collection("cmsSites").doc(siteId).collection("pages");
    const pageRef = (pageId) => ({
      id: String(pageId),
      get: async () => {
        const data = await cmsRead.getCmsPage(siteId, pageId);
        return { id: String(pageId), exists: Boolean(data), data: () => data || {}, ref: pageRef(pageId) };
      },
      create: async (data) => {
        const existing = await cmsRead.getCmsPage(siteId, pageId);
        if (existing) throw Object.assign(new Error("already exists"), { code: 6 });
        const now = new Date().toISOString();
        await cmsRead.saveCmsPage(siteId, pageId, {
          ...data,
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() || (typeof data.createdAt === "string" ? data.createdAt : now),
          updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() || (typeof data.updatedAt === "string" ? data.updatedAt : now),
        }, { createOnly: true });
      },
      set: async (data, options = {}) => {
        const current = options.merge ? await cmsRead.getCmsPage(siteId, pageId) : null;
        const now = new Date().toISOString();
        await cmsRead.saveCmsPage(siteId, pageId, {
          ...(current || {}),
          ...data,
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() || (typeof data.createdAt === "string" ? data.createdAt : current?.createdAt || now),
          updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() || (typeof data.updatedAt === "string" ? data.updatedAt : now),
        });
      },
      update: async (updates) => {
        const current = await cmsRead.getCmsPage(siteId, pageId);
        if (!current) throw Object.assign(new Error("document not found"), { code: 5 });
        const now = new Date().toISOString();
        await cmsRead.saveCmsPage(siteId, pageId, {
          ...current, ...updates,
          createdAt: current.createdAt || now,
          updatedAt: updates.updatedAt?.toDate?.()?.toISOString?.() || (typeof updates.updatedAt === "string" ? updates.updatedAt : now),
        });
      },
      delete: async () => cmsRead.deleteCmsPage(siteId, pageId),
      collection: (name) => {
        if (name !== "versions") throw new Error("unsupported_cms_page_subcollection");
        const versionRef = (versionId) => ({
          id: String(versionId),
          get: async () => {
            const data = await cmsRead.getCmsPageVersion(siteId, pageId, versionId);
            return { id: String(versionId), exists: Boolean(data), data: () => data || {}, ref: versionRef(versionId) };
          },
          delete: async () => cmsRead.deleteCmsPageVersion(siteId, pageId, versionId),
        });
        const versionQuery = (sort = null, max = 100) => ({
          orderBy: (field, direction = "asc") => versionQuery({ field, direction }, max),
          limit: (value) => versionQuery(sort, value),
          get: async () => {
            let rows = await cmsRead.listCmsPageVersions(siteId, pageId, { limit: max });
            if (sort) rows = rows.slice().sort((a, b) => sort.direction === "desc"
              ? String(b[sort.field] || "").localeCompare(String(a[sort.field] || ""))
              : String(a[sort.field] || "").localeCompare(String(b[sort.field] || "")));
            const docs = rows.map((data) => ({ id: data.id, exists: true, data: () => data, ref: versionRef(data.id) }));
            return { docs, size: docs.length, empty: docs.length === 0 };
          },
        });
        return {
          add: async (data) => ({ id: await cmsRead.createCmsPageVersion(siteId, pageId, data) }),
          get: () => versionQuery().get(),
          orderBy: (field, direction = "asc") => versionQuery({ field, direction }),
          limit: (value) => versionQuery(null, value),
          doc: versionRef,
        };
      },
    });
    const query = (filters = [], sort = null, max = 1000) => ({
      where: (field, operator, value) => query([...filters, { field, operator, value }], sort, max),
      orderBy: (field, direction = "asc") => query(filters, { field, direction }, max),
      limit: (value) => query(filters, sort, value),
      doc: pageRef,
      get: async () => {
        let rows = await cmsRead.listCmsPages(siteId, { limit: 1000 });
        rows = rows.filter((row) => filters.every(({ field, operator, value }) => {
          if (operator === "==") return row[field] === value;
          if (operator === "!=") return row[field] !== value;
          if (operator === ">") return row[field] > value;
          if (operator === "<") return row[field] < value;
          return false;
        }));
        if (sort) rows.sort((a, b) => sort.direction === "desc"
          ? (a[sort.field] > b[sort.field] ? -1 : a[sort.field] < b[sort.field] ? 1 : 0)
          : (a[sort.field] < b[sort.field] ? -1 : a[sort.field] > b[sort.field] ? 1 : 0));
        rows = rows.slice(0, Math.max(0, Number(max) || 0));
        const docs = rows.map((data) => ({ id: data.id, exists: true, data: () => data, ref: pageRef(data.id) }));
        return { docs, size: docs.length, empty: docs.length === 0 };
      },
      count: () => ({
        get: async () => {
          const snapshot = await query(filters, sort, 1000).get();
          return { data: () => ({ count: snapshot.size }) };
        },
      }),
    });
    return query();
  };
  const pageSlug = (value) => {
    if (value === "/") return "/";
    const slug = cleanText(String(value || ""), 96).toLowerCase()
      .replace(/[^a-z0-9а-яё-]+/gi, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
    return slug && /^[a-z0-9а-яё-]+$/i.test(slug) ? slug : "";
  };
  const pageSeo = (value) => ({
    title: cleanText(value?.title || "", 160),
    description: cleanText(value?.description || "", 320),
    image: cleanText(value?.image || "", 2048),
  });
  const pageSections = (value) => {
    if (!Array.isArray(value) || value.length > 50) return null;
    const result = [];
    for (let index = 0; index < value.length; index += 1) {
      const section = value[index];
      if (!section || typeof section !== "object" || !PAGE_SECTION_TYPES.has(section.type)) return null;
      const rawContent = section.content && typeof section.content === "object" && !Array.isArray(section.content) ? section.content : {};
      const items = Array.isArray(rawContent.items) ? rawContent.items.slice(0, 30).map((item) => ({
        title: cleanText(item?.title || "", 160),
        text: cleanText(item?.text || "", 2000),
        image: cleanText(item?.image || "", 2048),
        value: cleanText(item?.value || "", 160),
      })) : [];
      const html = typeof rawContent.html === "string" ? rawContent.html.slice(0, 30000) : "";
      result.push({
        id: cleanText(section.id || "", 64) || "section-" + (index + 1),
        type: section.type,
        title: cleanText(section.title || "", 160),
        visible: section.visible !== false,
        order: index,
        design: (() => {
          const raw = section.design && typeof section.design === "object" && !Array.isArray(section.design) ? section.design : {};
          const color = (value) => typeof value === "string" && /^(#[0-9a-f]{3,8}|rgba?\([\d.,%\s]+\)|transparent)$/i.test(value) ? value : "";
          const spacing = (value) => { const number = Number(value); return Number.isFinite(number) ? Math.max(0, Math.min(2400, number)) : 0; };
          return { background: color(raw.background), color: color(raw.color), borderRadius: spacing(raw.borderRadius), paddingTop: spacing(raw.paddingTop), paddingBottom: spacing(raw.paddingBottom), maxWidth: spacing(raw.maxWidth), textAlign: ["left", "center", "right"].includes(raw.textAlign) ? raw.textAlign : "left" };
        })(),
        content: {
          text: cleanText(rawContent.text || "", 12000),
          eyebrow: cleanText(rawContent.eyebrow || "", 160),
          buttonText: cleanText(rawContent.buttonText || "", 80),
          buttonUrl: cleanText(rawContent.buttonUrl || "", 2048),
          image: cleanText(rawContent.image || "", 2048),
          html,
          items,
        },
      });
    }
    return result;
  };
  const pageRow = (doc) => {
    const data = doc.data();
    return {
      id: doc.id, slug: data.slug, title: data.title, status: data.status,
      seo: pageSeo(data.seo), sections: pageSections(data.sections || []),
      order: Number(data.order) || 0, createdAt: iso(data.createdAt), updatedAt: iso(data.updatedAt),
    };
  };
  const requirePageSite = (context, res) => {
    if (!context.siteId) {
      res.status(400).json({ error: "site_context_required", message: "Pass X-Site-Id with an active site ID." });
      return null;
    }
    return context.siteId;
  };
  async function ensurePrimaryPages(siteId, isSupabase = Boolean(supabaseCommerceRead)) {
    if (siteId !== DEFAULT_SITE.id) return;
    const collection = pageCollection(siteId, isSupabase);
    const primarySections = {
      home: [
        { id: "hero", type: "hero", title: "Добро пожаловать на Rusty.Lub", visible: true, content: { eyebrow: "RUSTY.LUB · EU MEDIUM", text: "Классический Vanilla без плагинов и упрощений. Рейты X1, команды до 12 игроков, союзы разрешены.", buttonText: "Подключиться", buttonUrl: "/servers" } },
        { id: "server", type: "cards", title: "Rusty.Lub EU Medium", visible: true, content: { items: [{ title: "Режим", text: "Vanilla x1" }, { title: "Карта", text: "Процедурная" }, { title: "Команда", text: "До 12 игроков" }, { title: "Слоты", text: "200" }, { title: "Регион", text: "Европа" }, { title: "Подключение", text: "202.36.95.233:26536" }] } },
        { id: "wipes", type: "cards", title: "Два вайпа в месяц", visible: true, content: { items: [{ title: "Global wipe", text: "Первый четверг месяца вместе с обновлением игры. Чертежи сбрасываются." }, { title: "Вайп карты", text: "Третий четверг месяца. Чертежи сохраняются." }] } },
        { id: "rules", type: "cards", title: "Три правила", visible: true, content: { items: [{ title: "Без читов", text: "Читы и сторонние программы, дающие нечестное преимущество, запрещены." }, { title: "Без травли", text: "Нельзя травить, угрожать и целенаправленно оскорблять игроков." }, { title: "Команда до 12", text: "Кланы и альянсы разрешены, в одной команде не больше 12 человек." }] } },
      ],
      server: [
        { id: "server-hero", type: "hero", title: "Rusty.Lub EU Medium", visible: true, content: { eyebrow: "ЕВРОПА · VANILLA X1", text: "Европейский Vanilla x1 без игровых плагинов. Без доната. Кланы и альянсы разрешены.", buttonText: "Подключиться", buttonUrl: "/servers" } },
        { id: "server-facts", type: "cards", title: "Параметры сервера", visible: true, content: { items: [{ title: "Режим", text: "Vanilla x1" }, { title: "Карта", text: "Процедурная" }, { title: "Команда", text: "До 12 игроков" }, { title: "Слоты", text: "200" }, { title: "Регион", text: "Европа" }, { title: "Подключение", text: "202.36.95.233:26536" }, { title: "BattleMetrics", text: "Мониторинг сервера", value: "https://battlemetrics.com/servers/rust/54724752" }, { title: "RustMaps", text: "Карта сервера", value: "https://rustmaps.com/map/3750_1616269750" }] } },
      ],
      rules: [
        { id: "rules-list", type: "cards", title: "Правила Rusty.Lub", visible: true, content: { items: [{ title: "Без читов", text: "Читы и сторонние программы, дающие нечестное преимущество, запрещены." }, { title: "Без травли", text: "Нельзя травить, угрожать и целенаправленно оскорблять игроков." }, { title: "Команда до 12", text: "Кланы и альянсы разрешены, в одной команде не больше 12 человек." }] } },
      ],
      wipe: [
        { id: "wipe-schedule", type: "cards", title: "Расписание вайпов", visible: true, content: { items: [{ title: "Global wipe", text: "Первый четверг месяца вместе с обновлением игры. Чертежи сбрасываются." }, { title: "Вайп карты", text: "Третий четверг месяца, через две недели после Global. Чертежи сохраняются." }, { title: "Время", text: "22:00 МСК зимой, 21:00 МСК летом." }, { title: "Ближайший вайп", text: "17 декабря 2026 года, 22:00 МСК." }] } },
      ],
    };
    const initial = [
      { id: "home", slug: "/", title: "Главная", order: 0, status: "draft", sections: primarySections.home },
      { id: "server", slug: "servers", title: "Сервер", order: 1, status: "draft", sections: primarySections.server },
      { id: "rules", slug: "rules", title: "Правила", order: 2, status: "draft", sections: primarySections.rules },
      { id: "wipe", slug: "wipes", title: "Вайпы", order: 3, status: "draft", sections: primarySections.wipe },
      { id: "news", slug: "news", title: "Новости", order: 4, status: "draft", sections: [] },
    ];
    await Promise.all(initial.map(async (item) => {
      const ref = collection.doc(item.id);
      const existing = await ref.get();
      if (existing.exists) {
        const current = existing.data() || {};
        const onlySystemActivitySection = Array.isArray(current.sections) && current.sections.length > 0 && current.sections.every((section) => section?.id === "activity-points");
        if (current.createdBy === "system" && current.updatedBy === "system" && (!Array.isArray(current.sections) || current.sections.length === 0 || onlySystemActivitySection) && item.sections?.length) {
          await ref.set({ slug: item.slug, status: item.status, sections: [...item.sections, ...(onlySystemActivitySection ? current.sections : [])], updatedAt: FieldValue.serverTimestamp(), updatedBy: "system" }, { merge: true });
        }
        if (item.id === "rules") {
          const currentSections = Array.isArray(current.sections) && current.sections.length ? current.sections : (item.sections || []);
          if (!currentSections.some((section) => section?.id === "activity-points")) {
            await ref.set({ sections: [...currentSections, { id: "activity-points", type: "text", title: "Внутриигровые баллы (Поинты активности)", visible: true, content: { text: "Поинты начисляются исключительно в развлекательных и рейтинговых целях за игровое время на серверах проекта. Они не являются денежными средствами, электронной валютой или ценными бумагами и не имеют денежного эквивалента. Поинты не продаются за реальные деньги, не подлежат выводу, возврату, передаче третьим лицам или обмену на платные товары и услуги. Администрация вправе изменять формулу начисления, корректировать баланс при ошибках синхронизации или АФК-накрутке, а также проводить сезонное обнуление (вайп) поинтов." } }], updatedAt: FieldValue.serverTimestamp(), updatedBy: "system" }, { merge: true });
          }
        }
        return;
      }
      await ref.create({
        ...item, status: item.status || "draft", seo: { title: item.title, description: "", image: "" },
        sections: item.id === "rules" ? [...(item.sections || []), { id: "activity-points", type: "text", title: "Внутриигровые баллы (Поинты активности)", visible: true, content: { text: "Поинты начисляются исключительно в развлекательных и рейтинговых целях за игровое время на серверах проекта. Они не являются денежными средствами, электронной валютой или ценными бумагами и не имеют денежного эквивалента. Поинты не продаются за реальные деньги, не подлежат выводу, возврату, передаче третьим лицам или обмену на платные товары и услуги. Администрация вправе изменять формулу начисления, корректировать баланс при ошибках синхронизации или АФК-накрутке, а также проводить сезонное обнуление (вайп) поинтов." } }] : (item.sections || []), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        createdBy: "system", updatedBy: "system",
      }).catch((error) => {
        if (error?.code !== 6 && !/already exists/i.test(error?.message || "")) throw error;
      });
    }));
  }
  const loadPage = async (siteId, pageId, isSupabase = Boolean(supabaseCommerceRead)) => {
    const ref = pageCollection(siteId, isSupabase).doc(cleanText(pageId, 128));
    const snapshot = await ref.get();
    return snapshot.exists ? { ref, snapshot, data: snapshot.data() } : null;
  };
  const savePageVersion = async (siteId, pageId, page, context, label = "Снимок", isSupabase = Boolean(supabaseCommerceRead)) => {
    const version = await pageCollection(siteId, isSupabase).doc(pageId).collection("versions").add({
      label: cleanText(label, 100) || "Снимок",
      page: {
        slug: page.slug, title: page.title, status: page.status,
        seo: page.seo || {}, sections: page.sections || [], order: page.order || 0,
      },
      createdAt: FieldValue.serverTimestamp(), createdBy: context.uid, actorRole: context.role,
    });
    return version.id;
  };

  app.get("/cms/pages", guard("admin", async (_req, res, context) => {
    const siteId = requirePageSite(context, res);
    if (!siteId) return;
    await ensurePrimaryPages(siteId, context.isSupabase);
    const snapshot = await pageCollection(siteId, context.isSupabase).orderBy("order", "asc").get();
    return res.json({ siteId, pages: snapshot.docs.map(pageRow) });
  }));

  app.post("/cms/pages", guard("admin", async (req, res, context) => {
    const siteId = requirePageSite(context, res);
    if (!siteId) return;
    await ensurePrimaryPages(siteId, context.isSupabase);
    const slug = pageSlug(req.body?.slug);
    const title = cleanText(req.body?.title || "", 160);
    const pageStatus = req.body?.status === "published" ? "published" : req.body?.status === "draft" || req.body?.status === undefined ? "draft" : null;
    const sections = req.body?.sections === undefined ? [] : pageSections(req.body.sections);
    if (!slug || !title || !pageStatus || !sections) return res.status(400).json({ error: "invalid_page" });
    const duplicate = await pageCollection(siteId, context.isSupabase).where("slug", "==", slug).limit(1).get();
    if (!duplicate.empty) return res.status(409).json({ error: "page_slug_exists" });
    const orderSnapshot = await pageCollection(siteId, context.isSupabase).orderBy("order", "desc").limit(1).get();
    const order = orderSnapshot.empty ? 0 : (Number(orderSnapshot.docs[0].data().order) || 0) + 1;
    const ref = pageCollection(siteId, context.isSupabase).doc("page-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10));
    await ref.create({
      slug, title, status: pageStatus, seo: pageSeo(req.body?.seo), sections, order,
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      createdBy: context.uid, updatedBy: context.uid,
    });
    invalidatePublicConfig(siteId);
    await auditSite(context, siteId, "page_create", ref.id, { slug, title });
    if (pageStatus === "published") await notifyPublishedPage(ref.id, slug, title);
    return res.status(201).json({ page: pageRow(await ref.get()) });
  }));

  app.get("/cms/pages/:pageId", guard("admin", async (req, res, context) => {
    const siteId = requirePageSite(context, res);
    if (!siteId) return;
    const page = await loadPage(siteId, req.params.pageId, context.isSupabase);
    if (!page) return res.status(404).json({ error: "page_not_found" });
    return res.json({ page: pageRow(page.snapshot) });
  }));

  app.patch("/cms/pages/:pageId", guard("admin", async (req, res, context) => {
    const siteId = requirePageSite(context, res);
    if (!siteId) return;
    const page = await loadPage(siteId, req.params.pageId, context.isSupabase);
    if (!page) return res.status(404).json({ error: "page_not_found" });
    const body = req.body || {};
    const update = { updatedAt: FieldValue.serverTimestamp(), updatedBy: context.uid };
    if (body.title !== undefined) {
      const title = cleanText(body.title, 160);
      if (!title) return res.status(400).json({ error: "invalid_title" });
      update.title = title;
    }
    if (body.slug !== undefined) {
      const slug = pageSlug(body.slug);
      if (!slug) return res.status(400).json({ error: "invalid_slug" });
      const duplicate = await pageCollection(siteId, context.isSupabase).where("slug", "==", slug).limit(1).get();
      if (duplicate.docs.some((doc) => doc.id !== page.snapshot.id)) return res.status(409).json({ error: "page_slug_exists" });
      update.slug = slug;
    }
    if (body.status !== undefined) {
      if (!["draft", "published"].includes(body.status)) return res.status(400).json({ error: "invalid_page_status" });
      update.status = body.status;
    }
    if (body.seo !== undefined) update.seo = pageSeo(body.seo);
    if (body.sections !== undefined) {
      const sections = pageSections(body.sections);
      if (!sections) return res.status(400).json({ error: "invalid_sections" });
      update.sections = sections;
    }
    if (body.order !== undefined) {
      const order = Number(body.order);
      if (!Number.isInteger(order) || order < 0 || order > 10000) return res.status(400).json({ error: "invalid_order" });
      update.order = order;
    }
    await page.ref.update(update);
    invalidatePublicConfig(siteId);
    await auditSite(context, siteId, "page_update", page.snapshot.id, {
      fields: Object.keys(update).filter((key) => !["updatedAt", "updatedBy"].includes(key)),
    });
    if (page.snapshot.data()?.status !== "published" && update.status === "published") {
      await notifyPublishedPage(page.snapshot.id, update.slug || page.snapshot.data()?.slug, update.title || page.snapshot.data()?.title || "New page");
    }
    return res.json({ page: pageRow(await page.ref.get()) });
  }));

  app.delete("/cms/pages/:pageId", guard("admin", async (req, res, context) => {
    const siteId = requirePageSite(context, res);
    if (!siteId) return;
    const page = await loadPage(siteId, req.params.pageId, context.isSupabase);
    if (!page) return res.status(404).json({ error: "page_not_found" });
    const versions = await page.ref.collection("versions").get();
    for (const version of versions.docs) await version.ref.delete();
    await page.ref.delete();
    invalidatePublicConfig(siteId);
    await auditSite(context, siteId, "page_delete", page.snapshot.id, { slug: page.data.slug, title: page.data.title, deletedVersions: versions.size });
    return res.json({ ok: true });
  }));

  app.get("/cms/pages/:pageId/versions", guard("admin", async (req, res, context) => {
    const siteId = requirePageSite(context, res);
    if (!siteId) return;
    const page = await loadPage(siteId, req.params.pageId, context.isSupabase);
    if (!page) return res.status(404).json({ error: "page_not_found" });
    const versions = await page.ref.collection("versions").orderBy("createdAt", "desc").limit(50).get();
    return res.json({ versions: versions.docs.map((doc) => ({
      id: doc.id, label: doc.data().label || "Снимок", createdAt: iso(doc.data().createdAt),
      createdBy: doc.data().createdBy || null,
    })) });
  }));

  app.post("/cms/pages/:pageId/versions", guard("admin", async (req, res, context) => {
    const siteId = requirePageSite(context, res);
    if (!siteId) return;
    const page = await loadPage(siteId, req.params.pageId, context.isSupabase);
    if (!page) return res.status(404).json({ error: "page_not_found" });
    const versionId = await savePageVersion(siteId, page.snapshot.id, page.data, context, req.body?.label || "Снимок", context.isSupabase);
    await auditSite(context, siteId, "page_version_create", page.snapshot.id, { versionId });
    return res.status(201).json({ ok: true, versionId });
  }));

  app.post("/cms/pages/:pageId/rollback/:versionId", guard("admin", async (req, res, context) => {
    const siteId = requirePageSite(context, res);
    if (!siteId) return;
    const page = await loadPage(siteId, req.params.pageId, context.isSupabase);
    if (!page) return res.status(404).json({ error: "page_not_found" });
    const versionRef = page.ref.collection("versions").doc(cleanText(req.params.versionId, 128));
    const version = await versionRef.get();
    if (!version.exists || !version.data()?.page) return res.status(404).json({ error: "version_not_found" });
    const snapshot = version.data().page;
    if (!pageSlug(snapshot.slug) || !cleanText(snapshot.title, 160) || !["draft", "published"].includes(snapshot.status) || !pageSections(snapshot.sections || [])) {
      return res.status(409).json({ error: "version_invalid" });
    }
    const duplicate = await pageCollection(siteId, context.isSupabase).where("slug", "==", snapshot.slug).limit(1).get();
    if (duplicate.docs.some((doc) => doc.id !== page.snapshot.id)) return res.status(409).json({ error: "page_slug_exists" });
    await savePageVersion(siteId, page.snapshot.id, page.data, context, "Перед откатом", context.isSupabase);
    await page.ref.update({
      slug: snapshot.slug, title: snapshot.title, status: snapshot.status,
      seo: pageSeo(snapshot.seo), sections: pageSections(snapshot.sections), order: Number(snapshot.order) || 0,
      updatedAt: FieldValue.serverTimestamp(), updatedBy: context.uid,
    });
    invalidatePublicConfig(siteId);
    await auditSite(context, siteId, "page_rollback", page.snapshot.id, { versionId: versionRef.id });
    return res.json({ page: pageRow(await page.ref.get()) });
  }));


  // --- Server-to-server F7 report webhook ----------------------------------
  const f7Reports = db.collection("rustF7Reports");
  const validF7Statuses = new Set(["new", "in_progress", "resolved", "rejected"]);
  const constantTokenEqual = (left, right) => {
    const a = Buffer.from(String(left || ""));
    const b = Buffer.from(String(right || ""));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const saveF7Report = async (body, res) => {
    const reporterSteamId = String(body.reporterSteamId || body.reporter_steamid || "").trim();
    const targetSteamId = String(body.targetSteamId || body.target_steamid || "").trim();
    const reporterName = cleanText(body.reporterName || body.reporter_name, 64);
    const targetName = cleanText(body.targetName || body.target_name, 64);
    const subject = cleanText(body.subject || body.reason, 120);
    const message = cleanText(body.message, 2000);
    const reportType = cleanText(body.reportType || "F7 / report", 80);
    if (!isValidSteamId64(reporterSteamId) || !isValidSteamId64(targetSteamId) ||
        !reporterName || !targetName || !subject || !message) {
      return res.status(400).json({ error: "invalid_report" });
    }
    const rawTimestamp = body.timestamp;
    const parsedTimestamp = rawTimestamp == null ? null : new Date(
      typeof rawTimestamp === "number" ? (rawTimestamp < 10000000000 ? rawTimestamp * 1000 : rawTimestamp) : rawTimestamp
    );
    if (cmsRead) {
      const report = await cmsRead.createF7Report({
        reporterName, reporterSteamId, targetName, targetSteamId, subject, message, reportType,
        sourceTimestamp: parsedTimestamp && !Number.isNaN(parsedTimestamp.getTime()) ? parsedTimestamp.toISOString() : null,
      });
      return res.status(201).json({ ok: true, id: report.id });
    }
    const ref = f7Reports.doc();
    await ref.create({
      reporterName, reporterSteamId, targetName, targetSteamId, subject, message, reportType,
      sourceTimestamp: parsedTimestamp && !Number.isNaN(parsedTimestamp.getTime()) ? Timestamp.fromMillis(parsedTimestamp.getTime()) : null,
      status: "new", createdAt: FieldValue.serverTimestamp(), handledBy: null,
    });
    return res.status(201).json({ ok: true, id: ref.id });
  };

  app.post("/api/integrations/rust/f7-report", async (req, res) => {
    if (!f7ServerToken || !constantTokenEqual(req.headers["x-server-token"], f7ServerToken)) return res.sendStatus(401);
    return saveF7Report(req.body && typeof req.body === "object" ? req.body : {}, res);
  });

  app.post("/api/server/reports", async (req, res) => {
    const authorization = String(req.headers.authorization || "");
    const bearer = /^Bearer\s+(.+)$/i.exec(authorization)?.[1]?.trim() || "";
    if (!f7ServerToken || !constantTokenEqual(bearer, f7ServerToken)) return res.sendStatus(401);
    return saveF7Report(req.body && typeof req.body === "object" ? req.body : {}, res);
  });

  // --- Live Rust WebRCON monitor and moderation ---------------------------
  const executeWebRcon = typeof sendWebRconCommand === "function" ? sendWebRconCommand : sendRconCommand;
  const ensureRustSite = (context, res) => {
    if (context.siteId && context.siteId !== "rusty-lub-online") {
      res.status(404).json({ error: "rust_server_not_configured_for_site" });
      return false;
    }
    return true;
  };

  app.get("/cms/rust/console/events", guard("admin", async (req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    webRconEventStream?.start();
    const after = Number(req.query.after) || 0;
    return res.json({ events: webRconEventStream?.list(after) || [], updatedAt: new Date().toISOString() });
  }));

  app.post("/cms/rust/console", guard("admin", async (req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    const command = String(req.body?.command || "").trim();
    if (!command || command.length > 500 || /[\r\n\u0000]/.test(command)) {
      return res.status(400).json({ error: "invalid_rcon_command" });
    }
    const output = await executeWebRcon(command, 10000);
    await auditSite(context, context.siteId || "rusty-lub-online", "rust_console_command", "server", { command: command.slice(0, 500) });
    return res.json({ ok: true, command, output: String(output || ""), executedAt: new Date().toISOString() });
  }));

  app.get("/cms/rust/monitor", guard("moderator", async (_req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    const [serverInfoRaw, playerListRaw] = await Promise.all([
      executeWebRcon("serverinfo", 7000),
      executeWebRcon("playerlist", 7000),
    ]);
    const server = normalizeRustServerInfo(serverInfoRaw);
    const canViewIp = ["owner", "admin"].includes(context.role);
    const players = normalizeRustPlayerList(playerListRaw, { includeAddress: canViewIp });
    return res.json({
      server,
      players,
      capabilities: {
        canViewIp,
        canUseConsole: ["owner", "admin"].includes(context.role),
        canModerate: true,
        canMuteTemporary: typeof muteCommandTemplate === "string" &&
          (muteCommandTemplate.includes("{durationSeconds}") || muteCommandTemplate.includes("{duration}")),
      },
      updatedAt: new Date().toISOString(),
    });
  }));


  app.get("/cms/rust/bans", guard("moderator", async (_req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    const output = await executeWebRcon("banlistex", 7000);
    return res.json({ bans: normalizeRustBanList(output), updatedAt: new Date().toISOString() });
  }));

  app.post("/cms/rust/bans/:steamId64/unban", guard("moderator", async (req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    const steamId64 = String(req.params.steamId64 || "");
    if (!isValidSteamId64(steamId64)) return res.status(400).json({ error: "invalid_steam_id" });
    await executeWebRcon("unban " + steamId64, 7000);
    await executeWebRcon("server.writecfg", 7000);
    await recordPunishment(context, "unban", steamId64, req.body?.nickname, req.body?.reason || "Разбан через админ-панель");
    await auditSite(context, context.siteId || "rusty-lub-online", "rust_player_unban", steamId64, {
      nickname: cleanText(req.body?.nickname, 64) || null,
      reason: normalizeModerationReason(req.body?.reason) || "Разбан через админ-панель",
    });
    return res.json({ ok: true, action: "unban", steamId64 });
  }));

  app.get("/cms/rust/punishments", guard("moderator", async (_req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    if (context.isSupabase) {
      if (!cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      const siteId = context.siteId || "rusty-lub-online";
      const [auditRows, storedEvents] = await Promise.all([
        cmsRead.listAdminAudit({ siteId, limit: 500 }),
        cmsRead.listPunishments(siteId, { limit: 500 }),
      ]);
      const auditEvents = auditRows.filter((row) =>
        ["rust_player_ban", "rust_player_kick", "rust_player_mute", "rust_player_unmute", "rust_player_unban"].includes(row.action)
      ).map((row) => {
        const details = row.details || {};
        const kind = row.action === "rust_player_ban" ? "ban" : row.action === "rust_player_kick" ? "kick" :
          row.action === "rust_player_mute" ? "mute" : row.action === "rust_player_unban" ? "unban" : "unmute";
        const durationSeconds = Number(details.durationSeconds || 0);
        const expired = (kind === "ban" || kind === "mute") && !details.permanent && durationSeconds > 0 && row.at &&
          Date.now() > new Date(row.at).getTime() + durationSeconds * 1000;
        return { id: row.id, at: row.at, kind, steamId64: row.target, nickname: details.nickname || "—",
          reason: details.reason || "—", durationSeconds, permanent: details.permanent === true,
          administrator: row.actor || "—", status: kind === "unban" || kind === "unmute" ? "removed" : expired ? "expired" : "active" };
      });
      const mappedStored = storedEvents.filter((row) => ["ban", "kick", "mute", "unban", "unmute"].includes(row.type)).map((row) => {
        const durationSeconds = Number(row.durationSeconds || 0);
        const expired = (row.type === "ban" || row.type === "mute") && !row.permanent && durationSeconds > 0 && row.at &&
          Date.now() > new Date(row.at).getTime() + durationSeconds * 1000;
        return { id: row.id, at: row.at, kind: row.type, steamId64: row.steamId64, nickname: row.nickname || "—",
          reason: row.reason || "—", durationSeconds, permanent: row.permanent === true,
          administrator: row.administrator || row.actor || "—",
          status: row.type === "unban" || row.type === "unmute" ? "removed" : expired ? "expired" : "active" };
      });
      const events = [
        ...mappedStored,
        ...auditEvents.filter((legacy) => !mappedStored.some((stored) =>
          stored.kind === legacy.kind && stored.steamId64 === legacy.steamId64 && stored.reason === legacy.reason &&
          Math.abs(new Date(stored.at || 0).getTime() - new Date(legacy.at || 0).getTime()) < 60000
        )),
      ].sort((left, right) => new Date(right.at || 0).getTime() - new Date(left.at || 0).getTime());
      const removedAt = new Map();
      for (const event of events) if (event.kind === "unban" || event.kind === "unmute") {
        const previous = removedAt.get(event.steamId64);
        if (!previous || new Date(event.at || 0) > new Date(previous)) removedAt.set(event.steamId64, event.at);
      }
      for (const event of events) {
        const removed = removedAt.get(event.steamId64);
        if ((event.kind === "ban" || event.kind === "mute") && removed && new Date(removed) > new Date(event.at || 0)) event.status = "removed";
      }
      return res.json({ entries: events });
    }
    const [snapshot, punishmentSnapshot] = await Promise.all([
      db.collection("adminAudit").orderBy("at", "desc").limit(500).get(),
      db.collection("punishments").orderBy("at", "desc").limit(500).get(),
    ]);
    let events = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data(), at: iso(doc.data().at) }))
      .filter(row => row.siteId === (context.siteId || "rusty-lub-online") &&
        ["rust_player_ban", "rust_player_kick", "rust_player_mute", "rust_player_unmute", "rust_player_unban"].includes(row.action))
      .map(row => {
        const details = row.details || {};
        const kind = row.action === "rust_player_ban" ? "ban" : row.action === "rust_player_kick" ? "kick" :
          row.action === "rust_player_mute" ? "mute" : row.action === "rust_player_unban" ? "unban" : "unmute";
        const durationSeconds = Number(details.durationSeconds || 0);
        const expired = (kind === "ban" || kind === "mute") && !details.permanent && durationSeconds > 0 && row.at &&
          Date.now() > new Date(row.at).getTime() + durationSeconds * 1000;
        return { id: row.id, at: row.at, kind, steamId64: row.target,
          nickname: details.nickname || "—", reason: details.reason || "—",
          durationSeconds, permanent: details.permanent === true,
          administrator: row.actor || "—",
          status: kind === "unban" || kind === "unmute" ? "removed" : expired ? "expired" : "active" };
      });
    const storedEvents = punishmentSnapshot.docs
      .map(doc => {
        const data = doc.data() || {};
        const kind = data.type;
        if (!["ban", "kick", "mute", "unban", "unmute"].includes(kind) ||
            data.siteId !== (context.siteId || "rusty-lub-online")) return null;
        const at = iso(data.at);
        const durationSeconds = Number(data.durationSeconds || 0);
        const expired = (kind === "ban" || kind === "mute") && !data.permanent && durationSeconds > 0 && at &&
          Date.now() > new Date(at).getTime() + durationSeconds * 1000;
        return {
          id: doc.id, at, kind, steamId64: data.steamId64,
          nickname: data.nickname || "—", reason: data.reason || "—",
          durationSeconds, permanent: data.permanent === true,
          administrator: data.administrator || data.actor || "—",
          status: kind === "unban" || kind === "unmute" ? "removed" : expired ? "expired" : "active",
        };
      }).filter(Boolean);
    events = [
      ...storedEvents,
      ...events.filter(legacy => !storedEvents.some(stored =>
        stored.kind === legacy.kind && stored.steamId64 === legacy.steamId64 &&
        stored.reason === legacy.reason && Math.abs(new Date(stored.at || 0).getTime() - new Date(legacy.at || 0).getTime()) < 60000
      )),
    ].sort((left, right) => new Date(right.at || 0).getTime() - new Date(left.at || 0).getTime());
    const removedAt = new Map();
    for (const event of events) if (event.kind === "unban" || event.kind === "unmute") {
      const previous = removedAt.get(event.steamId64);
      if (!previous || new Date(event.at || 0) > new Date(previous)) removedAt.set(event.steamId64, event.at);
    }
    const actorIds = [...new Set([...snapshot.docs, ...punishmentSnapshot.docs].map(doc => doc.data().actor || doc.data().administrator).filter(Boolean))];
    const actorNames = new Map(await Promise.all(actorIds.map(async uid => {
      const user = await db.collection("users").doc(uid).get().catch(() => null);
      return [uid, user?.data()?.displayName || uid.replace(/^steam_/, "")];
    })));
    for (const event of events) {
      event.administrator = actorNames.get(event.administrator) || event.administrator;
      const removed = removedAt.get(event.steamId64);
      if ((event.kind === "ban" || event.kind === "mute") && removed &&
          new Date(removed) > new Date(event.at || 0)) event.status = "removed";
    }
    return res.json({ entries: events });
  }));

  app.get("/cms/rust/f7-reports", guard("moderator", async (req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    const filter = String(req.query.status || "");
    if (filter && !validF7Statuses.has(filter)) return res.status(400).json({ error: "invalid_report_status" });
    if (cmsRead || context.isSupabase) {
      if (!cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      const allReports = await cmsRead.listF7Reports({ limit: 300 });
      const reports = allReports.filter((row) => !filter || row.status === filter);
      return res.json({ reports, newCount: allReports.filter((row) => row.status === "new").length });
    }
    const snapshot = await f7Reports.orderBy("createdAt", "desc").limit(300).get();
    const allReports = snapshot.docs.map(doc => {
      const data = doc.data();
      return { id: doc.id, reporterName: data.reporterName, reporterSteamId: data.reporterSteamId,
        targetName: data.targetName, targetSteamId: data.targetSteamId, subject: data.subject,
        message: data.message, reportType: data.reportType, status: data.status || "new",
        createdAt: iso(data.createdAt), handledBy: data.handledBy || null };
    });
    const reports = allReports.filter(row => !filter || row.status === filter);
    return res.json({ reports, newCount: allReports.filter(row => row.status === "new").length });
  }));

  app.patch("/cms/rust/f7-reports/:reportId", guard("moderator", async (req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    const reportId = String(req.params.reportId || "");
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(reportId)) return res.status(400).json({ error: "invalid_report_id" });
    const nextStatus = req.body?.status;
    if (!validF7Statuses.has(nextStatus)) return res.status(400).json({ error: "invalid_report_status" });
    if (cmsRead || context.isSupabase) {
      if (!cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      const updated = await cmsRead.updateF7Report(reportId, nextStatus, context.uid);
      if (!updated) return res.status(404).json({ error: "report_not_found" });
      await auditSite(context, context.siteId || "rusty-lub-online", "rust_f7_report_status", reportId,
        { status: nextStatus, targetSteamId: updated.targetSteamId });
      return res.json({ ok: true, id: reportId, status: nextStatus });
    }
    const ref = f7Reports.doc(reportId);
    const snapshot = await ref.get();
    if (!snapshot.exists) return res.status(404).json({ error: "report_not_found" });
    await ref.update({ status: nextStatus, handledBy: context.uid, handledAt: FieldValue.serverTimestamp() });
    await auditSite(context, context.siteId || "rusty-lub-online", "rust_f7_report_status", reportId,
      { status: nextStatus, targetSteamId: snapshot.data()?.targetSteamId });
    return res.json({ ok: true, id: reportId, status: nextStatus });
  }));

  function moderationReason(req, res) {
    const reason = normalizeModerationReason(req.body?.reason);
    if (reason.length < 3) {
      res.status(400).json({ error: "reason_required" });
      return null;
    }
    return reason;
  }

  function moderationTarget(req, res) {
    const steamId64 = String(req.params.steamId64 || "");
    if (!isValidSteamId64(steamId64)) {
      res.status(400).json({ error: "invalid_steam_id" });
      return null;
    }
    return steamId64;
  }

  app.post("/cms/rust/players/:steamId64/kick", guard("moderator", async (req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    const steamId64 = moderationTarget(req, res);
    if (!steamId64) return;
    const reason = moderationReason(req, res);
    if (!reason) return;
    await executeWebRcon("kick " + steamId64 + ' "' + escapeRconArgument(reason) + '"', 7000);
    await recordPunishment(context, "kick", steamId64, req.body?.nickname, reason);
    await auditSite(context, context.siteId || "rusty-lub-online", "rust_player_kick", steamId64, { reason, nickname: cleanText(req.body?.nickname, 64) || null });
    return res.json({ ok: true, action: "kick", steamId64 });
  }));

  app.post("/cms/rust/players/:steamId64/ban", guard("moderator", async (req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    const steamId64 = moderationTarget(req, res);
    if (!steamId64) return;
    const reason = moderationReason(req, res);
    if (!reason) return;
    const nickname = cleanText(req.body?.nickname, 64);
    if (!nickname) return res.status(400).json({ error: "nickname_required" });
    const durationSeconds = Number(req.body?.durationSeconds);
    if (!isValidBanDuration(durationSeconds)) return res.status(400).json({ error: "invalid_ban_duration" });
    const duration = durationSeconds > 0 ? " " + durationSeconds : "";
    const banCommand = "banid " + steamId64 + ' "' + escapeRconArgument(nickname) +
      '" "' + escapeRconArgument(reason) + '"' + duration;
    await executeWebRcon(banCommand, 7000);
    await executeWebRcon("server.writecfg", 7000);
    await recordPunishment(context, "ban", steamId64, nickname, reason, durationSeconds);
    await auditSite(context, context.siteId || "rusty-lub-online", "rust_player_ban", steamId64, {
      nickname, reason, durationSeconds, permanent: durationSeconds === 0,
    });
    await executeWebRcon("kick " + steamId64 + ' "' + escapeRconArgument(reason) + '"', 7000);
    return res.json({ ok: true, action: "ban", steamId64, durationSeconds });
  }));

  app.post("/cms/rust/players/:steamId64/mute", guard("moderator", async (req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    const steamId64 = moderationTarget(req, res);
    if (!steamId64) return;
    const reason = moderationReason(req, res);
    if (!reason) return;
    const durationSeconds = Number(req.body?.durationSeconds);
    if (!isValidBanDuration(durationSeconds)) return res.status(400).json({ error: "invalid_mute_duration" });
    let command;
    try {
      command = renderMuteCommand(muteCommandTemplate, { steamId64, reason, durationSeconds });
    } catch (error) {
      return res.status(409).json({ error: error.message === "Temporary mute is not supported by the configured mute command template"
        ? "temporary_mute_not_configured" : "mute_command_not_configured" });
    }
    await executeWebRcon(command, 7000);
    await recordPunishment(context, "mute", steamId64, req.body?.nickname, reason, durationSeconds);
    await auditSite(context, context.siteId || "rusty-lub-online", "rust_player_mute", steamId64, {
      reason, durationSeconds, permanent: durationSeconds === 0,
    });
    return res.json({ ok: true, action: "mute", steamId64, durationSeconds });
  }));

  app.post("/cms/rust/players/:steamId64/unmute", guard("moderator", async (req, res, context) => {
    if (!ensureRustSite(context, res)) return;
    const steamId64 = moderationTarget(req, res);
    if (!steamId64) return;
    let command;
    try {
      command = renderMuteCommand(unmuteCommandTemplate, { steamId64, reason: "", durationSeconds: 0 });
    } catch {
      return res.status(409).json({ error: "unmute_command_not_configured" });
    }
    await executeWebRcon(command, 7000);
    await recordPunishment(context, "unmute", steamId64, req.body?.nickname, "Размут через админ-панель");
    await auditSite(context, context.siteId || "rusty-lub-online", "rust_player_unmute", steamId64);
    return res.json({ ok: true, action: "unmute", steamId64 });
  }));

  // --- Wipe history administration ---------------------------------------
  const wipeCollection = db.collection("rustStatsWipes");
  const currentWipeRef = db.collection("rustStatsMeta").doc("current");
  const wipeRow = (doc, currentWipeId) => {
    const data = doc.data() || {};
    return {
      wipeId: doc.id, kind: data.kind || "map", label: cleanText(data.label || doc.id, 120),
      startedAt: iso(data.startedAt), isCurrent: doc.id === currentWipeId,
    };
  };

  app.get("/cms/wipes", guard("owner", async (_req, res, context) => {
    if (context.isSupabase) {
      if (!supabaseRustStatsSessionRead) return res.status(503).json({ error: "supabase_rust_stats_unavailable" });
      return res.json(await supabaseRustStatsSessionRead.listWipeRecords({ limit: 100 }));
    }
    const [snapshot, meta] = await Promise.all([
      wipeCollection.orderBy("startedAt", "desc").limit(100).get(), currentWipeRef.get(),
    ]);
    const currentWipeId = meta.data()?.currentWipeId || null;
    return res.json({ wipes: snapshot.docs.map((doc) => wipeRow(doc, currentWipeId)), currentWipeId });
  }));

  app.post("/cms/wipes", guard("owner", async (req, res, context) => {
    const label = cleanText(req.body?.label || "", 120);
    const kind = req.body?.kind;
    if (!label || !["global", "map"].includes(kind)) return res.status(400).json({ error: "invalid_wipe" });
    const wipeId = crypto.randomBytes(12).toString("hex");
    if (context.isSupabase) {
      if (!supabaseRustStatsSessionWrite || !supabaseRustStatsSessionRead) return res.status(503).json({ error: "supabase_rust_stats_unavailable" });
      const eventKey = crypto.createHash("sha256").update("admin-wipe:" + wipeId).digest("hex");
      await supabaseRustStatsSessionWrite.ingestEvent({
        eventKey, eventType: "wipe_start",
        payload: { wipeId, wipeKind: kind, label, actor: context.uid },
      });
      const state = await supabaseRustStatsSessionRead.listWipeRecords({ limit: 100 });
      const wipe = state.wipes.find((item) => item.wipeId === wipeId);
      invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
      await audit(context, "wipe_create", wipeId, { kind, label });
      return res.status(201).json({ wipe, currentWipeId: wipeId });
    }
    const ref = wipeCollection.doc(wipeId);
    const startedAt = Timestamp.fromMillis(Date.now());
    await db.runTransaction(async (tx) => {
      tx.create(ref, { wipeId, kind, label, startedAt, createdAt: FieldValue.serverTimestamp(), createdBy: context.uid });
      tx.set(currentWipeRef, { currentWipeId: wipeId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });
    invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
    await audit(context, "wipe_create", wipeId, { kind, label });
    return res.status(201).json({ wipe: wipeRow(await ref.get(), wipeId), currentWipeId: wipeId });
  }));

  app.patch("/cms/wipes/:wipeId", guard("owner", async (req, res, context) => {
    const wipeId = cleanText(req.params.wipeId, 48);
    if (!/^[A-Za-z0-9_-]{6,48}$/.test(wipeId)) return res.status(400).json({ error: "invalid_wipe_id" });
    if (context.isSupabase) {
      if (!supabaseRustStatsSessionRead) return res.status(503).json({ error: "supabase_rust_stats_unavailable" });
      const state = await supabaseRustStatsSessionRead.listWipeRecords({ limit: 100 });
      const existing = state.wipes.find((item) => item.wipeId === wipeId);
      if (!existing) return res.status(404).json({ error: "wipe_not_found" });
      const update = {};
      if (req.body?.label !== undefined) {
        const label = cleanText(req.body.label, 120);
        if (!label) return res.status(400).json({ error: "invalid_wipe_label" });
        update.label = label;
      }
      if (req.body?.kind !== undefined) {
        if (!["global", "map"].includes(req.body.kind)) return res.status(400).json({ error: "invalid_wipe_kind" });
        update.kind = req.body.kind;
      }
      if (!Object.keys(update).length) return res.status(400).json({ error: "empty_wipe_update" });
      const wipe = await supabaseRustStatsSessionRead.updateWipe(wipeId, update);
      const currentWipeId = (await supabaseRustStatsSessionRead.getWipeMeta()).currentWipeId || null;
      invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
      await audit(context, "wipe_update", wipeId, update);
      return res.json({ wipe: { ...wipe, isCurrent: wipeId === currentWipeId } });
    }
    const ref = wipeCollection.doc(wipeId);
    const snapshot = await ref.get();
    if (!snapshot.exists) return res.status(404).json({ error: "wipe_not_found" });
    const update = { updatedAt: FieldValue.serverTimestamp(), updatedBy: context.uid };
    if (req.body?.label !== undefined) {
      const label = cleanText(req.body.label, 120);
      if (!label) return res.status(400).json({ error: "invalid_wipe_label" });
      update.label = label;
    }
    if (req.body?.kind !== undefined) {
      if (!["global", "map"].includes(req.body.kind)) return res.status(400).json({ error: "invalid_wipe_kind" });
      update.kind = req.body.kind;
    }
    if (Object.keys(update).length === 2) return res.status(400).json({ error: "empty_wipe_update" });
    await ref.update(update);
    const meta = await currentWipeRef.get();
    invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
    await audit(context, "wipe_update", wipeId, { label: update.label || null, kind: update.kind || null });
    return res.json({ wipe: wipeRow(await ref.get(), meta.data()?.currentWipeId || null) });
  }));

  app.delete("/cms/wipes/:wipeId", guard("owner", async (req, res, context) => {
    const wipeId = cleanText(req.params.wipeId, 48);
    if (!/^[A-Za-z0-9_-]{6,48}$/.test(wipeId)) return res.status(400).json({ error: "invalid_wipe_id" });
    if (context.isSupabase) {
      if (!supabaseRustStatsSessionRead) return res.status(503).json({ error: "supabase_rust_stats_unavailable" });
      const currentWipeId = (await supabaseRustStatsSessionRead.getWipeMeta()).currentWipeId || null;
      if (currentWipeId === wipeId) return res.status(409).json({ error: "cannot_delete_current_wipe" });
      const state = await supabaseRustStatsSessionRead.listWipeRecords({ limit: 100 });
      if (!state.wipes.some((item) => item.wipeId === wipeId)) return res.status(404).json({ error: "wipe_not_found" });
      const deleted = await supabaseRustStatsSessionRead.deleteWipe(wipeId);
      invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
      await audit(context, "wipe_delete", wipeId, { playerRecordsDeleted: deleted.playerRecordsDeleted });
      return res.json({ ok: true, wipeId, playerRecordsDeleted: deleted.playerRecordsDeleted });
    }
    const meta = await currentWipeRef.get();
    if (meta.data()?.currentWipeId === wipeId) return res.status(409).json({ error: "cannot_delete_current_wipe" });
    const ref = wipeCollection.doc(wipeId);
    const snapshot = await ref.get();
    if (!snapshot.exists) return res.status(404).json({ error: "wipe_not_found" });
    const players = await ref.collection("players").get();
    for (let offset = 0; offset < players.docs.length; offset += 100) {
      await Promise.all(players.docs.slice(offset, offset + 100).map((doc) => doc.ref.delete()));
    }
    await ref.delete();
    invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
    await audit(context, "wipe_delete", wipeId, { playerRecordsDeleted: players.size });
    return res.json({ ok: true, wipeId, playerRecordsDeleted: players.size });
  }));

  // --- Promo codes -------------------------------------------------------
  const promoRow = (doc) => {
    const data = doc.data();
    return {
      code: doc.id, type: data.type, value: data.value, maxUses: data.maxUses, usedCount: data.usedCount || 0,
      active: data.active !== false, expiresAt: iso(data.expiresAt), note: data.note || "", createdAt: iso(data.createdAt),
    };
  };

  app.get("/cms/promos", guard("admin", async (req, res, context) => {
    const siteId = context.siteId || DEFAULT_SITE.id;
    if (cmsRead) {
      if (!cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      const promos = await cmsRead.listPromoCodes(siteId, { limit: 500 });
      return res.json({ promos: promos.slice(0, 200).map((promo) => ({
        code: promo.code, type: promo.type, value: promo.value, maxUses: promo.maxUses,
        usedCount: promo.usedCount || 0, active: promo.active !== false, expiresAt: promo.expiresAt || null,
        note: promo.note || "", createdAt: promo.createdAt || null,
      })) });
    }
    const snapshot = await db.collection("promoCodes").orderBy("createdAt", "desc").limit(500).get();
    const promos = snapshot.docs.filter((doc) => (doc.data().siteId || DEFAULT_SITE.id) === siteId);
    return res.json({ promos: promos.slice(0, 200).map(promoRow) });
  }));

  app.post("/cms/promos", guard("admin", async (req, res, context) => {
    const input = validatePromoInput(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    if (cmsRead) {
      if (!cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      if (await cmsRead.getPromoCode(input.code)) return res.status(409).json({ error: "code_exists" });
      const createdAt = new Date().toISOString();
      const data = {
        type: input.type, value: input.value, maxUses: input.maxUses, usedCount: 0, active: true,
        note: input.note, expiresAt: input.expiresAtMs ? new Date(input.expiresAtMs).toISOString() : null,
        createdBy: context.uid, siteId: context.siteId || DEFAULT_SITE.id, createdAt, updatedAt: createdAt,
      };
      try { await cmsRead.savePromoCode(input.code, data, { createOnly: true }); }
      catch (error) {
        if (/409|duplicate|unique/i.test(String(error?.message || ""))) return res.status(409).json({ error: "code_exists" });
        throw error;
      }
      invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
      await audit(context, "promo_create", input.code, { type: input.type, value: input.value, maxUses: input.maxUses });
      return res.status(201).json({ promo: { code: input.code, ...data } });
    }
    const ref = db.collection("promoCodes").doc(input.code);
    try {
      await ref.create({
        type: input.type, value: input.value, maxUses: input.maxUses, usedCount: 0, active: true, note: input.note,
        expiresAt: input.expiresAtMs ? Timestamp.fromMillis(input.expiresAtMs) : null,
        createdBy: context.uid, siteId: context.siteId || DEFAULT_SITE.id, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      });
    } catch (error) {
      if (error?.code === 6 || /already exists/i.test(error?.message || "")) return res.status(409).json({ error: "code_exists" });
      throw error;
    }
    invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
    await audit(context, "promo_create", input.code, { type: input.type, value: input.value, maxUses: input.maxUses });
    return res.status(201).json({ promo: promoRow(await ref.get()) });
  }));

  app.patch("/cms/promos/:code", guard("admin", async (req, res, context) => {
    const currentCode = normalizePromoCode(req.params.code);
    if (!currentCode || !req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(400).json({ error: "invalid_request" });
    }
    if (cmsRead) {
      if (!cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      const current = await cmsRead.getPromoCode(currentCode);
      if (!current || (current.siteId || DEFAULT_SITE.id) !== (context.siteId || DEFAULT_SITE.id)) return res.status(404).json({ error: "not_found" });
      const body = req.body;
      const allowed = ["code", "type", "value", "maxUses", "expiresAt", "note", "active"];
      if (!Object.keys(body).some((key) => allowed.includes(key)) || Object.keys(body).some((key) => !allowed.includes(key))) return res.status(400).json({ error: "invalid_request" });
      if (body.active !== undefined && typeof body.active !== "boolean") return res.status(400).json({ error: "invalid_active" });
      const nextCode = body.code === undefined ? currentCode : normalizePromoCode(body.code);
      if (!nextCode) return res.status(400).json({ error: "invalid_code" });
      const validated = validatePromoInput({
        code: nextCode,
        type: body.type === undefined ? current.type : body.type,
        value: body.value === undefined ? current.value : body.value,
        maxUses: body.maxUses === undefined ? current.maxUses : body.maxUses,
        note: body.note === undefined ? current.note || "" : body.note,
      });
      if (validated.error) return res.status(400).json({ error: validated.error });
      const usedCount = Math.max(0, Number(current.usedCount) || 0);
      if (validated.maxUses < usedCount) return res.status(400).json({ error: "max_uses_below_used_count" });
      let expiresAt = current.expiresAt || null;
      if (Object.hasOwn(body, "expiresAt")) {
        if (body.expiresAt === null || body.expiresAt === "") expiresAt = null;
        else {
          const expiresAtMs = Date.parse(body.expiresAt);
          if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) return res.status(400).json({ error: "invalid_expiry" });
          expiresAt = new Date(expiresAtMs).toISOString();
        }
      }
      const updatedAt = new Date().toISOString();
      const nextData = {
        ...current, type: validated.type, value: validated.value, maxUses: validated.maxUses,
        usedCount, note: validated.note, active: body.active === undefined ? current.active !== false : body.active,
        expiresAt, siteId: context.siteId || DEFAULT_SITE.id, updatedAt,
      };
      let updatedPromo;
      try {
        updatedPromo = await cmsRead.updatePromoCode(currentCode, nextCode, nextData);
      } catch (error) {
        if (error?.message === "promo_code_exists") return res.status(409).json({ error: "code_exists" });
        if (error?.message === "max_uses_below_used_count") return res.status(400).json({ error: "max_uses_below_used_count" });
        if (error?.message === "promo_was_used") return res.status(409).json({ error: "promo_was_used" });
        throw error;
      }
      if (!updatedPromo) return res.status(404).json({ error: "not_found" });
      invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
      const action = nextCode !== currentCode ? "promo_update" : body.active !== undefined && Object.keys(body).length === 1 ? "promo_toggle" : "promo_update";
      await audit(context, action, nextCode, { ...(nextCode !== currentCode ? { previousCode: currentCode } : {}), fields: Object.keys(body) });
      return res.json({ promo: { ...updatedPromo, code: nextCode } });
    }
    const ref = db.collection("promoCodes").doc(currentCode);
    const existing = await ref.get();
    if (!existing.exists || (existing.data().siteId || DEFAULT_SITE.id) !== (context.siteId || DEFAULT_SITE.id)) {
      return res.status(404).json({ error: "not_found" });
    }
    const current = existing.data() || {};
    const body = req.body;
    const allowed = ["code", "type", "value", "maxUses", "expiresAt", "note", "active"];
    if (!Object.keys(body).some((key) => allowed.includes(key)) || Object.keys(body).some((key) => !allowed.includes(key))) {
      return res.status(400).json({ error: "invalid_request" });
    }
    if (body.active !== undefined && typeof body.active !== "boolean") return res.status(400).json({ error: "invalid_active" });

    const nextCode = body.code === undefined ? currentCode : normalizePromoCode(body.code);
    if (!nextCode) return res.status(400).json({ error: "invalid_code" });
    const validated = validatePromoInput({
      code: nextCode,
      type: body.type === undefined ? current.type : body.type,
      value: body.value === undefined ? current.value : body.value,
      maxUses: body.maxUses === undefined ? current.maxUses : body.maxUses,
      note: body.note === undefined ? current.note || "" : body.note,
    });
    if (validated.error) return res.status(400).json({ error: validated.error });
    const usedCount = Math.max(0, Number(current.usedCount) || 0);
    if (validated.maxUses < usedCount) return res.status(400).json({ error: "max_uses_below_used_count" });

    const update = {
      type: validated.type, value: validated.value, maxUses: validated.maxUses, note: validated.note,
      updatedAt: FieldValue.serverTimestamp(),
      ...(body.active !== undefined ? { active: body.active } : {}),
    };
    if (Object.hasOwn(body, "expiresAt")) {
      if (body.expiresAt === null || body.expiresAt === "") update.expiresAt = null;
      else {
        const expiresAtMs = Date.parse(body.expiresAt);
        if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) return res.status(400).json({ error: "invalid_expiry" });
        update.expiresAt = Timestamp.fromMillis(expiresAtMs);
      }
    }

    const collection = db.collection("promoCodes");
    const nextRef = collection.doc(nextCode);
    if (nextCode !== currentCode) {
      const renamed = await db.runTransaction(async (tx) => {
        const [source, target] = await Promise.all([tx.get(ref), tx.get(nextRef)]);
        if (!source.exists || target.exists) return false;
        tx.set(nextRef, { ...source.data(), ...update });
        tx.delete(ref);
        return true;
      });
      if (!renamed) return res.status(409).json({ error: "code_exists" });
    } else {
      await ref.update(update);
    }
    invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
    const action = nextCode !== currentCode ? "promo_update" : body.active !== undefined && Object.keys(body).length === 1 ? "promo_toggle" : "promo_update";
    await audit(context, action, nextCode, {
      ...(nextCode !== currentCode ? { previousCode: currentCode } : {}),
      fields: Object.keys(body),
    });
    return res.json({ promo: promoRow(await nextRef.get()) });
  }));

  app.delete("/cms/promos/:code", guard("admin", async (req, res, context) => {
    const code = normalizePromoCode(req.params.code);
    if (!code) return res.status(400).json({ error: "invalid_request" });
    if (cmsRead) {
      if (!cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      const current = await cmsRead.getPromoCode(code);
      if (!current || (current.siteId || DEFAULT_SITE.id) !== (context.siteId || DEFAULT_SITE.id)) return res.status(404).json({ error: "not_found" });
      const deleted = await cmsRead.deletePromoCode(code);
      if (!deleted) return res.status(409).json({ error: "promo_was_used" });
      invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
      await audit(context, "promo_delete", code);
      return res.json({ ok: true });
    }
    const ref = db.collection("promoCodes").doc(code);
    const snapshot = await ref.get();
    if (!snapshot.exists || (snapshot.data().siteId || DEFAULT_SITE.id) !== (context.siteId || DEFAULT_SITE.id)) return res.status(404).json({ error: "not_found" });
    // Used codes stay in the history; they can only be switched off.
    if ((snapshot.data().usedCount || 0) > 0) return res.status(409).json({ error: "promo_was_used" });
    await ref.delete();
    invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
    await audit(context, "promo_delete", code);
    return res.json({ ok: true });
  }));

  // --- Public site announcements ----------------------------------------
  app.get("/cms/notifications/announcements", guard("admin", async (_req, res) => {
    if (!supabaseNotifications) return res.status(503).json({ error: "notifications_unavailable" });
    const announcements = await supabaseNotifications.listAnnouncements(100);
    return res.json({ announcements });
  }));
  app.post("/cms/notifications/announcements", guard("admin", async (req, res, context) => {
    if (!supabaseNotifications) return res.status(503).json({ error: "notifications_unavailable" });
    const category = String(req.body?.category || "update");
    const titleRu = cleanText(req.body?.titleRu, 120);
    const bodyRu = cleanText(req.body?.bodyRu, 500);
    const titleEn = cleanText(req.body?.titleEn, 120);
    const bodyEn = cleanText(req.body?.bodyEn, 500);
    const href = cleanText(req.body?.href, 500);
    if (!["support", "order", "vip", "news", "update", "clan", "system"].includes(category) ||
        !titleRu || !titleEn || !href.startsWith("/") || href.startsWith("//")) {
      return res.status(400).json({ error: "invalid_announcement" });
    }
    await supabaseNotifications.createAnnouncement({
      category, titleRu, bodyRu, titleEn, bodyEn, href,
      dedupeKey: "admin-announcement:" + crypto.randomUUID(),
    });
    await audit(context, "announcement_create", "notifications", { category, titleRu, href });
    return res.status(201).json({ ok: true });
  }));

  // --- Site content ------------------------------------------------------
  app.get("/cms/content", guard("admin", async (req, res, context) => {
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    if (context.isSupabase) {
      const content = await cmsRead.getSiteContent();
      return res.json({ content: sanitizeSiteContent(content), updatedAt: content?.updatedAt || null });
    }
    const snapshot = await db.collection(CONTENT_DOC[0]).doc(CONTENT_DOC[1]).get();
    return res.json({ content: sanitizeSiteContent(snapshot.data()), updatedAt: iso(snapshot.data()?.updatedAt) });
  }));

  app.put("/cms/content", guard("admin", async (req, res, context) => {
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    const content = sanitizeSiteContent(req.body);
    const previous = context.isSupabase
      ? await cmsRead.getSiteContent()
      : (await db.collection(CONTENT_DOC[0]).doc(CONTENT_DOC[1]).get()).data() || {};
    const previousNewsIds = new Set((Array.isArray(previous?.news) ? previous.news : []).map((item) => item?.id).filter(Boolean));
    if (context.isSupabase) await cmsRead.saveSiteContent({ ...content, updatedBy: context.uid });
    else await db.collection(CONTENT_DOC[0]).doc(CONTENT_DOC[1]).set({ ...content, updatedAt: FieldValue.serverTimestamp(), updatedBy: context.uid });
    invalidatePublicConfig(context.siteId || DEFAULT_SITE.id);
    await audit(context, "content_update", "siteContent/main", { news: content.news.length, banner: content.banner.enabled });
    for (const item of content.news) if (!previousNewsIds.has(item.id)) await notifyPublishedNews(item);
    return res.json({ content });
  }));

  // --- Site settings, API credentials and backups ------------------------
  const settingsRef = (siteId, isSupabase = Boolean(supabaseCommerceRead)) => {
    if (isSupabase && !cmsRead) throw Object.assign(new Error("supabase_commerce_unavailable"), { statusCode: 503 });
    if (!isSupabase) return db.collection("cmsSites").doc(siteId).collection("private").doc("settings");
    const normalize = (value) => ({
      ...value,
      updatedAt: value.updatedAt?.toDate?.()?.toISOString?.() || (typeof value.updatedAt === "string" ? value.updatedAt : new Date().toISOString()),
    });
    return {
      get: async () => {
        const data = await cmsRead.getCmsPrivateData(siteId, "settings");
        return { exists: Boolean(data), data: () => data || {} };
      },
      set: async (value) => cmsRead.saveCmsPrivateData(siteId, "settings", normalize(value)),
      update: async (value) => {
        const current = await cmsRead.getCmsPrivateData(siteId, "settings") || {};
        return cmsRead.saveCmsPrivateData(siteId, "settings", normalize({ ...current, ...value }));
      },
    };
  };
  const safePublicUrl = (value, image = false) => {
    const url = cleanText(value || "", 2048);
    if (!url) return "";
    if (/^https?:\/\//i.test(url)) return url;
    if (!image && /^(mailto:|tel:)/i.test(url)) return url;
    if (url.startsWith("/") && !url.startsWith("//")) return url;
    if (!image && url.startsWith("#")) return url;
    return "";
  };
  const sanitizePublicHtml = (input) => {
    const allowedTags = new Set(["a", "p", "div", "span", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "blockquote", "ul", "ol", "li", "br", "hr", "pre", "code", "table", "thead", "tbody", "tr", "th", "td", "img"]);
    const voidTags = new Set(["br", "hr", "img"]);
    const html = String(input || "").slice(0, 30000).replace(/<!--[\s\S]*?-->/g, "");
    return html.replace(/<\/?([a-z][a-z0-9-]*)\b([^>]*)>/gi, (tagText, rawName, rawAttributes) => {
      const name = String(rawName).toLowerCase();
      if (!allowedTags.has(name)) return "";
      if (tagText.startsWith("</")) return voidTags.has(name) ? "" : "</" + name + ">";
      const attributes = [];
      String(rawAttributes || "").replace(/([a-z][a-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, (_match, rawKey, doubleValue, singleValue, bareValue) => {
        const key = String(rawKey).toLowerCase();
        const value = doubleValue ?? singleValue ?? bareValue ?? "";
        if (key === "title" || key === "alt" || key === "class") attributes.push(key + '="' + cleanText(value, 240).replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"');
        else if (["width", "height", "colspan", "rowspan"].includes(key) && /^\d{1,4}$/.test(value)) attributes.push(key + '="' + value + '"');
        else if (name === "a" && key === "href") {
          const safe = safePublicUrl(value);
          if (safe) attributes.push('href="' + safe.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"');
        } else if (name === "img" && key === "src") {
          const safe = safePublicUrl(value, true);
          if (safe) attributes.push('src="' + safe.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"');
        }
        return "";
      });
      return "<" + name + (attributes.length ? " " + attributes.join(" ") : "") + (voidTags.has(name) ? ">" : ">");
    });
  };
  const defaultSettings = () => ({
    seo: { title: "Rusty.Lub — европейский сервер Rust Vanilla x1", description: "Сервер Rusty.Lub EU Medium: классический Rust x1, адрес подключения, расписание вайпов и правила.", keywords: "Rusty.Lub, Rust, Vanilla x1, EU Medium, сервер Rust", ogTitle: "Rusty.Lub — EU Medium", ogDescription: "Европейский сервер Rust Vanilla x1.", ogImage: "/brand/rustylub-logo.jpeg", favicon: "/favicon.ico" },
    public: { logoUrl: "/brand/rustylub-logo.jpeg", contactEmail: "rusty.lub-slq@inbox.ru", discordUrl: "https://discord.gg/rustylub", telegramUrl: "https://t.me/rustylub", battleMetricsUrl: "https://battlemetrics.ru/game/rust/server/54724752?from=widget", rustMapsUrl: "https://rustmaps.com/map/3750_1616269750", serverName: "Rusty.Lub EU Medium", serverAddress: "202.36.95.233:26536", serverHost: "202.36.95.233", serverPort: 26536, serverMode: "Vanilla x1", teamLimit: 12, maxPlayers: 200, region: "Europe", map: "Procedural" },
    maintenanceMode: false, maintenanceMessage: "Сайт временно на техническом обслуживании.",
    webhooks: [],
    activityPoints: { enabled: true, baseRate: 100, multiplier: 1 },
  });
  const cleanSettings = (value) => ({
    seo: {
      title: cleanText(value?.seo?.title || "", 160),
      description: cleanText(value?.seo?.description || "", 320),
      keywords: cleanText(value?.seo?.keywords || "", 500),
      ogTitle: cleanText(value?.seo?.ogTitle || "", 160),
      ogDescription: cleanText(value?.seo?.ogDescription || "", 320),
      ogImage: cleanText(value?.seo?.ogImage || "", 2048),
      favicon: cleanText(value?.seo?.favicon || "", 2048),
    },
    public: {
      logoUrl: safePublicUrl(value?.public?.logoUrl || "/brand/rustylub-logo.jpeg", true) || "/brand/rustylub-logo.jpeg",
      contactEmail: cleanText(value?.public?.contactEmail || "rusty.lub-slq@inbox.ru", 254),
      discordUrl: safePublicUrl(value?.public?.discordUrl || "https://discord.gg/rustylub"),
      telegramUrl: safePublicUrl(value?.public?.telegramUrl || "https://t.me/rustylub"),
      battleMetricsUrl: safePublicUrl(value?.public?.battleMetricsUrl || "https://battlemetrics.ru/game/rust/server/54724752?from=widget"),
      rustMapsUrl: safePublicUrl(value?.public?.rustMapsUrl || "https://rustmaps.com/map/3750_1616269750"),
      serverName: cleanText(value?.public?.serverName || "Rusty.Lub EU Medium", 120),
      serverAddress: cleanText(value?.public?.serverAddress || "202.36.95.233:26536", 64),
      serverHost: cleanText(value?.public?.serverHost || "202.36.95.233", 64),
      serverPort: Math.max(1, Math.min(65535, Number(value?.public?.serverPort) || 26536)),
      serverMode: cleanText(value?.public?.serverMode || "Vanilla x1", 40),
      teamLimit: Math.max(1, Math.min(100, Number(value?.public?.teamLimit) || 12)),
      maxPlayers: Math.max(1, Math.min(1000, Number(value?.public?.maxPlayers) || 200)),
      region: cleanText(value?.public?.region || "Europe", 40),
      map: cleanText(value?.public?.map || "Procedural", 80),
    },
    maintenanceMode: value?.maintenanceMode === true,
    maintenanceMessage: cleanText(value?.maintenanceMessage || "", 500) || "Сайт временно на техническом обслуживании.",
    webhooks: Array.isArray(value?.webhooks)?value.webhooks.slice(0,20).map(item=>({id:cleanText(item?.id||"",64),name:cleanText(item?.name||"",80),url:cleanText(item?.url||"",2048),enabled:item?.enabled!==false})).filter(item=>item.id&&item.name&&/^https:\/\//i.test(item.url)):[],
    activityPoints:{enabled:value?.activityPoints?.enabled!==false,baseRate:Number.isFinite(Number(value?.activityPoints?.baseRate))?Math.max(0,Math.min(100000,Number(value.activityPoints.baseRate))):100,multiplier:[1,1.5,2].includes(Number(value?.activityPoints?.multiplier))?Number(value.activityPoints.multiplier):1},
  });
  app.get("/cms/settings", guard("admin", async (_req, res, context) => {
    const siteId = context.siteId;
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    if (!siteId) return res.status(400).json({ error: "site_context_required" });
    const [settings, keys] = await Promise.all([
      settingsRef(siteId, context.isSupabase).get(),
      context.isSupabase ? cmsRead.listCmsApiKeys(siteId, { limit: 50 }) :
        db.collection("cmsSites").doc(siteId).collection("apiKeys").orderBy("createdAt", "desc").limit(50).get(),
    ]);
    const apiKeys = Array.isArray(keys) ? keys : keys.docs.map((doc) => ({
      id: doc.id, name: doc.data().name, prefix: doc.data().prefix, createdAt: iso(doc.data().createdAt), revoked: doc.data().revoked === true,
    }));
    return res.json({ settings: cleanSettings(settings.data() || defaultSettings()), apiKeys });
  }));
  app.patch("/cms/settings", guard("admin", async (req, res, context) => {
    const siteId = context.siteId;
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    if (!siteId) return res.status(400).json({ error: "site_context_required" });
    const ref = settingsRef(siteId, context.isSupabase);
    const current = (await ref.get()).data() || defaultSettings();
    const merged = cleanSettings({ ...current, ...req.body, seo: { ...current.seo, ...(req.body?.seo || {}) } });
    await ref.set({ ...merged, updatedAt: FieldValue.serverTimestamp(), updatedBy: context.uid });
    invalidatePublicConfig(siteId);
    await auditSite(context, siteId, "settings_update", "settings", { maintenanceMode: merged.maintenanceMode, seo: true });
    return res.json({ settings: merged });
  }));
  app.post("/cms/activity-points/season-reset", guard("admin", async (req, res, context) => {
    if (!context.siteId) return res.status(400).json({ error: "site_context_required" });
    if (req.supabaseIdentity) {
      if (!supabaseRustStatsSessionRead?.resetActivityPoints) return res.status(503).json({ error: "supabase_rust_stats_unavailable" });
      const result = await supabaseRustStatsSessionRead.resetActivityPoints({ actorUid: context.uid, siteId: context.siteId });
      return res.json({ ok: true, players: result.players });
    }
    const players = await db.collection("rustStatsPlayers").get();
    for (const player of players.docs) {
      const ref = player.ref;
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const old = Math.max(0, Number(snap.data()?.activityPoints) || 0);
        tx.set(ref, { activityPoints: 0, unrewardedPlaytimeSec: 0, activityPointsUpdatedAt: FieldValue.serverTimestamp() }, { merge: true });
        const log = ref.collection("pointsHistory").doc(crypto.randomUUID());
        tx.set(log, { id: log.id, uid: "steam_" + player.id, steamId64: player.id, type: "season_reset", amount: -old, reason: "Сезонный сброс поинтов", createdAt: FieldValue.serverTimestamp() });
      });
    }
    await auditSite(context, context.siteId, "activity_points_season_reset", "rustStatsPlayers", { players: players.size });
    return res.json({ ok: true, players: players.size });
  }));
  app.post("/cms/users/:uid/activity-points", guard("admin", async (req, res, context) => {
    if (!STEAM_UID.test(req.params.uid)) return res.status(400).json({ error: "invalid_user" });
    const id = req.params.uid.slice("steam_".length);
    const amount = Number(req.body?.amount);
    const reason = cleanReason(req.body?.reason);
    if (!Number.isSafeInteger(amount) || !amount || Math.abs(amount) > 1000000) return res.status(400).json({ error: "invalid_amount" });
    if (reason.length < 3) return res.status(400).json({ error: "reason_required" });
    if (req.supabaseIdentity) {
      if (!supabaseRustStatsSessionRead?.adjustActivityPoints) return res.status(503).json({ error: "supabase_rust_stats_unavailable" });
      try {
        const result = await supabaseRustStatsSessionRead.adjustActivityPoints({
          steamId64: id, amount, reason, actorUid: context.uid, siteId: context.siteId || "rusty-lub-online",
        });
        return res.json({ ok: true, activityPoints: result.activityPoints });
      } catch (error) {
        if (error?.message === "not_found") return res.status(404).json({ error: "not_found" });
        if (error?.message === "insufficient_activity_points") return res.status(409).json({ error: "insufficient_activity_points" });
        throw error;
      }
    }
    const user = await db.collection("users").doc(req.params.uid).get();
    if (!user.exists) return res.status(404).json({ error: "not_found" });
    const ref = db.collection("rustStatsPlayers").doc(id);
    let balance = 0;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref), old = Math.max(0, Number(snap.data()?.activityPoints) || 0);
      balance = old + amount;
      if (balance < 0) throw new Error("insufficient_activity_points");
      tx.set(ref, { steamId64: id, activityPoints: balance, activityPointsUpdatedAt: FieldValue.serverTimestamp() }, { merge: true });
      const log = ref.collection("pointsHistory").doc(crypto.randomUUID());
      tx.set(log, { id: log.id, uid: req.params.uid, steamId64: id, type: "admin_adjust", amount, reason, createdAt: FieldValue.serverTimestamp(), actor: context.uid });
    });
    await user.ref.set({ activityPoints: balance }, { merge: true });
    await auditSite(context, context.siteId || "rusty-lub-online", "activity_points_adjust", req.params.uid, { amount, reason, balance });
    return res.json({ ok: true, activityPoints: balance });
  }));

  app.post("/cms/settings/api-keys", guard("admin", async (req, res, context) => {
    const siteId = context.siteId;
    if (!siteId) return res.status(400).json({ error: "site_context_required" });
    const name = cleanText(req.body?.name || "", 80);
    if (!name) return res.status(400).json({ error: "key_name_required" });
    const token = "rl_" + crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    if (context.isSupabase) {
      const key = await cmsRead.createCmsApiKey({ siteId, name, prefix: token.slice(0, 10), tokenHash, createdBy: context.uid });
      await auditSite(context, siteId, "api_key_create", key.id, { name });
      return res.status(201).json({ id: key.id, token });
    }
    const ref = db.collection("cmsSites").doc(siteId).collection("apiKeys").doc(crypto.randomUUID());
    await ref.set({ name, prefix: token.slice(0, 10), tokenHash, createdAt: FieldValue.serverTimestamp(), createdBy: context.uid, revoked: false });
    await auditSite(context, siteId, "api_key_create", ref.id, { name });
    return res.status(201).json({ id: ref.id, token });
  }));
  app.delete("/cms/settings/api-keys/:keyId", guard("admin", async (req, res, context) => {
    const siteId = context.siteId;
    if (!siteId) return res.status(400).json({ error: "site_context_required" });
    const keyId = cleanText(req.params.keyId, 128);
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    if (context.isSupabase) {
      const revoked = await cmsRead.revokeCmsApiKey(siteId, keyId, context.uid);
      if (!revoked) return res.status(404).json({ error: "key_not_found" });
      await auditSite(context, siteId, "api_key_revoke", keyId);
      return res.json({ ok: true });
    }
    const ref = db.collection("cmsSites").doc(siteId).collection("apiKeys").doc(keyId);
    if (!(await ref.get()).exists) return res.status(404).json({ error: "key_not_found" });
    await ref.update({ revoked: true, revokedAt: FieldValue.serverTimestamp(), revokedBy: context.uid });
    await auditSite(context, siteId, "api_key_revoke", ref.id);
    return res.json({ ok: true });
  }));
  app.post("/cms/backup/export", guard("admin", async (_req, res, context) => {
    const siteId = context.siteId;
    if (!siteId) return res.status(400).json({ error: "site_context_required" });
    const [site, pages, settings] = await Promise.all([
      context.isSupabase ? cmsRead.getCmsSite(siteId) : db.collection("cmsSites").doc(siteId).get(),
      pageCollection(siteId, context.isSupabase).get(), settingsRef(siteId, context.isSupabase).get(),

    ]);
    const siteData = context.isSupabase ? (site || {}) : (site.data() || {});
    const backup = {
      schemaVersion: 1, exportedAt: new Date().toISOString(), site: { id: siteId, domain: siteData.domain || "" },
      settings: cleanSettings(settings.data() || defaultSettings()),
      pages: pages.docs.map((doc) => ({ id: doc.id, ...doc.data(), createdAt: iso(doc.data().createdAt), updatedAt: iso(doc.data().updatedAt) })),
    };
    await auditSite(context, siteId, "backup_export", siteId, { pages: backup.pages.length });
    return res.json({ backup });
  }));
  app.post("/cms/backup/restore", guard("admin", async (req, res, context) => {
    const siteId = context.siteId;
    if (!siteId) return res.status(400).json({ error: "site_context_required" });
    const backup = req.body?.backup;
    if (!backup || backup.schemaVersion !== 1 || !Array.isArray(backup.pages) || backup.pages.length > 500 || !backup.settings || typeof backup.settings !== "object") return res.status(400).json({ error: "invalid_backup_schema" });
    const validated = [];
    const slugs = new Set();
    for (const page of backup.pages) {
      const id = cleanText(page?.id || "", 128);
      const slug = pageSlug(page?.slug);
      const title = cleanText(page?.title || "", 160);
      const sections = pageSections(page?.sections || []);
      if (!id || !/^[A-Za-z0-9_-]+$/.test(id) || !slug || !title || !sections || !["draft", "published"].includes(page.status)) return res.status(400).json({ error: "invalid_backup_page" });
      if (slugs.has(slug)) return res.status(400).json({ error: "duplicate_backup_slug" });
      slugs.add(slug);
      validated.push({ id, slug, title, status: page.status, seo: pageSeo(page.seo), sections, order: Math.max(0, Number(page.order) || 0), updatedAt: FieldValue.serverTimestamp(), updatedBy: context.uid });
    }
    const settings = cleanSettings(backup.settings);
    const collection = pageCollection(siteId, context.isSupabase);
    const existing = await collection.get();
    for (const doc of existing.docs) {
      const revisions = await doc.ref.collection("versions").get();
      for (const revision of revisions.docs) await revision.ref.delete();
      await doc.ref.delete();
    }
    for (const page of validated) await collection.doc(page.id).set({ ...page, createdAt: FieldValue.serverTimestamp() });
    await settingsRef(siteId, context.isSupabase).set({ ...settings, updatedAt: FieldValue.serverTimestamp(), updatedBy: context.uid });
    await auditSite(context, siteId, "backup_restore", siteId, { pages: validated.length });
    return res.json({ ok: true, restoredPages: validated.length });
  }));

  async function resolvePublicSiteId(req) {
    let siteId = cleanText(req.query.siteId || "", 80);
    if (siteId) return siteId;
    let host = String(req.hostname || "").toLowerCase().replace(/:\d+$/, "");
    if (host.startsWith("www.")) host = host.slice(4);
    if (host === "rusty-lub.ru") host = "rusty-lub.online";
    if (supabaseCommerceRead) {
      const match = await supabaseCommerceRead.findCmsSiteByDomain(host);
      return match?.id || "";
    }
    const match = await db.collection("cmsSites").where("domain", "==", host).where("status", "==", "active").limit(1).get();
    return match.empty ? "" : match.docs[0].id;
  }

  app.get("/public/site-config", async (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
    const host = String(req.hostname || "").toLowerCase().replace(/^www\./, "");
    let siteId = "";
    try { siteId = await resolvePublicSiteId(req); } catch {}
    if (!siteId && ["rusty-lub.online", "rusty-lub.ru"].includes(host)) siteId = DEFAULT_SITE.id;
    if (!siteId) return res.status(404).json({ error: "site_not_found" });
    const fallbackSettings = cleanSettings(defaultSettings());
    const publicSettings = (value) => ({ seo: value.seo, public: value.public, maintenanceMode: value.maintenanceMode, maintenanceMessage: value.maintenanceMessage, activityPoints: value.activityPoints });
    const fallback = {
      site: { id: DEFAULT_SITE.id, domain: DEFAULT_SITE.domain, name: DEFAULT_SITE.name },
      settings: publicSettings(fallbackSettings), seo: fallbackSettings.seo, contacts: { email: fallbackSettings.public.contactEmail, discord: fallbackSettings.public.discordUrl, telegram: fallbackSettings.public.telegramUrl },
      server: fallbackSettings.public, wipeSchedule: { timezone: "Europe/Moscow", globalRule: "Первый четверг месяца", mapRule: "Третий четверг месяца", nextWipeAt: "2026-12-17T16:00:00.000Z", nextWipeKind: "map", hour: 19 },
      content: sanitizeSiteContent({}), pages: DEFAULT_PAGE_FALLBACK.filter((page) => page.status === "published"), wipes: [], activePromos: [],
      vipPlans: [{ id: "vip_queue_pass_10d", name: "VIP Queue Pass", durationDays: 10, priceRub: Number(status?.vipPriceRub) || null, enabled: status?.vipCheckout === true }, { id: "discord_boost", name: "Discord Boost", priceRub: 36, enabled: status?.discordBoostCheckout === true }],
    };
    const stateCacheKey = attachStateCache(req, res, siteId);
    const cachedPublic = publicConfigCache.get(siteId);
    if (cachedPublic && Date.now() - cachedPublic.at < 5 * 60_000) return res.json(cachedPublic.value);
    try {
      if (siteId === DEFAULT_SITE.id) await ensurePrimaryPages(siteId);
      const [siteSnapshot, settingsSnapshot, contentSnapshot, pagesSnapshot, promosSnapshot, wipesSnapshot] = await Promise.all([
        supabaseCommerceRead ? supabaseCommerceRead.getCmsSite(siteId) : db.collection("cmsSites").doc(siteId).get(),
        settingsRef(siteId).get(),
        supabaseCommerceRead ? supabaseCommerceRead.getSiteContent() : db.collection(CONTENT_DOC[0]).doc(CONTENT_DOC[1]).get(),
        pageCollection(siteId).orderBy("order", "asc").get(),
        supabaseCommerceEnabled && supabaseCommerceRead ? supabaseCommerceRead.listPromoCodes(siteId, { limit: 200 }) : db.collection("promoCodes").orderBy("createdAt", "desc").limit(200).get(),
        supabaseRustStatsRead ? supabaseRustStatsRead.listWipes({ limit: 30 }).then((result) => result.wipes) : wipeCollection.orderBy("startedAt", "desc").limit(100).get(),
      ]);
      const settings = cleanSettings(settingsSnapshot.data() || defaultSettings());
      const now = Date.now();
      const promoRows = Array.isArray(promosSnapshot) ? promosSnapshot : promosSnapshot.docs.map((doc) => ({ ...doc.data(), code: doc.id }));
      const activePromos = promoRows
        .filter((promo) => (promo.siteId || DEFAULT_SITE.id) === siteId && promo.active !== false && (!promo.expiresAt || Date.parse(promo.expiresAt) > now) && (!Number(promo.maxUses) || Number(promo.usedCount || 0) < Number(promo.maxUses)))
        .map((promo) => ({ code: promo.code, type: promo.type, value: promo.value, expiresAt: iso(promo.expiresAt) }));
      const wipeRows = Array.isArray(wipesSnapshot) ? wipesSnapshot : wipesSnapshot.docs.map((doc) => ({ wipeId: doc.id, kind: doc.data().kind || "map", label: doc.data().label || doc.id, startedAt: iso(doc.data().startedAt), siteId: doc.data().siteId }));
      const wipes = wipeRows.filter((wipe) => !wipe.siteId || wipe.siteId === siteId).map((wipe) => ({ wipeId: wipe.wipeId, kind: wipe.kind || "map", label: wipe.label || wipe.wipeId, startedAt: iso(wipe.startedAt) }));
      const pages = pagesSnapshot.docs.map(pageRow).filter((page) => page.status === "published").map((page) => ({
        ...page,
        sections: (page.sections || []).filter((section) => section.visible).map((section) => ({
          ...section, content: { ...section.content, image: safePublicUrl(section.content.image, true), buttonUrl: safePublicUrl(section.content.buttonUrl), items: (section.content.items || []).map((item) => ({ ...item, image: safePublicUrl(item.image, true) })), ...(section.type === "html" ? { html: sanitizePublicHtml(section.content.html || "") } : {}) },
        })),
      }));
      const siteData = supabaseCommerceRead ? (siteSnapshot || DEFAULT_SITE) : (siteSnapshot.exists ? siteSnapshot.data() : DEFAULT_SITE);
      const contentData = supabaseCommerceRead ? contentSnapshot : contentSnapshot.data();
      const payload = { ...fallback, site: { id: siteId, domain: siteData.domain || DEFAULT_SITE.domain, name: siteData.name || DEFAULT_SITE.name }, settings: publicSettings(settings), seo: settings.seo, contacts: { email: settings.public.contactEmail, discord: settings.public.discordUrl, telegram: settings.public.telegramUrl }, server: settings.public, content: sanitizeSiteContent(contentData), pages, wipes, activePromos };
      publicConfigCache.set(siteId, { value: payload, at: Date.now() });
      return res.json(payload);
    } catch (error) {
      console.warn("Public site config fallback:", error?.message || "unknown error");
      const memoryCached = publicConfigCache.get(siteId);
      if (memoryCached) return res.status(200).json({ ...memoryCached.value, quotaExceeded: true, stale: true });
      const cached = stateStore.get(stateCacheKey);
      if (cached) return res.status(200).json({ ...cached, quotaExceeded: true, stale: true });
      if (siteId === DEFAULT_SITE.id) return res.status(200).json({ ...fallback, quotaExceeded: true });
      return res.status(503).json({ error: "site_config_unavailable" });
    }
  });
  app.get("/public/site", async (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    const siteId = await resolvePublicSiteId(req);
    if (!siteId) return res.status(404).json({ error: "site_not_found" });
    const site = supabaseCommerceRead ? await supabaseCommerceRead.getCmsSite(siteId) : await db.collection("cmsSites").doc(siteId).get().then((snapshot) => snapshot.exists ? snapshot.data() : null);
    if (!site || site.status !== "active") return res.status(404).json({ error: "site_not_found" });
    const settings = cleanSettings((await settingsRef(siteId).get()).data() || defaultSettings());
    return res.json({ site: { id: siteId, domain: site.domain }, settings: { seo: settings.seo, maintenanceMode: settings.maintenanceMode, maintenanceMessage: settings.maintenanceMessage } });
  });

  // Public, read-only CMS delivery. Domain is resolved from the request Host.
  app.get("/public/pages/:slug", async (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    const siteId = await resolvePublicSiteId(req);
    if (!siteId) return res.status(404).json({ error: "site_not_found" });
    const site = supabaseCommerceRead ? await supabaseCommerceRead.getCmsSite(siteId) : await db.collection("cmsSites").doc(siteId).get().then((snapshot) => snapshot.exists ? snapshot.data() : null);
    if (!site || site.status !== "active") return res.status(404).json({ error: "site_not_found" });
    await ensurePrimaryPages(siteId);
    const requestedSlug = decodeURIComponent(req.params.slug);
    const slug = requestedSlug === "home" ? "/" : pageSlug(requestedSlug);
    const match = await pageCollection(siteId).where("slug", "==", slug).where("status", "==", "published").limit(1).get();
    if (match.empty) return res.status(404).json({ error: "published_page_not_found" });
    const settings = cleanSettings((await settingsRef(siteId).get()).data() || defaultSettings());
    const page = pageRow(match.docs[0]);
    page.sections = page.sections.filter((section) => section.visible).map((section) => ({ ...section, content: { ...section.content, image: safePublicUrl(section.content.image, true), buttonUrl: safePublicUrl(section.content.buttonUrl), items: (section.content.items || []).map((item) => ({ ...item, image: safePublicUrl(item.image, true) })), ...(section.type === "html" ? { html: sanitizePublicHtml(section.content.html || "") } : {}) } }));
    return res.json({ page, settings: { maintenanceMode: settings.maintenanceMode, maintenanceMessage: settings.maintenanceMessage, seo: settings.seo } });
  });

  const contextSiteFilter = (value) => cleanText(value || "", 80);


  app.get("/cms/private-logs/online", privateGuard(async (_req, res, context) => {
    const sinceMs = Date.now() - 5 * 60 * 1000;
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    const rows = context.isSupabase
      ? await cmsRead.listPrivateAccess(context.siteId, { limit: 2000 })
      : (await db.collection("cmsSites").doc(context.siteId)
        .collection("privateAccessLogs").where("lastSeenAt", ">", Timestamp.fromMillis(sinceMs - 1))
        .orderBy("lastSeenAt", "desc").limit(1000).get()).docs.map((doc) => ({ id: doc.id, ...doc.data(), createdAt: iso(doc.data().createdAt), lastSeenAt: iso(doc.data().lastSeenAt) }));
    const sessions = new Map();
    for (const row of rows.filter((entry) => Date.parse(entry.lastSeenAt || "") >= sinceMs)) {
      const previous = sessions.get(row.sessionHash);
      if (!previous || new Date(row.lastSeenAt || 0) > new Date(previous.lastSeenAt || 0)) sessions.set(row.sessionHash, row);
    }
    const visitors = [...sessions.values()].sort((a, b) => new Date(b.lastSeenAt || 0) - new Date(a.lastSeenAt || 0));
    return res.json({ visitors, total: visitors.length, windowMinutes: 5 });
  }));

  app.get("/cms/private-logs", privateGuard(async (req, res, context) => {
    const page = Math.max(1, Math.min(10000, Number.parseInt(String(req.query.page || "1"), 10) || 1));
    const limit = Math.max(1, Math.min(100, Number.parseInt(String(req.query.limit || "50"), 10) || 50));
    if (context.isSupabase && !cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
    const rows = context.isSupabase
      ? await cmsRead.listPrivateAccess(context.siteId, { limit: 2000 })
      : (await db.collection("cmsSites").doc(context.siteId)
        .collection("privateAccessLogs").orderBy("lastSeenAt", "desc").limit(2000).get()).docs.map((doc) => ({ id: doc.id, ...doc.data(), createdAt: iso(doc.data().createdAt), lastSeenAt: iso(doc.data().lastSeenAt) }));
    const byIp = new Map();
    for (const row of rows) {
      if (!row.ip || !row.steamId64) continue;
      const ids = byIp.get(row.ip) || new Set();
      ids.add(row.steamId64);
      byIp.set(row.ip, ids);
    }
    const q = String(req.query.q || "").trim().toLowerCase().slice(0, 120);
    const ipFilter = String(req.query.ip || "").trim();
    const steamFilter = String(req.query.steamId64 || "").trim();
    const nicknameFilter = String(req.query.nickname || "").trim().toLowerCase();
    const pathFilter = String(req.query.path || "").trim().toLowerCase();
    const onlyMatches = req.query.onlyMatches === "true";
    const restrictedOnly = req.query.restrictedOnly === "true";
    const statusCodeFilter = [403, 404].includes(Number(req.query.statusCode)) ? Number(req.query.statusCode) : null;
    const filtered = rows.map((row) => ({
      ...row,
      matchingSteamIds: [...(byIp.get(row.ip) || [])],
      ipMatchCount: (byIp.get(row.ip) || new Set()).size,
    })).filter((row) =>
      (!ipFilter || row.ip === ipFilter) &&
      (!steamFilter || row.steamId64 === steamFilter) &&
      (!nicknameFilter || String(row.nickname || "").toLowerCase().includes(nicknameFilter)) &&
      (!pathFilter || String(row.path || "").toLowerCase().includes(pathFilter)) &&
      (!onlyMatches || row.ipMatchCount > 1) &&
      (!restrictedOnly || row.restrictedAttempt === true) &&
      (!statusCodeFilter || Number(row.statusCode) === statusCodeFilter) &&
      (!q || [row.ip, row.steamId64, row.nickname, row.path].some((value) => String(value || "").toLowerCase().includes(q)))
    );
    const start = (page - 1) * limit;
    return res.json({ entries: filtered.slice(start, start + limit), total: filtered.length, page, limit, hasMore: start + limit < filtered.length });
  }));

  app.post("/cms/security/block-ip", privateGuard(async (req, res, context) => {
    const ip = String(req.body?.ip || "").trim().toLowerCase();
    if (!net.isIP(ip)) return res.status(400).json({ error: "invalid_ip" });
    const reason = cleanText(req.body?.reason || "Blocked from private access monitor", 200);
    if (context.isSupabase) {
      if (!cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      await cmsRead.setIpBlocked(ip, true, context.uid, reason);
    } else await db.collection("securityBlockedIps").doc(ip).set({
      ip, active: true, reason, blockedBy: context.uid,
      blockedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    setBlockedIpCache(ip, true);
    await audit(context, "security_block_ip", ip, { reason });
    return res.status(201).json({ ok: true, ip, active: true });
  }));

  app.delete("/cms/security/block-ip/:ip", privateGuard(async (req, res, context) => {
    const ip = String(req.params.ip || "").trim().toLowerCase();
    if (!net.isIP(ip)) return res.status(400).json({ error: "invalid_ip" });
    if (context.isSupabase) {
      if (!cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      await cmsRead.setIpBlocked(ip, false, context.uid);
    } else await db.collection("securityBlockedIps").doc(ip).delete();
    setBlockedIpCache(ip, false);
    await audit(context, "security_unblock_ip", ip);
    return res.json({ ok: true, ip, active: false });
  }));

  app.get("/cms/audit", guard("admin", async (req, res, context) => {
    const siteId = context.siteId || contextSiteFilter(req.query.siteId) || DEFAULT_SITE.id;
    if (context.isSupabase) {
      if (!cmsRead) return res.status(503).json({ error: "supabase_commerce_unavailable" });
      const actor = cleanText(req.query.actor || "", 128);
      const entries = await cmsRead.listAdminAudit({
        siteId,
        action: req.query.action ? cleanText(req.query.action, 80) : null,
        actor: actor || null,
        limit: 500,
      });
      const sessionEntries = listRecentAccess(siteId, 1000).filter((row) => row.path === "/cms/me" && configuredOwnerIds.has(row.steamId64)).map((row) => ({
        id: "session-" + row.id, actor: row.uid || "steam_" + row.steamId64, role: "owner", action: "admin_session", target: "/admin-v2",
        details: { ip: row.ip, browser: row.browser, os: row.os }, at: row.lastSeenAt, siteId,
      }));
      return res.json({ entries: [...entries, ...sessionEntries].sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0)).slice(0, 200) });
    }
    let query = db.collection("adminAudit").orderBy("at", "desc");
    if (req.query.action) query = query.where("action", "==", cleanText(req.query.action, 80));
    const snapshot = await query.limit(500).get();
    const actor = cleanText(req.query.actor || "", 128);
    const storedEntries = snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id, at: iso(doc.data().at) }));
    const sessionEntries = listRecentAccess(siteId, 1000).filter((row) => row.path === "/cms/me" && configuredOwnerIds.has(row.steamId64)).map((row) => ({
      id: "session-" + row.id, actor: row.uid || "steam_" + row.steamId64, role: "owner", action: "admin_session", target: "/admin-v2",
      details: { ip: row.ip, browser: row.browser, os: row.os }, at: row.lastSeenAt, siteId,
    }));
    const entries = [...storedEntries, ...sessionEntries].filter((entry) => (entry.siteId === siteId || (!entry.siteId && siteId === DEFAULT_SITE.id)) && (!actor || entry.actor === actor))
      .sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0)).slice(0, 200);
    return res.json({ entries });
  }));
}

export { getActiveBan };
