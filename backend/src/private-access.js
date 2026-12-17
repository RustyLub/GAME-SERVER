import crypto from "node:crypto";
import net from "node:net";

const BOT_PATTERN = /bot|crawler|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegrambot|discordbot|uptimerobot|monitoring|headlesschrome/i;
const ipValid = (value) => typeof value === "string" && net.isIP(value.trim().replace(/^::ffff:/i, "")) !== 0;
const cleanIp = (value) => {
  const candidate = String(value || "").trim().replace(/^::ffff:/i, "");
  return ipValid(candidate) ? candidate.toLowerCase() : "";
};

export function visitorIp(req) {
  const cfIp = cleanIp(req.headers["cf-connecting-ip"]);
  if (cfIp && req.headers["cf-ray"]) return cfIp;
  // Render is the trusted reverse proxy (app.set("trust proxy", 1)).
  // Prefer the first forwarded address, then X-Real-IP, then Express' resolved address.
  const forwardedIp = cleanIp(String(req.headers["x-forwarded-for"] || "").split(",")[0]);
  if (forwardedIp) return forwardedIp;
  const realIp = cleanIp(req.headers["x-real-ip"]);
  if (realIp) return realIp;
  return cleanIp(req.ip) || cleanIp(req.socket?.remoteAddress);
}

function parseAgent(ua = "") {
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" :
    /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /OPR\//.test(ua) ? "Opera" : "Other";
  const os = /Windows NT/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" :
    /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Other";
  const device = /iPad|Tablet/.test(ua) ? "Tablet" : /Mobile|iPhone|Android/.test(ua) ? "Mobile" : "Desktop";
  return { browser, os, device };
}

function safePath(value) {
  const raw = String(value || "/").slice(0, 1000);
  try {
    const url = new URL(raw, "https://rusty-lub.online");
    return (url.pathname || "/").slice(0, 500);
  } catch { return "/"; }
}

function referrerPath(value) {
  if (!value) return "";
  try {
    const url = new URL(String(value));
    return (url.origin + url.pathname).slice(0, 500);
  } catch { return ""; }
}

export function createPrivateAccessTools({ db, FieldValue, Timestamp, secret, authenticatedSteamUid, supabaseCommerceRead = null, supabaseAuth = null }) {
  const hash = (value) => crypto.createHmac("sha256", secret).update(String(value)).digest("hex");
  const BLOCKED_IP_CACHE_TTL_MS = 8 * 60 * 1000;
  const blockedIpCache = new Map();
  const recentAccess = new Map();
  const pendingAccess = new Map();
  const listRecent = (siteId, limit = 2000) => [...recentAccess.values()].filter((row) => !siteId || row.siteId === siteId).sort((a, b) => Date.parse(b.lastSeenAt || 0) - Date.parse(a.lastSeenAt || 0)).slice(0, Math.max(1, Math.min(5000, limit)));
  const flushPendingAccess = async () => {
    for (const [id, pending] of pendingAccess) {
      try { await db.collection("cmsSites").doc(pending.siteId).collection("privateAccessLogs").doc(id).set(pending.data, { merge: true }); pendingAccess.delete(id); }
      catch { break; }
    }
  };
  const pendingAccessTimer = setInterval(() => { void flushPendingAccess(); }, 60_000);
  pendingAccessTimer.unref?.();
  const rememberBlockedIp = (ip, blocked) => {
    if (blockedIpCache.size > 5000) {
      for (const [key, value] of blockedIpCache) {
        if (value.expiresAt <= Date.now()) blockedIpCache.delete(key);
        if (blockedIpCache.size <= 4000) break;
      }
    }
    blockedIpCache.set(ip, { blocked, expiresAt: Date.now() + BLOCKED_IP_CACHE_TTL_MS });
  };
  const setBlockedIpCache = (value, blocked) => {
    const ip = cleanIp(value);
    if (ip) rememberBlockedIp(ip, blocked === true);
  };
  const rejectBlockedIp = async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    await record(req, { statusCode: 403 }).catch(() => {});
    return res.status(403).json({ error: "ip_blocked" });
  };

  async function resolveSiteId(req) {
    const requestedSiteId = String(req.headers["x-site-id"] || "").trim();
    if (/^[a-z0-9-]{3,80}$/.test(requestedSiteId)) return requestedSiteId;
    const origin = String(req.headers.origin || req.headers.referer || "");
    let hostname = "";
    try { hostname = new URL(origin).hostname.toLowerCase().replace(/^www\./, ""); } catch {}
    if (hostname === "rusty-lub.ru") hostname = "rusty-lub.online";
    if (!hostname || hostname.endsWith(".onrender.com")) hostname = "rusty-lub.online";
    try {
      if (supabaseCommerceRead) {
        const match = await supabaseCommerceRead.findCmsSiteByDomain(hostname);
        return match?.id || "rusty-lub-online";
      }
      const match = await db.collection("cmsSites").where("domain", "==", hostname).where("status", "==", "active").limit(1).get();
      return match.empty ? "rusty-lub-online" : match.docs[0].id;
    } catch { return "rusty-lub-online"; }
  }

  async function record(req, extra = {}) {
    const ua = String(req.headers["user-agent"] || "").slice(0, 500);
    if (BOT_PATTERN.test(ua)) return null;
    const ip = visitorIp(req);
    if (!ip) return null;
    const suppliedSession = String(req.headers["x-visitor-session"] || req.body?.visitorSessionId || "").trim();
    const sessionHash = suppliedSession.length >= 20 && suppliedSession.length <= 128
      ? hash("visitor:" + suppliedSession) : hash("ip-session:" + ip);
    let uid = null;
    try { uid = await authenticatedSteamUid(req); } catch {}
    const siteId = extra.siteId || await resolveSiteId(req);
    const path = safePath(extra.path || req.originalUrl || req.url);
    const statusCode = Number(extra.statusCode || 0);
    const restrictedAttempt = [403, 404].includes(statusCode) &&
      /(^|\/)(admin|admin-v2|cms|account|private|dashboard)(\/|$)/i.test(path);
    const agent = parseAgent(ua);
    let profile = {};
    if (uid) {
      try {
        if (req.supabaseIdentity && supabaseAuth) profile = await supabaseAuth.getAppUserProfile(req.supabaseIdentity.id) || {};
        else {
          const user = await db.collection("users").doc(uid).get();
          profile = user.data() || {};
        }
      } catch { profile = {}; }
    }
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const docId = hash(siteId + "|" + ip + "|" + sessionHash + "|" + path);
    const ref = supabaseCommerceRead ? null : db.collection("cmsSites").doc(siteId).collection("privateAccessLogs").doc(docId);
    let existingData = {};
    try {
      if (supabaseCommerceRead) existingData = await supabaseCommerceRead.getPrivateAccess(siteId, docId) || {};
      else { const existing = await ref.get(); existingData = existing.data() || {}; }
    } catch {}
    const existingCreatedMs = Date.parse(existingData.createdAt || "") || existingData.createdAt?.toMillis?.() || now;
    const lastSeenMs = Date.parse(existingData.lastSeenAt || "") || existingData.lastSeenAt?.toMillis?.() || 0;
    const data = {
      siteId, ip,
      country: String(req.headers["cf-ipcountry"] || "").slice(0, 8) || null,
      cfRay: String(req.headers["cf-ray"] || "").slice(0, 100) || null,
      colo: /-([A-Z]{3})$/.exec(String(req.headers["cf-ray"] || ""))?.[1] || null,
      asn: String(req.headers["cf-asn"] || "").slice(0, 40) || null,
      provider: String(req.headers["cf-asn"] || (req.headers["cf-ray"] ? "Cloudflare" : "" )).slice(0, 80) || null,
      uid: uid || null,
      steamId64: profile.steamId64 || (uid ? uid.slice(6) : null),
      nickname: profile.displayName || (uid ? "Steam Player" : "Гость"),
      sessionHash, path,
      referrer: extra.referrer !== undefined ? referrerPath(extra.referrer) : referrerPath(req.headers.referer),
      device: extra.device || agent.device,
      os: extra.os || agent.os,
      browser: extra.browser || agent.browser,
      screen: String(extra.screen || req.headers["x-visitor-screen"] || "").slice(0, 40) || null,
      statusCode: statusCode || null,
      restrictedAttempt,
      userAgent: ua,
      lastSeenAt: supabaseCommerceRead ? nowIso : Timestamp.fromMillis(now),
      expiresAt: supabaseCommerceRead ? new Date(existingCreatedMs + 30 * 24 * 60 * 60 * 1000).toISOString() : Timestamp.fromMillis(existingCreatedMs + 30 * 24 * 60 * 60 * 1000),
      ...(!existingData.createdAt ? { createdAt: supabaseCommerceRead ? nowIso : Timestamp.fromMillis(now), hits: 0 } : {}),
    };
    const isRecentDuplicate = Boolean(existingData.createdAt) && now - lastSeenMs < 20_000;
    recentAccess.set(docId, { id: docId, ...data, createdAt: new Date(existingCreatedMs).toISOString(), lastSeenAt: nowIso, hits: Number(existingData.hits || 0) + (isRecentDuplicate ? 0 : 1) });
    if (recentAccess.size > 5000) recentAccess.delete(recentAccess.keys().next().value);
    if (supabaseCommerceRead) {
      await supabaseCommerceRead.upsertPrivateAccess(siteId, docId, data, { incrementHits: !isRecentDuplicate });
    } else {
      const writeData = { ...data, ...(isRecentDuplicate ? {} : { hits: FieldValue.increment(1) }) };
      try { await ref.set(writeData, { merge: true }); }
      catch (error) {
        pendingAccess.set(docId, { siteId, data: writeData });
        if (pendingAccess.size > 1000) pendingAccess.delete(pendingAccess.keys().next().value);
        throw error;
      }
    }

    if (uid) {
      const userSecurity = supabaseCommerceRead
        ? await supabaseCommerceRead.getUserPrivateSecurity(uid)
        : (await db.collection("users").doc(uid).collection("privateSecurity").doc("access").get()).data() || {};
      const knownIps = Array.isArray(userSecurity.knownIps) ? userSecurity.knownIps : [];
      const known = knownIps.find((entry) => entry?.ip === ip);
      const knownLastAt = Date.parse(known?.lastAt || "") || known?.lastAt?.toMillis?.() || Number(known?.lastAt) || 0;
      if (known && now - knownLastAt < 30 * 60 * 1000) return { siteId, ip, sessionHash, path, uid, restrictedAttempt };
      const next = [{
        ip, firstAt: known?.firstAt || (supabaseCommerceRead ? nowIso : Timestamp.fromMillis(now)),
        lastAt: supabaseCommerceRead ? nowIso : Timestamp.fromMillis(now), count: Number(known?.count || 0) + 1,
      }, ...knownIps.filter((entry) => entry?.ip !== ip)].slice(0, 20);
      if (supabaseCommerceRead) await supabaseCommerceRead.saveUserPrivateSecurity(uid, { ...userSecurity, knownIps: next });
      else await db.collection("users").doc(uid).collection("privateSecurity").doc("access").set({ knownIps: next }, { merge: true });
    }
    return { siteId, ip, sessionHash, path, uid, restrictedAttempt };
  }

  async function blockMiddleware(req, res, next) {
    if (req.method === "OPTIONS" || req.path === "/health" || (req.method === "DELETE" && req.path.startsWith("/cms/security/block-ip/"))) return next();
    const ip = visitorIp(req);
    if (!ip) return next();
    const cached = blockedIpCache.get(ip);
    if (cached && cached.expiresAt > Date.now()) {
      if (cached.blocked) return rejectBlockedIp(req, res);
      return next();
    }
    try {
      const blocked = supabaseCommerceRead
        ? await supabaseCommerceRead.isIpBlocked(ip)
        : await db.collection("securityBlockedIps").doc(ip).get().then((snapshot) => snapshot.exists && snapshot.data()?.active !== false);
      rememberBlockedIp(ip, blocked);
      if (blocked) return rejectBlockedIp(req, res);
    } catch (error) {
      console.error("IP block lookup failed; continuing with the last known decision:", error?.message || "unknown error");
      // A stale positive decision remains protective; an unknown decision fails
      // open so Firestore quota exhaustion cannot take down the whole website.
      if (cached?.blocked) return rejectBlockedIp(req, res);
    }
    return next();
  }

  function trackingMiddleware(req, res, next) {
    if (["OPTIONS", "HEAD"].includes(req.method) || req.path === "/health" || req.path === "/public/track" || (req.method === "GET" && req.path !== "/cms/me")) return next();
    res.on("finish", () => {
      record(req, { statusCode: res.statusCode }).catch((error) =>
        console.error("Private access log failed:", error?.message || "unknown error"));
    });
    next();
  }

  return { record, listRecent, blockMiddleware, trackingMiddleware, setBlockedIpCache };
}
