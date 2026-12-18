import crypto from "node:crypto";
import dgram from "node:dgram";
import { appendFileSync, readFileSync } from "node:fs";
import express from "express";
import { OAuth2Client } from "google-auth-library";
import { isExpectedSchedulerIdentity, normalizeCloudRunAudience } from "./scheduler-auth.js";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { verifyFirebaseIdToken } from "./auth-security.js";
import { getAuth } from "firebase-admin/auth";
import { FieldPath, FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import { buildPlategaCreateRequest, constantTimeEqual, isFullyRefunded, paymentEventKey, validatePlategaTransaction, isSafePlategaRedirect, isCheckoutLockActive, isValidVipRuntimeConfig, calculateVipPeriod, restoreVipPeriod } from "./payments.js";
import { createCachedServerStatusReader } from "./server-status.js";
import { readPlayerStats, readPlayerRank, emptyPlayerStats } from "./my-stats.js";
import { cleanPlayerStats } from "./stat-keys.js";
import { calculateActivityReward, serializeActivityLeaderboard } from "./activity-points.js";
import { clientIp, createFirestoreRateLimiter, createRateLimiter, normalizePromoCode, promoPrice, promoProblem, sanitizeSiteContent } from "./admin-tools.js";
import { ensurePublicId, getActiveBan, recordAccess } from "./user-registry.js";
import { registerAdminRoutes } from "./admin-routes.js";
import { validateInputMiddleware } from "./input-validation.js";
import { createWebRconClient } from "./web-rcon-client.js";
import { createWebRconEventStream } from "./web-rcon-events.js";
import { createPrivateAccessTools } from "./private-access.js";
import { purgeExpiredPrivateAccessLogs } from "./private-access-cleanup.js";
import { persistCreatedVipOrder } from "./payment-order.js";
import { createCarbonVipBridge, createStaleSafeSnapshotCache, isValidCarbonAck } from "./carbon-vip.js";
import { createSupabaseCarbonVipBridge } from "./supabase-carbon-vip.js";
import { createSupabasePaymentsAdapter } from "./supabase-payments.js";
import { createSupabaseDiscordBoostsAdapter } from "./supabase-discord-boosts.js";
import { createSupabaseAdminOrdersAdapter } from "./supabase-admin-orders.js";
import { createSupabaseSupportChatsAdapter } from "./supabase-support-chats.js";
import { parseFrontendOrigins, resolveFrontendOrigin, resolveDiscordFrontendOrigin } from "./frontend-origin.js";
import { createDiscordBoostOrder, getDiscordBoostOrder, getDiscordBoostStock, extractHoldBoostOrder, validateDiscordBoostAmount, normalizeDiscordInvite, getDiscordInviteDetails } from "./holdboost.js";
import { createUserActivityLog, createSupabaseUserActivityLogAdapter } from "./user-activity-log.js";
import { createUserDirectory } from "./user-directory.js";
import { createSupabaseSteamOAuthStorage, registerSteamOAuthBridge } from "./steam-oauth-bridge.js";
import { ensureSupabaseSteamProvider } from "./supabase-steam-provider.js";
import { createSupabaseAuthAdapter, isSupabaseAccessToken } from "./supabase-auth.js";
import { createSupabaseRustStatsAdapter } from "./supabase-rust-stats.js";
import { createSupabaseRustStatsReadAdapter } from "./supabase-rust-stats-read.js";
import { createSupabaseCommerceReadAdapter } from "./supabase-commerce-read.js";
import { createSupabaseRateLimiter } from "./supabase-rate-limit.js";
import { createSupabaseClansAdapter, registerClansRoutes } from "./supabase-clans.js";
import { createSupabaseNotificationsAdapter } from "./supabase-notifications.js";

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("Missing required environment variable: " + name);
  return value;
}

function configuredOrigin(name) {
  const value = requiredEnv(name);
  const parsed = new URL(value);
  if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error(name + " must be an origin without a path, query, or credentials.");
  }
  if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:") {
    throw new Error(name + " must use HTTPS in production.");
  }
  return parsed.origin;
}

const PORT = Number(process.env.PORT || 8080);
const FRONTEND_ORIGIN = configuredOrigin("FRONTEND_ORIGIN");
const FRONTEND_ORIGINS = parseFrontendOrigins(FRONTEND_ORIGIN, process.env.FRONTEND_ORIGINS || "https://rusty-lub.ru");
function requestFrontendOrigin(req) {
  return resolveFrontendOrigin(req.headers.origin, FRONTEND_ORIGINS);
}
// Render sets RENDER_EXTERNAL_URL itself, so the public address needs no manual setup there.
if (!process.env.BACKEND_PUBLIC_URL?.trim() && process.env.RENDER_EXTERNAL_URL) process.env.BACKEND_PUBLIC_URL = process.env.RENDER_EXTERNAL_URL;
const BACKEND_PUBLIC_URL = configuredOrigin("BACKEND_PUBLIC_URL");
const CLOUD_RUN_SERVICE_URL = process.env.CLOUD_RUN_SERVICE_URL?.trim()
  ? normalizeCloudRunAudience(process.env.CLOUD_RUN_SERVICE_URL)
  : BACKEND_PUBLIC_URL;
const FIREBASE_PROJECT_ID = requiredEnv("FIREBASE_PROJECT_ID");
const STEAM_API_KEY = process.env.STEAM_API_KEY?.trim() || "";
const OWNER_STEAM_ID64 = "76561199180387602";
const isOwnerUid = (uid) => uid === "steam_" + OWNER_STEAM_ID64;
// The new Supabase database has one owner: the primary Steam account only.
const CMS_OWNER_IDS = new Set([OWNER_STEAM_ID64]);
const userActivityLog = createUserActivityLog();
const userDirectory = createUserDirectory();
let supabaseUserActivityLog = null;
const recordUserEvent = (event) => {
  const entry = userActivityLog.record(event);
  if (supabaseUserActivityLog) {
    void supabaseUserActivityLog.record(entry || event).catch((error) =>
      console.error("Supabase user activity log write failed:", error?.message || "unknown error"));
  }
  return entry;
};

const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID?.trim() || "";
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET?.trim() || "";
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN?.trim() || "";
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID?.trim() || "";
const DISCORD_REDIRECT_URI = process.env.DISCORD_REDIRECT_URI?.trim() || (BACKEND_PUBLIC_URL + "/auth/discord/callback");
const CMS_WEBHOOK_SITE_ID = process.env.CMS_WEBHOOK_SITE_ID?.trim() || "rusty-lub-online";
const IP_HASH_SECRET = process.env.IP_HASH_SECRET?.trim() || "";
const MULTI_ACCOUNT_WINDOW_MS = 180 * 24 * 60 * 60 * 1000;
const MULTI_ACCOUNT_ALERT_THRESHOLD = 3;
const DISCORD_STATE_COOKIE = "rustylub_discord_state";
const RCON_HOST = process.env.RCON_HOST?.trim() || "";
const RCON_PORT = Number(process.env.RCON_PORT || 0);
const RUST_QUERY_PORT = Number(process.env.RUST_QUERY_PORT || (RCON_PORT > 1 ? RCON_PORT - 1 : 0));
const RCON_PROTOCOL = process.env.RCON_PROTOCOL?.trim() || "ws";
const RCON_PASSWORD = process.env.RCON_PASSWORD || "";
const RCON_MUTE_COMMAND_TEMPLATE = process.env.RCON_MUTE_COMMAND_TEMPLATE?.trim() || "mute {steamId64}";
const RCON_UNMUTE_COMMAND_TEMPLATE = process.env.RCON_UNMUTE_COMMAND_TEMPLATE?.trim() || "unmute {steamId64}";
const RUST_F7_SERVER_TOKEN = process.env.RUST_F7_SERVER_TOKEN?.trim() || "";
if (RUST_F7_SERVER_TOKEN && RUST_F7_SERVER_TOKEN.length < 32) throw new Error("RUST_F7_SERVER_TOKEN must contain at least 32 characters.");
const PLATEGA_API_BASE = process.env.PLATEGA_API_BASE?.trim() || "https://api.eu.payplatform.cc";
const PLATEGA_MERCHANT_ID = process.env.PLATEGA_MERCHANT_ID?.trim() || "";
const PLATEGA_SECRET = process.env.PLATEGA_SECRET || "";
const VIP_PRICE_RUB = Number(process.env.VIP_PRICE_RUB || 0);
const VIP_SALE_PRICE_RUB = 150;
const VIP_SALE_END_AT = Date.parse("2027-02-01T00:00:00+03:00");
const VIP_SALE_DURATION_DAYS = 14;
const getVipDurationDays = () => Date.now() < VIP_SALE_END_AT ? VIP_SALE_DURATION_DAYS : 10;
const getVipDurationMs = () => getVipDurationDays() * 86400000;
const getVipDurationDaysForOrder = (order) => {
  const createdAt = Date.parse(order?.createdAt || "");
  return Number.isFinite(createdAt) && createdAt < VIP_SALE_END_AT ? VIP_SALE_DURATION_DAYS : 10;
};
const getVipPriceRub = () => Number.isInteger(VIP_PRICE_RUB) && VIP_PRICE_RUB > 0
  ? (Date.now() < VIP_SALE_END_AT ? Math.min(VIP_PRICE_RUB, VIP_SALE_PRICE_RUB) : VIP_PRICE_RUB)
  : 0;
const DISCORD_BOOST_PRICE_RUB = 36;
const HOLDBOOST_API_KEY = process.env.HOLDBOOST_API_KEY?.trim() || "";
const PLATEGA_PAYMENT_METHOD = Number(process.env.PLATEGA_PAYMENT_METHOD || 2);
const VIP_SCHEDULER_SERVICE_ACCOUNT = process.env.VIP_SCHEDULER_SERVICE_ACCOUNT?.trim() || "";
const CARBON_SYNC_SECRET = process.env.CARBON_SYNC_SECRET || "";
const LEGAL_DETAILS_COMPLETE = process.env.LEGAL_DETAILS_COMPLETE === "true";
const VIP_TERMS_VERSION = "store-terms-2026-12-16-v1";
const googleAuthClient = new OAuth2Client();


// Use the mounted service-account JSON key for local token signing.
// This avoids remote IAM Credentials API signing on Render.
const firebaseCredentialPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
if (process.env.NODE_ENV === "production" && !firebaseCredentialPath) {
  throw new Error("Production requires GOOGLE_APPLICATION_CREDENTIALS pointing to the Firebase service-account JSON file.");
}
const firebaseServiceAccount = firebaseCredentialPath
  ? JSON.parse(readFileSync(firebaseCredentialPath, "utf8"))
  : null;
// Prefer a dedicated secret; otherwise derive the HMAC key from the mounted
// service-account private key. It stays stable across service restarts and is
// never sent to Firestore or to the browser.
const RATE_LIMIT_HASH_SECRET = process.env.RATE_LIMIT_HASH_SECRET?.trim() ||
  firebaseServiceAccount?.private_key ||
  (process.env.NODE_ENV === "production" ? "" : FIREBASE_PROJECT_ID + "-local-test-only-rate-limit-key");
if (RATE_LIMIT_HASH_SECRET.length < 32) {
  throw new Error("A stable 32-character rate-limit HMAC secret is required.");
}

if (!getApps().length) {
  const firebaseCredential = firebaseServiceAccount
    ? cert(firebaseServiceAccount)
    : applicationDefault();
  initializeApp({
    credential: firebaseCredential,
    projectId: FIREBASE_PROJECT_ID,
  });
}

const auth = getAuth();
const db = getFirestore("ai-studio-rustylub-2e66bd8d-85dd-4eba-bb83-f354ddc97d59");
const SUPABASE_URL = process.env.SUPABASE_URL?.trim() || "";
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || "";
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
const SUPABASE_STEAM_CLIENT_ID = process.env.SUPABASE_STEAM_CLIENT_ID?.trim() ||
  (SUPABASE_SECRET_KEY ? "rustylub-steam-" + crypto.createHmac("sha256", SUPABASE_SECRET_KEY).update("steam-oauth-client-id").digest("hex").slice(0, 24) : "");
const SUPABASE_STEAM_CLIENT_SECRET = process.env.SUPABASE_STEAM_CLIENT_SECRET ||
  (SUPABASE_SECRET_KEY ? crypto.createHmac("sha256", SUPABASE_SECRET_KEY).update("steam-oauth-client-secret").digest("hex") : "");
const SUPABASE_STEAM_REDIRECT_URI = process.env.SUPABASE_STEAM_REDIRECT_URI?.trim() || "";
const supabaseAuth = SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY && SUPABASE_SECRET_KEY
  ? createSupabaseAuthAdapter({
    projectUrl: SUPABASE_URL,
    publishableKey: SUPABASE_PUBLISHABLE_KEY,
    secretKey: SUPABASE_SECRET_KEY,
    ownerSteamIds: [...CMS_OWNER_IDS],
    registrationIpHashSecret: IP_HASH_SECRET,
  })
  : null;
supabaseUserActivityLog = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabaseUserActivityLogAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseRustStats = SUPABASE_URL && SUPABASE_SECRET_KEY && process.env.SUPABASE_RUST_STATS_ENABLED === "true"
  ? createSupabaseRustStatsAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseRustStatsSessionWrite = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabaseRustStatsAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseRustStatsRead = SUPABASE_URL && SUPABASE_SECRET_KEY && process.env.SUPABASE_RUST_STATS_READ_ENABLED === "true"
  ? createSupabaseRustStatsReadAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseRustStatsSessionRead = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabaseRustStatsReadAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseAdminData = SUPABASE_URL && SUPABASE_SECRET_KEY && process.env.SUPABASE_ADMIN_DATA_ENABLED === "true"
  ? createSupabaseCommerceReadAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseAdminOverviewRead = supabaseAdminData ||
  (SUPABASE_URL && SUPABASE_SECRET_KEY
    ? createSupabaseCommerceReadAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
    : null);
const supabaseAdminOrders = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabaseAdminOrdersAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseNotifications = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabaseNotificationsAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseSupportChats = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabaseSupportChatsAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseCommerceRead = SUPABASE_URL && SUPABASE_SECRET_KEY && process.env.SUPABASE_COMMERCE_READ_ENABLED === "true"
  ? createSupabaseCommerceReadAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabasePayments = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabasePaymentsAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseDiscordBoosts = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabaseDiscordBoostsAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const supabaseClans = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabaseClansAdapter({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY })
  : null;
const app = express();
const privateAccess = createPrivateAccessTools({ db, FieldValue, Timestamp, secret: RATE_LIMIT_HASH_SECRET, authenticatedSteamUid, supabaseCommerceRead: supabaseAdminData, supabaseAuth });
const STEAM_OPENID_ENDPOINT = "https://steamcommunity.com/openid/login";
const OPENID_NS = "http://specs.openid.net/auth/2.0";
const IDENTIFIER_SELECT = OPENID_NS + "/identifier_select";
const STATE_COOKIE = "rustylub_steam_state";
const EXCHANGE_COLLECTION = "steamAuthExchanges";
const steamAuthStartAllowed = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabaseRateLimiter({
    projectUrl: SUPABASE_URL,
    secretKey: SUPABASE_SECRET_KEY,
    limiterName: "steam-auth-start",
    windowMs: 10 * 60 * 1000,
    max: 10,
    hashKey: RATE_LIMIT_HASH_SECRET,
  })
  : createFirestoreRateLimiter({
    db,
    collection: "steamAuthRateLimits",
    windowMs: 10 * 60 * 1000,
    max: 10,
    hashKey: RATE_LIMIT_HASH_SECRET,
  });

app.disable("x-powered-by");
app.set("trust proxy", 1);
if (process.env.NODE_ENV === "production" && !IP_HASH_SECRET) console.warn("IP_HASH_SECRET is not configured; multi-account IP correlation is disabled.");
// Game statistics arrive in batches, so this one route accepts a larger body.
app.use("/internal/rust-stats/event", express.json({ limit: "64kb", type: "application/json" }));
app.use("/cms", express.json({ limit: "64kb", type: "application/json" }));
app.use("/api/integrations/rust/f7-report", express.json({ limit: "16kb", type: "application/json" }));
app.use("/api/server/reports", express.json({ limit: "16kb", type: "application/json" }));
app.use("/clans", express.json({ limit: "1.5mb", type: "application/json" }));
app.use("/me/support/chats", express.json({ limit: "8kb", type: "application/json" }));
app.use("/me/orders", express.json({ limit: "8kb", type: "application/json" }));
app.use(express.json({ limit: "2kb", type: "application/json" }));
app.use(express.urlencoded({ extended: false, limit: "2kb", type: "application/x-www-form-urlencoded" }));
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Vary", "Origin");

  const allowedOrigin = requestFrontendOrigin(req);
  if (allowedOrigin) {
    res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Site-Id, X-Visitor-Session, X-Visitor-Screen");
    res.setHeader("Access-Control-Allow-Credentials", "true");
  }
  if (req.method === "OPTIONS") {
    if (!allowedOrigin) return res.sendStatus(403);
    return res.sendStatus(204);
  }
  next();
});

app.use(privateAccess.blockMiddleware);
app.use(validateInputMiddleware);
app.use(privateAccess.trackingMiddleware);

function parseCookies(header = "") {
  const result = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 1) continue;
    const key = part.slice(0, index).trim();
    try {
      result[key] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      // Ignore malformed cookie values rather than failing the callback.
    }
  }
  return result;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function normalizeClientIp(value) {
  if (typeof value !== "string") return null;
  let ip = value.trim();
  if (!ip || ip.length > 64 || ip.includes("%")) return null;
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (!/^[0-9a-fA-F:.]+$/.test(ip) || (!ip.includes(".") && !ip.includes(":"))) return null;
  return ip.toLowerCase();
}

function hashRegistrationIp(ip) {
  return IP_HASH_SECRET && ip ? crypto.createHmac("sha256", IP_HASH_SECRET).update(ip).digest("hex") : null;
}

async function recordRegistrationIp(uid, req) {
  const ipHash = hashRegistrationIp(normalizeClientIp(req.ip));
  if (!ipHash) return { accountCount: null };
  const now = Date.now();
  const cutoff = now - MULTI_ACCOUNT_WINDOW_MS;
  const ref = db.collection("registrationIpBuckets").doc(ipHash);
  let accountCount = 1;
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const stored = snapshot.exists && snapshot.data()?.accounts && typeof snapshot.data().accounts === "object" ? snapshot.data().accounts : {};
    const accounts = {};
    for (const [accountUid, entry] of Object.entries(stored)) {
      const registeredAtMs = Number(entry?.registeredAtMs);
      if (Number.isFinite(registeredAtMs) && registeredAtMs >= cutoff) accounts[accountUid] = { registeredAtMs };
    }
    if (!accounts[uid]) accounts[uid] = { registeredAtMs: now };
    accountCount = Object.keys(accounts).length;
    transaction.set(ref, { accounts, accountCount, updatedAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(now + MULTI_ACCOUNT_WINDOW_MS) });
  });
  await db.collection("users").doc(uid).set({
    registrationIpHash: ipHash,
    registrationIpAccountCount: accountCount,
    possibleMultiAccount: accountCount >= MULTI_ACCOUNT_ALERT_THRESHOLD,
  }, { merge: true });
  return { accountCount };
}

async function getCmsDiscordWebhookUrl(name) {
  let settings = supabaseAdminOverviewRead?.getCmsPrivateData
    ? await supabaseAdminOverviewRead.getCmsPrivateData(CMS_WEBHOOK_SITE_ID, "settings")
    : null;
  let webhook = Array.isArray(settings?.webhooks)
    ? settings.webhooks.find((item) => item?.enabled !== false && String(item?.name || "").trim().toLowerCase() === name)
    : null;
  if (!webhook?.url) {
    const legacySettings = (await db.collection("cmsSites").doc(CMS_WEBHOOK_SITE_ID).collection("private").doc("settings").get()).data();
    webhook = Array.isArray(legacySettings?.webhooks)
      ? legacySettings.webhooks.find((item) => item?.enabled !== false && String(item?.name || "").trim().toLowerCase() === name)
      : null;
  }
  if (!webhook?.url) return "";
  const url = new URL(webhook.url);
  if (url.protocol !== "https:" ||
      !/^\/api\/webhooks\/\d+\/[^/]+$/.test(url.pathname) ||
      !["discord.com", "discordapp.com"].includes(url.hostname.toLowerCase())) {
    throw new Error("CMS Discord webhook URL has an unexpected format");
  }
  return url.toString();
}

async function sendCmsDiscordWebhook(name, payload) {
  const webhookUrl = await getCmsDiscordWebhookUrl(name);
  if (!webhookUrl) {
    console.warn("[CMS-WEBHOOK] Enabled webhook '" + name + "' was not found in site settings.");
    return false;
  }
  const separator = webhookUrl.includes("?") ? "&" : "?";
  const response = await fetch(webhookUrl + separator + "wait=true", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Discord CMS webhook '" + name + "' returned HTTP " + response.status);
  return true;
}

async function sendRegistrationWebhook({ steamId64, displayName, avatarUrl, accountCount }) {
  const suspicious = Number.isInteger(accountCount) && accountCount >= MULTI_ACCOUNT_ALERT_THRESHOLD;
  const embed = {
    title: "Новый пользователь Rusty.Lub",
    description: "Новый пользователь впервые авторизовался на сайте через Steam.",
    color: suspicious ? 0xD97706 : 0x8B1E2D,
    fields: [
      { name: "Игрок", value: String(displayName || "Steam Player").slice(0, 256), inline: true },
      { name: "SteamID64", value: String(steamId64), inline: true },
      { name: "Профиль", value: "[Открыть Steam](https://steamcommunity.com/profiles/" + encodeURIComponent(steamId64) + ")", inline: false },
      { name: "Дата регистрации", value: new Date().toISOString(), inline: true },
      { name: "Аккаунтов с этого IP за 180 дней", value: Number.isInteger(accountCount) ? String(accountCount) : "Не удалось определить", inline: true },
      { name: "Проверка", value: suspicious ? "Возможный мультиаккаунт — требуется проверка" : "Подозрений по IP нет", inline: false },
    ],
    ...(avatarUrl ? { thumbnail: { url: avatarUrl } } : {}),
    footer: { text: "Rusty.Lub • site-new-user" },
    timestamp: new Date().toISOString(),
  };
  try {
    await sendCmsDiscordWebhook("site-new-user", { username: "Rusty.Lub • Новые пользователи", embeds: [embed] });
  } catch (error) {
    console.error("Registration Discord webhook failed:", error?.message || "unknown error");
  }
}

function steamIdFromClaim(claimedId) {
  const match = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(claimedId || "");
  if (!match) throw new Error("Invalid Steam claimed_id");
  const id = BigInt(match[1]);
  if (id < 76561197960265728n || id > 76561202255233023n) throw new Error("SteamID64 is out of range");
  return match[1];
}

function buildSteamOpenIdUrl(state) {
  const callback = BACKEND_PUBLIC_URL + "/auth/steam/callback?state=" + encodeURIComponent(state);
  const url = new URL(STEAM_OPENID_ENDPOINT);
  url.searchParams.set("openid.ns", OPENID_NS);
  url.searchParams.set("openid.mode", "checkid_setup");
  url.searchParams.set("openid.return_to", callback);
  url.searchParams.set("openid.realm", BACKEND_PUBLIC_URL);
  url.searchParams.set("openid.identity", IDENTIFIER_SELECT);
  url.searchParams.set("openid.claimed_id", IDENTIFIER_SELECT);
  return url.toString();
}

async function verifySteamAssertion(params, expectedState, options = {}) {
  if (params.get("state") !== expectedState) throw new Error("State mismatch");
  if (params.get("openid.ns") !== OPENID_NS || params.get("openid.mode") !== "id_res") {
    throw new Error("Unexpected OpenID response");
  }
  if (params.get("openid.op_endpoint") !== STEAM_OPENID_ENDPOINT) throw new Error("Unexpected OpenID endpoint");

  const expectedReturnTo = options.returnTo ||
    (BACKEND_PUBLIC_URL + "/auth/steam/callback?state=" + encodeURIComponent(expectedState));
  if (params.get("openid.return_to") !== expectedReturnTo) throw new Error("Return URL mismatch");

  const claimedId = params.get("openid.claimed_id");
  const identity = params.get("openid.identity");
  const steamId64 = steamIdFromClaim(claimedId);
  if (identity !== claimedId) throw new Error("Identity mismatch");

  const signed = (params.get("openid.signed") || "").split(",");
  for (const field of ["claimed_id", "identity", "return_to", "op_endpoint", "response_nonce", "assoc_handle"]) {
    if (!signed.includes(field)) throw new Error("Required OpenID field is not signed");
  }

  const nonce = params.get("openid.response_nonce") || "";
  const nonceTime = Date.parse(nonce.slice(0, 20));
  if (!Number.isFinite(nonceTime) || Math.abs(Date.now() - nonceTime) > 10 * 60 * 1000) {
    throw new Error("OpenID response nonce is stale");
  }

  const verification = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (key.startsWith("openid.") && key !== "openid.mode") verification.append(key, value);
  }
  verification.set("openid.mode", "check_authentication");
  const response = await fetch(STEAM_OPENID_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "text/plain" },
    body: verification,
    signal: AbortSignal.timeout(2500),
  });
  if (!response.ok) throw new Error("Steam assertion verification request failed");
  const body = await response.text();
  if (!/^is_valid:true\s*$/m.test(body)) throw new Error("Steam assertion is not valid");

  // Keep the legacy Firestore nonce store until cutover; the OAuth bridge
  // injects an atomic Supabase insert into the same verified assertion path.
  if (typeof options.consumeNonce === "function") {
    await options.consumeNonce(nonce);
  } else {
    await db.collection("steamOpenIdNonces").doc(sha256(nonce)).create({
      expiresAt: Timestamp.fromMillis(Date.now() + 10 * 60 * 1000),
    });
  }
  return steamId64;
}

// Public Steam Community profile (no API key needed). Private profiles return no avatar.
function parseSteamCommunityXml(xml, steamId64) {
  const pick = (tag) => {
    const match = new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">", "i").exec(xml);
    if (!match) return "";
    const raw = match[1].trim();
    const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(raw);
    const value = cdata ? cdata[1] : raw.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    return value.trim();
  };
  if (pick("steamID64") !== steamId64) return null;
  const name = pick("steamID").slice(0, 64);
  const avatar = pick("avatarFull");
  return {
    displayName: name || null,
    avatarUrl: /^https:\/\/[^\s]+$/.test(avatar) ? avatar : null,
  };
}

async function getSteamCommunityProfile(steamId64) {
  try {
    const response = await fetch("https://steamcommunity.com/profiles/" + steamId64 + "/?xml=1", { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Steam community returned HTTP " + response.status);
    return parseSteamCommunityXml(await response.text(), steamId64);
  } catch (error) {
    console.error("Steam community profile lookup failed:", error?.message || "unknown error");
    return null;
  }
}

async function getSteamProfile(steamId64) {
  const viaApi = STEAM_API_KEY ? await getSteamApiProfile(steamId64) : null;
  if (viaApi?.displayName && viaApi?.avatarUrl) return viaApi;
  const viaXml = await getSteamCommunityProfile(steamId64);
  return {
    displayName: viaApi?.displayName || viaXml?.displayName || ("Игрок " + steamId64.slice(-4)),
    avatarUrl: viaApi?.avatarUrl || viaXml?.avatarUrl || "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/avatars/fe/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg",
  };
}

async function getSteamApiProfile(steamId64) {
  try {
    const url = new URL("https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/");
    url.searchParams.set("key", STEAM_API_KEY);
    url.searchParams.set("steamids", steamId64);
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Steam profile request returned HTTP " + response.status);
    const json = await response.json();
    const player = json?.response?.players?.[0];
    if (!player) throw new Error("Steam profile was not returned for the requested SteamID.");
    return {
      displayName: typeof player.personaname === "string" && player.personaname.trim()
        ? player.personaname.trim().slice(0, 64) : null,
      avatarUrl: typeof player.avatarfull === "string" && player.avatarfull.startsWith("https://")
        ? player.avatarfull : null,
    };
  } catch (error) {
    console.error("Steam profile lookup failed:", error?.message || "unknown error");
    return null;
  }
}

async function createOrUpdateSteamUser(steamId64) {
  const uid = "steam_" + steamId64;
  const profileRef = db.collection("users").doc(uid);
  const [existingAuthUser, existingProfile] = await Promise.all([
    auth.getUser(uid).catch((error) => error?.code === "auth/user-not-found" ? null : Promise.reject(error)),
    Promise.race([
      profileRef.get().catch((error) => {
        console.warn("Steam profile Firestore read skipped:", error?.message || "unknown error");
        return null;
      }),
      new Promise((resolve) => { const timer = setTimeout(() => resolve(null), 750); timer.unref?.(); }),
    ]),
  ]);
  const existingData = existingProfile?.data() || {};
  const profile = await getSteamProfile(steamId64);
  const storedName = typeof existingData.displayName === "string" && existingData.displayName.trim() && existingData.displayName !== "Steam Player" ? existingData.displayName.trim() : null;
  const personaName = profile?.displayName || storedName || ("Игрок " + steamId64.slice(-4));
  const storedAvatar = typeof existingData.avatarUrl === "string" && existingData.avatarUrl.startsWith("https://") ? existingData.avatarUrl : null;
  const avatarUrl = profile?.avatarUrl || storedAvatar ||
    "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/avatars/fe/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg";
  const storedRole = existingAuthUser?.customClaims?.role || existingData.role;
  const role = CMS_OWNER_IDS.has(steamId64) ? "owner" :
    (["admin", "moderator"].includes(storedRole) ? storedRole : "user");
  const isNewUser = !existingAuthUser;
  const authProfile = { displayName: personaName, photoURL: avatarUrl };
  if (existingAuthUser) await auth.updateUser(uid, authProfile);
  else {
    try { await auth.createUser({ uid, ...authProfile }); }
    catch (error) {
      if (error?.code !== "auth/uid-already-exists") throw error;
      await auth.updateUser(uid, authProfile);
    }
  }
  if (role !== "owner" && existingAuthUser?.customClaims?.role !== role) {
    await auth.setCustomUserClaims(uid, { ...(existingAuthUser?.customClaims || {}), role })
      .catch((error) => console.warn("Steam user role claim sync deferred:", error?.message || "unknown error"));
  }

  const now = new Date().toISOString();
  userDirectory.upsert({
    uid, steamId64, personaName, displayName: personaName, avatarUrl, role,
    createdAt: existingData.createdAt?.toDate?.()?.toISOString?.() || existingAuthUser?.metadata?.creationTime || now,
    lastSeenAt: now, updatedAt: now,
  });
  const profileSynced = Boolean(profile?.displayName && profile?.avatarUrl);
  recordUserEvent({ steamId64, personaName, status: profileSynced ? "success" : "error", action: "profile_sync", message: profileSynced ? "Профиль Steam сохранён." : "Профиль Steam недоступен; сохранены резервные данные.", ...(!profileSynced ? { details: "steam_profile_unavailable_or_partial" } : {}) });
  const firestoreData = {
    steamId: steamId64, steamId64, authProvider: "steam", displayName: personaName, avatarUrl,
    role, updatedAt: FieldValue.serverTimestamp(), lastLoginAt: FieldValue.serverTimestamp(),
    lastSeenAt: FieldValue.serverTimestamp(), steamProfileAttemptAt: FieldValue.serverTimestamp(),
    ...(profile?.displayName || profile?.avatarUrl ? { steamSyncedAt: FieldValue.serverTimestamp() } : {}),
    ...(!existingProfile?.exists ? { createdAt: FieldValue.serverTimestamp() } : {}),
  };
  void profileRef.set(firestoreData, { merge: true }).catch((error) =>
    console.warn("Steam profile Firestore save deferred:", error?.message || "unknown error"));
  return { uid, isNewUser, displayName: personaName, avatarUrl };
}

function setDiscordStateCookie(res, state) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", DISCORD_STATE_COOKIE + "=" + encodeURIComponent(state) +
    "; HttpOnly" + secure + "; SameSite=Lax; Path=/auth/discord; Max-Age=300");
}

function clearDiscordStateCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", DISCORD_STATE_COOKIE + "=; HttpOnly" + secure +
    "; SameSite=Lax; Path=/auth/discord; Max-Age=0");
}
const discordAuthStatesMemory = new Map();
const discordLinksMemory = new Map();
const steamProfileMemory = new Map();
const publicStatsConsentMemory = new Map();
const LOCAL_BACKUP_DIR = process.env.RUSTYLUB_LOCAL_BACKUP_DIR?.trim() || "/tmp";
const DISCORD_LINK_BACKUP = LOCAL_BACKUP_DIR + "/rustylub-discord-links.jsonl";
const PUBLIC_STATS_BACKUP = LOCAL_BACKUP_DIR + "/rustylub-public-stats-consents.jsonl";
function appendLocalBackup(path, value) {
  try { appendFileSync(path, JSON.stringify(value) + "\n", { encoding: "utf8", mode: 0o600 }); }
  catch (error) { console.warn("Local best-effort backup failed:", error?.message || "unknown error"); }
}
function loadLocalBackup(path, target, keyField) {
  try {
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const item = JSON.parse(line);
      if (typeof item?.[keyField] === "string") {
        if (keyField === "discordId" && item.uid) {
          for (const [existingId, existing] of target) if (existing.uid === item.uid) target.delete(existingId);
        }
        target.set(item[keyField], item);
      }
    }
  } catch {}
}
loadLocalBackup(DISCORD_LINK_BACKUP, discordLinksMemory, "discordId");
loadLocalBackup(PUBLIC_STATS_BACKUP, publicStatsConsentMemory, "steamId64");
function withFirestoreTimeout(promise, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error(label + "_timeout")), 3000);
      timer.unref?.();
    }),
  ]);
}

// Ban lookups are cached briefly and never block owners, so Firestore quota
// exhaustion cannot turn every signed-in request into a 401.
const banCache = new Map();
const BAN_CACHE_TTL_MS = 30_000;
function forgetBanCache(uid) { if (uid) banCache.delete(uid); else banCache.clear(); }
async function hasActiveBan(uid) {
  if (CMS_OWNER_IDS.has(uid.slice("steam_".length))) return false;
  const cached = banCache.get(uid);
  if (cached && cached.expiresAt > Date.now()) return cached.banned;
  try {
    if (supabaseAuth && /^steam_7\d{16}$/.test(uid)) {
      try {
        const supabaseBan = await supabaseAuth.hasActiveBanBySteamId(uid.slice("steam_".length));
        if (supabaseBan !== null) {
          if (banCache.size > 5000) banCache.clear();
          banCache.set(uid, { banned: supabaseBan, expiresAt: Date.now() + BAN_CACHE_TTL_MS });
          return supabaseBan;
        }
      } catch (error) {
        console.warn("Supabase ban lookup unavailable; checking legacy ban state:", error?.message || "unknown error");
      }
    }
    const banned = !!(await Promise.race([
      getActiveBan(db, uid),
      new Promise((_, reject) => setTimeout(() => reject(new Error("ban lookup timed out")), 3000).unref?.()),
    ]));
    if (banCache.size > 5000) banCache.clear();
    banCache.set(uid, { banned, expiresAt: Date.now() + BAN_CACHE_TTL_MS });
    return banned;
  } catch (error) {
    console.error("Ban lookup failed; continuing with the last known decision:", error?.message || "unknown error");
    return cached?.banned === true;
  }
}

async function authenticatedSteamUid(req, allowFormToken = false) {
  try {
    const authorization = req.headers.authorization || "";
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    const token = match?.[1] || (allowFormToken && typeof req.body?.idToken === "string" ? req.body.idToken : "");
    if (!token) throw new Error("unauthorized");
    if (supabaseAuth && isSupabaseAccessToken(token, SUPABASE_URL)) {
      const identity = await supabaseAuth.verifyAccessToken(token);
      const appUser = await supabaseAuth.ensureAppUser(identity);
      if (await supabaseAuth.hasActiveBan(identity.id)) throw new Error("banned");
      if (appUser.isNewUser) {
        void (async () => {
          let accountCount = null;
          if (IP_HASH_SECRET) {
            try {
              ({ accountCount } = await supabaseAuth.recordRegistrationIp(identity.id, req.ip));
            } catch (error) {
              console.error("Supabase registration IP correlation failed:", error?.message || "unknown error");
            }
          }
          await sendRegistrationWebhook({
            steamId64: identity.steamId64,
            displayName: identity.displayName,
            avatarUrl: identity.avatarUrl,
            accountCount,
          });
        })().catch((error) =>
          console.error("Supabase new-user Discord notification failed:", error?.message || "unknown error"));
      }
      req.supabaseIdentity = identity;
      req.supabaseAppUser = appUser;
      return "steam_" + identity.steamId64;
    }
    const decoded = await verifyFirebaseIdToken(auth, token);
    if (!/^steam_\d{17}$/.test(decoded.uid)) throw new Error("unauthorized");
    if (await hasActiveBan(decoded.uid)) throw new Error("banned");
    return decoded.uid;
  } catch (error) {
    throw new Error(error?.message === "banned" ? "banned" : "unauthorized");
  }
}

if (supabaseNotifications) {
  app.get("/me/notifications", async (req, res) => {
    if (!requestFrontendOrigin(req)) return res.sendStatus(403);
    try {
      await authenticatedSteamUid(req);
      if (!req.supabaseIdentity) return res.status(401).json({ error: "supabase_auth_required" });
      const result = await supabaseNotifications.listForUser(req.supabaseIdentity.id, req.query.limit);
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json(result);
    } catch (error) {
      return res.status(error?.message === "unauthorized" ? 401 : 503).json({ error: error?.message === "unauthorized" ? "unauthorized" : "notifications_unavailable" });
    }
  });

  app.post("/me/notifications/:notificationId/read", async (req, res) => {
    if (!requestFrontendOrigin(req)) return res.sendStatus(403);
    if (!/^[0-9a-f-]{36}$/i.test(String(req.params.notificationId || ""))) return res.status(400).json({ error: "invalid_notification_id" });
    try {
      await authenticatedSteamUid(req);
      if (!req.supabaseIdentity) return res.status(401).json({ error: "supabase_auth_required" });
      const marked = await supabaseNotifications.markRead(req.supabaseIdentity.id, req.params.notificationId);
      return marked ? res.status(200).json({ ok: true }) : res.sendStatus(404);
    } catch (error) {
      return res.status(error?.message === "unauthorized" ? 401 : 503).json({ error: error?.message === "unauthorized" ? "unauthorized" : "notifications_unavailable" });
    }
  });

  app.post("/me/notifications/read-all", async (req, res) => {
    if (!requestFrontendOrigin(req)) return res.sendStatus(403);
    try {
      await authenticatedSteamUid(req);
      if (!req.supabaseIdentity) return res.status(401).json({ error: "supabase_auth_required" });
      const count = await supabaseNotifications.markAllRead(req.supabaseIdentity.id);
      return res.status(200).json({ ok: true, count });
    } catch (error) {
      return res.status(error?.message === "unauthorized" ? 401 : 503).json({ error: error?.message === "unauthorized" ? "unauthorized" : "notifications_unavailable" });
    }
  });
}

if (supabaseClans) registerClansRoutes({ app, adapter: supabaseClans, authenticatedSteamUid, requestFrontendOrigin });

app.get("/me/profile-views", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    await authenticatedSteamUid(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!req.supabaseIdentity || !supabaseAuth?.getProfileViews) {
    return res.status(503).json({ error: "profile_views_unavailable" });
  }
  try {
    const views = await supabaseAuth.getProfileViews(req.supabaseIdentity.id);
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json({ views });
  } catch (error) {
    console.error("Profile view history lookup failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "profile_views_unavailable" });
  }
});

app.get("/me/activity-log", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    const uid = await authenticatedSteamUid(req);
    res.setHeader("Cache-Control", "private, no-store");
    let events = userActivityLog.getLogs(uid.slice("steam_".length));
    if (req.supabaseIdentity && supabaseUserActivityLog) {
      try { events = await supabaseUserActivityLog.getLogs(req.supabaseIdentity.steamId64); }
      catch (error) { console.error("Supabase user activity log read failed:", error?.message || "unknown error"); }
    }
    return res.status(200).json({ events });
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
});

app.post("/me/profile-visibility", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  const visibility = req.body?.visibility;
  if (!["public", "private"].includes(visibility)) return res.status(400).json({ error: "invalid_visibility" });
  try {
    await authenticatedSteamUid(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!req.supabaseIdentity || !supabaseAuth?.updateAppUserProfile) {
    return res.status(503).json({ error: "profile_settings_unavailable" });
  }
  try {
    await supabaseAuth.updateAppUserProfile(req.supabaseIdentity.id, { publicProfileVisibility: visibility });
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json({ visibility });
  } catch (error) {
    console.error("Public profile visibility update failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "profile_settings_unavailable" });
  }
});

function buildPublicProfilePayload(profile, clan) {
  const payload = {
    publicId: profile.publicId,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    profileVisibility: profile.profileVisibility,
    clan,
  };
  if (profile.profileVisibility === "public") {
    payload.discordUsername = profile.discordUsername;
    payload.createdAt = profile.createdAt;
    payload.vip = profile.vip;
  }
  return payload;
}

app.get("/public/profiles/:publicId", async (req, res) => {
  const publicId = String(req.params.publicId || "");
  if (!/^RL-\d{6,}$/.test(publicId) || !supabaseAuth?.getPublicPlayerProfile) {
    return res.status(404).json({ error: "profile_not_found" });
  }
  try {
    await authenticatedSteamUid(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  try {
    const profile = await supabaseAuth.getPublicPlayerProfile(publicId);
    if (!profile) return res.status(404).json({ error: "profile_not_found" });
    const { userId, steamId64, ...publicFields } = profile;
    if (req.supabaseIdentity && userId !== req.supabaseIdentity.id && supabaseAuth.recordProfileView) {
      try { await supabaseAuth.recordProfileView(userId, req.supabaseIdentity.id); }
      catch (error) { console.error("Profile view history write failed:", error?.message || "unknown error"); }
    }
    let clan = null;
    if (profile.profileVisibility === "public" && supabaseClans && userId) {
      const membership = await supabaseClans.getMembership(userId);
      if (membership) {
        const clanRow = await supabaseClans.getClan(membership.clan_id);
        if (clanRow) clan = {
          name: clanRow.name, tag: clanRow.tag,
          logoUrl: supabaseClans.logoUrl(clanRow.logo_path),
          role: membership.role,
        };
      }
    }
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json(buildPublicProfilePayload(publicFields, clan));
  } catch (error) {
    console.error("Public player profile lookup failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "profile_unavailable" });
  }
});

app.get("/public/profiles/:publicId/player-stats", async (req, res) => {
  const publicId = String(req.params.publicId || "");
  if (!/^RL-\d{6,}$/.test(publicId) || !supabaseAuth?.getPublicPlayerProfile || !supabaseRustStatsSessionRead) {
    return res.status(404).json({ error: "profile_not_found" });
  }
  try {
    await authenticatedSteamUid(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  try {
    const profile = await supabaseAuth.getPublicPlayerProfile(publicId);
    if (!profile?.steamId64) return res.status(404).json({ error: "profile_not_found" });
    if (profile.profileVisibility === "private") return res.status(403).json({ error: "profile_private" });
    const stats = await supabaseRustStatsSessionRead.readPlayerStats(profile.steamId64);
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json(stats);
  } catch (error) {
    console.error("Public player stats lookup failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "stats_unavailable" });
  }
});

app.get("/me/social-links", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    const uid = await authenticatedSteamUid(req);
    if (req.supabaseIdentity) {
      const profile = await supabaseAuth.getAppUserProfile(req.supabaseIdentity.id);
      const twitchUrl = typeof profile.twitchUrl === "string" ? profile.twitchUrl : "";
      return res.status(200).json({ twitchUrl });
    }
    const snapshot = await db.collection("users").doc(uid).get();
    const twitchUrl = typeof snapshot.data()?.twitchUrl === "string" ? snapshot.data().twitchUrl : "";
    return res.status(200).json({ twitchUrl });
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
});

app.post("/me/social-links", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    const uid = await authenticatedSteamUid(req);
    const raw = typeof req.body?.twitchUrl === "string" ? req.body.twitchUrl.trim() : "";
    let twitchUrl = "";
    if (raw) {
      try {
        const parsed = new URL(raw);
        const parts = parsed.pathname.split("/").filter(Boolean);
        if (parsed.protocol !== "https:" || !["twitch.tv", "www.twitch.tv"].includes(parsed.hostname.toLowerCase()) ||
            parts.length !== 1 || !/^[A-Za-z0-9_]{3,25}$/.test(parts[0]) || parsed.search || parsed.hash) {
          return res.status(400).json({ error: "invalid_twitch_url" });
        }
        twitchUrl = "https://www.twitch.tv/" + parts[0];
      } catch {
        return res.status(400).json({ error: "invalid_twitch_url" });
      }
    }
    if (req.supabaseIdentity) {
      await supabaseAuth.updateAppUserProfile(req.supabaseIdentity.id, {
        twitchUrl,
        socialLinksUpdatedAt: new Date().toISOString(),
      });
    } else {
      await db.collection("users").doc(uid).set({
        twitchUrl,
        socialLinksUpdatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    return res.status(200).json({ twitchUrl });
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
});

function buildDiscordAuthorizeUrl(state) {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", DISCORD_CLIENT_ID);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", DISCORD_REDIRECT_URI);
  url.searchParams.set("scope", DISCORD_BOT_TOKEN && /^\d{17,20}$/.test(DISCORD_GUILD_ID) ? "identify guilds.join" : "identify");
  url.searchParams.set("state", state);
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

async function addDiscordUserToGuild(discordUserId, accessToken) {
  if (!DISCORD_BOT_TOKEN || !/^\d{17,20}$/.test(DISCORD_GUILD_ID)) {
    return { status: "not_configured" };
  }
  try {
    const response = await fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${discordUserId}`, {
      method: "PUT",
      headers: {
        Authorization: "Bot " + DISCORD_BOT_TOKEN,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ access_token: accessToken }),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 201 || response.status === 204 || response.status === 200) {
      return { status: "joined" };
    }
    const details = await response.json().catch(() => ({}));
    console.warn("[DISCORD-LINK] Guild join rejected", {
      status: response.status,
      code: details.code || null,
      message: details.message || null,
    });
    return { status: "failed" };
  } catch (error) {
    console.warn("[DISCORD-LINK] Guild join request failed:", error?.message || "unknown error");
    return { status: "failed" };
  }
}

function readA2SString(buffer, offset) {
  const end = buffer.indexOf(0, offset);
  if (end < 0) throw new Error("Incomplete Rust query response");
  return { value: buffer.toString("utf8", offset, end), next: end + 1 };
}

function parseA2SInfoPacket(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 6 ||
      buffer.readUInt32LE(0) !== 0xffffffff || buffer[4] !== 0x49) {
    throw new Error("Invalid Rust query response");
  }
  let offset = 5;
  offset += 1; // protocol version
  for (let i = 0; i < 4; i++) offset = readA2SString(buffer, offset).next;
  if (offset + 5 > buffer.length) throw new Error("Incomplete Rust query player data");
  offset += 2; // application ID
  const players = buffer[offset++];
  const maxPlayers = buffer[offset++];
  if (!Number.isInteger(players) || !Number.isInteger(maxPlayers) ||
      maxPlayers < 1 || players > maxPlayers) {
    throw new Error("Invalid Rust query player counts");
  }
  return { players, maxPlayers };
}

async function queryRustServerInfo(timeoutMs = 4500) {
  if (!RCON_HOST || !Number.isInteger(RUST_QUERY_PORT) || RUST_QUERY_PORT < 1 || RUST_QUERY_PORT > 65535) {
    throw new Error("Rust query endpoint is not configured");
  }
  const query = Buffer.from([0xff, 0xff, 0xff, 0xff, 0x54, ...Buffer.from("Source Engine Query\0", "ascii")]);
  return await new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch {}
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error("Rust query timed out")), timeoutMs);
    socket.once("error", (error) => finish(new Error("Rust query failed: " + error.message)));
    socket.on("message", (message) => {
      if (message.length >= 9 && message.readUInt32LE(0) === 0xffffffff && message[4] === 0x41) {
        const challenge = message.subarray(5, 9);
        socket.send(Buffer.concat([query, challenge]), RUST_QUERY_PORT, RCON_HOST,
          (error) => { if (error) finish(new Error("Rust query challenge failed: " + error.message)); });
        return;
      }
      try {
        finish(null, parseA2SInfoPacket(message));
      } catch (error) {
        finish(error);
      }
    });
    socket.send(query, RUST_QUERY_PORT, RCON_HOST,
      (error) => { if (error) finish(new Error("Rust query request failed: " + error.message)); });
  });
}

const webRconClient = createWebRconClient({
  getUrl: () => RCON_HOST && RCON_PASSWORD ? RCON_PROTOCOL + "://" + RCON_HOST + ":" + RCON_PORT + "/" + encodeURIComponent(RCON_PASSWORD) : "",
});

async function sendWebRconCommand(command, timeoutMs = 5000) {
  if (!RCON_HOST || !Number.isInteger(RCON_PORT) || RCON_PORT < 1 || !RCON_PASSWORD || !["ws", "wss"].includes(RCON_PROTOCOL)) {
    throw new Error("RCON is not configured");
  }
  if (typeof WebSocket === "undefined") throw new Error("WebSocket client is unavailable in this Node runtime");
  return webRconClient.send(command, timeoutMs);
}

const webRconEventStream = createWebRconEventStream({ host: RCON_HOST, port: RCON_PORT, password: RCON_PASSWORD, protocol: RCON_PROTOCOL, client: webRconClient });

async function sendRconCommand(command, timeoutMs = 5000) {
  // Public availability checks use the dedicated UDP query port; management
  // operations always use the authenticated Rust WebRCON WebSocket.
  if (command === "serverinfo") {
    const info = await queryRustServerInfo(timeoutMs);
    return JSON.stringify({ Players: info.players, MaxPlayers: info.maxPlayers });
  }
  return sendWebRconCommand(command, timeoutMs);
}

function parseRustServerInfo(message) {
  let info;
  try { info = typeof message === "string" ? JSON.parse(message) : message; }
  catch { throw new Error("Rust serverinfo response was not JSON"); }
  const players = Number(info?.Players ?? info?.players);
  const maxPlayers = Number(info?.MaxPlayers ?? info?.maxPlayers ?? info?.maxplayers);
  if (!Number.isInteger(players) || players < 0 ||
      !Number.isInteger(maxPlayers) || maxPlayers < 1 || players > maxPlayers) {
    throw new Error("Rust serverinfo response contained invalid player counts");
  }
  return { online: true, players, maxPlayers };
}

function setStateCookie(res, state) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", STATE_COOKIE + "=" + encodeURIComponent(state) +
    "; HttpOnly" + secure + "; SameSite=Lax; Path=/auth/steam; Max-Age=300");
}

function clearStateCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", STATE_COOKIE + "=; HttpOnly" + secure +
    "; SameSite=Lax; Path=/auth/steam; Max-Age=0");
}

function frontendError(res, frontendOrigin = FRONTEND_ORIGIN) {
  clearStateCookie(res);
  return res.redirect(302, frontendOrigin + "/?steamError=verification_failed");
}

app.get("/health", (_req, res) => res.status(200).json({ ok: true }));

// Visit tracking costs several Firestore operations per call, so it is throttled
  // in memory: one record per visitor/session/path per 10 minutes, and no
  // tracking at all for 10 minutes after Firestore reports an exhausted quota.
const trackedVisits = new Map();
let trackingPausedUntil = 0;
app.post("/public/track", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  const trackKey = [clientIp(req), req.headers["x-visitor-session"] || "", String(req.body?.path || "").slice(0, 200)].join("|");
  if (Date.now() < trackingPausedUntil || (trackedVisits.get(trackKey) || 0) > Date.now() - 10 * 60 * 1000) return res.sendStatus(204);
  if (trackedVisits.size > 5000) trackedVisits.clear();
  trackedVisits.set(trackKey, Date.now());
  try {
    await privateAccess.record(req, {
      path: req.body?.path,
      referrer: req.body?.referrer,
      screen: req.body?.screen,
      device: req.body?.device,
      os: req.body?.os,
      browser: req.body?.browser,
      statusCode: req.body?.statusCode,
    });
    return res.sendStatus(204);
  } catch (error) {
    console.error("Public visit tracking failed:", error?.message || "unknown error");
    if (error?.code === 8 || /RESOURCE_EXHAUSTED|quota/i.test(String(error?.message || ""))) trackingPausedUntil = Date.now() + 10 * 60 * 1000;
    return res.sendStatus(204);
  }
});

// Steam sign-in must not hang on Firestore: slow or quota-exhausted writes are
// bounded, and the one-time exchange codes also live in memory (2 minutes).
const withTimeout = (promise, ms, label) => Promise.race([
  promise,
  new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error(label + " timed out")), ms); timer.unref?.(); }),
]);
const steamExchangeCodes = new Map();
const steamLoginStates = new Map();
const steamStartAttempts = new Map();
const rememberInMemory = (map, key, value, ttlMs) => {
  const now = Date.now();
  for (const [k, v] of map) if (v.expiresAt <= now) map.delete(k);
  map.set(key, { ...value, expiresAt: now + ttlMs });
};

let supabaseSteamOAuthStorage = null;
try {
  if (process.env.SUPABASE_URL && (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)) {
    supabaseSteamOAuthStorage = createSupabaseSteamOAuthStorage({
      projectUrl: process.env.SUPABASE_URL,
      secretKey: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
    });
  }
} catch (error) {
  console.error("Supabase Steam OAuth storage configuration failed:", error?.message || "unknown error");
}
registerSteamOAuthBridge(app, {
  storage: supabaseSteamOAuthStorage,
  clientId: SUPABASE_STEAM_CLIENT_ID,
  clientSecret: SUPABASE_STEAM_CLIENT_SECRET,
  redirectUri: SUPABASE_STEAM_REDIRECT_URI,
  backendPublicUrl: BACKEND_PUBLIC_URL,
  verifySteamAssertion,
  hasActiveBan,
  getSteamProfile,
  authorizeRateLimit: (req) => withTimeout(steamAuthStartAllowed(clientIp(req)), 1500, "Steam OAuth rate limit"),
});

app.get("/auth/steam", async (req, res) => {
  const frontendOrigin = req.query.origin === undefined
    ? FRONTEND_ORIGIN
    : resolveFrontendOrigin(req.query.origin, FRONTEND_ORIGINS);
  if (!frontendOrigin) return res.sendStatus(400);

  // Starting a login must not depend on Firestore: an in-memory limit applies at once,
  // the shared Firestore limit is best-effort (bounded to 1.5s, fail-open), and the
  // state is kept in memory while its Firestore copy is written in the background.
  const startIp = clientIp(req);
  const startWindow = steamStartAttempts.get(startIp) || { count: 0, resetAt: Date.now() + 10 * 60 * 1000 };
  if (startWindow.resetAt <= Date.now()) { startWindow.count = 0; startWindow.resetAt = Date.now() + 10 * 60 * 1000; }
  startWindow.count += 1;
  if (steamStartAttempts.size > 5000) steamStartAttempts.clear();
  steamStartAttempts.set(startIp, startWindow);
  if (startWindow.count > 30) {
    res.setHeader("Retry-After", "600");
    return res.status(429).json({ error: "too_many_login_attempts" });
  }
  try {
    if (!await withTimeout(steamAuthStartAllowed(startIp), 1500, "Steam start rate limit")) {
      res.setHeader("Retry-After", "600");
      return res.status(429).json({ error: "too_many_login_attempts" });
    }
  } catch (error) {
    console.warn("Steam auth rate limit skipped:", error?.message || "unknown error");
  }

  const state = crypto.randomBytes(32).toString("base64url");
  rememberInMemory(steamLoginStates, sha256(state), { frontendOrigin }, 5 * 60 * 1000);
  void db.collection("steamAuthStates").doc(sha256(state)).create({
    frontendOrigin,
    expiresAt: Timestamp.fromMillis(Date.now() + 5 * 60 * 1000),
  }).catch((error) => console.warn("Steam auth state kept in memory only:", error?.code || "", error?.message || "unknown error"));
  setStateCookie(res, state);
  return res.redirect(302, buildSteamOpenIdUrl(state));
});

app.get("/auth/steam/callback", async (req, res) => {
  let frontendOrigin = FRONTEND_ORIGIN;
  let activitySteamId64 = "";
  let activityPersonaName = "Steam Player";
  try {
    const state = parseCookies(req.headers.cookie)[STATE_COOKIE];
    if (!state || typeof req.query.state !== "string" || req.query.state !== state) {
      return frontendError(res, frontendOrigin);
    }
    const stateRef = db.collection("steamAuthStates").doc(sha256(state));
    const memoryState = steamLoginStates.get(sha256(state));
    steamLoginStates.delete(sha256(state));
    const stateData = memoryState && memoryState.expiresAt > Date.now() && FRONTEND_ORIGINS.includes(memoryState.frontendOrigin)
      ? (stateRef.delete().catch(() => {}), memoryState)
      : await withTimeout(db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(stateRef);
      if (!snapshot.exists) return null;
      const data = snapshot.data();
      transaction.delete(stateRef);
      if (FRONTEND_ORIGINS.includes(data?.frontendOrigin)) frontendOrigin = data.frontendOrigin;
      if (!data?.expiresAt || data.expiresAt.toMillis() <= Date.now() ||
          !FRONTEND_ORIGINS.includes(data.frontendOrigin)) return null;
      return data;
    }), 5000, "Steam auth state read");
    if (!stateData) return frontendError(res, frontendOrigin);
    frontendOrigin = stateData.frontendOrigin;

    const params = new URL(req.originalUrl, BACKEND_PUBLIC_URL).searchParams;
    const steamId64 = await verifySteamAssertion(params, state);
    activitySteamId64 = steamId64;
    if (await hasActiveBan("steam_" + steamId64)) {
      recordUserEvent({ steamId64, personaName: activityPersonaName, status: "error", action: "steam_login", message: "Вход через Steam отклонён: аккаунт заблокирован.", details: "banned" });
      clearStateCookie(res);
      return res.redirect(303, frontendOrigin + "/account?steamError=banned");
    }
    let registration;
    try { registration = await withTimeout(createOrUpdateSteamUser(steamId64), 9000, "Steam profile update"); }
    catch (profileError) {
      // Do not keep the player waiting on Firestore: sign in now, sync the profile later.
      console.warn("Steam profile update skipped during sign-in:", profileError?.message || "unknown error");
      registration = { uid: "steam_" + steamId64, isNewUser: false, displayName: null, avatarUrl: null };
    }
    const { uid, isNewUser, displayName, avatarUrl } = registration;
    activityPersonaName = displayName || "Steam Player";
    if (isNewUser) {
      let accountCount = null;
      try {
        const ipResult = await recordRegistrationIp(uid, req);
        accountCount = ipResult.accountCount;
      } catch (ipError) {
        console.error("Registration IP correlation failed:", ipError?.message || "unknown error");
      }
      await sendRegistrationWebhook({ steamId64, displayName, avatarUrl, accountCount });
    }
    // Bookkeeping runs in the background so a slow or exhausted Firestore never delays sign-in.
    void ensurePublicId(db, FieldValue, uid).catch((error) => console.error("Public ID assignment failed:", error?.message));
    void recordAccess(db, FieldValue, uid, clientIp(req)).catch((error) => console.error("Access record failed:", error?.message));
    // A finished temporary ban leaves the Firebase user disabled until the next sign-in.
    void db.collection("bans").doc(uid).delete().catch(() => {});
    await withTimeout(auth.updateUser(uid, { disabled: false }), 3000, "Firebase user enable").catch(() => {});
    const customToken = await auth.createCustomToken(uid, { provider: "steam", steamId64, ...(isOwnerUid(uid) ? { role: "owner" } : {}) });
    recordUserEvent({ steamId64, personaName: activityPersonaName, status: "success", action: "steam_login", message: "Вход через Steam выполнен." });
    const code = crypto.randomBytes(32).toString("base64url");

    rememberInMemory(steamExchangeCodes, sha256(code), { customToken }, 2 * 60 * 1000);
    void db.collection(EXCHANGE_COLLECTION).doc(sha256(code)).create({
      customToken,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 2 * 60 * 1000),
    }).catch((error) => console.warn("Steam exchange code kept in memory only:", error?.message || "unknown error"));

    clearStateCookie(res);
    return res.redirect(303, frontendOrigin + "/account?steamCode=" + encodeURIComponent(code));
  } catch (error) {
    if (activitySteamId64) recordUserEvent({ steamId64: activitySteamId64, personaName: activityPersonaName, status: "error", action: "steam_login", message: "Не удалось завершить вход через Steam.", details: error?.message || "steam_login_failed" });
    console.error("Steam sign-in failed:", error?.message || "unknown error");
    return frontendError(res, frontendOrigin);
  }
});

const steamProfileMemoryTtlMs = 6 * 60 * 60 * 1000;
const supabaseSteamProfileSyncMemory = new Map();
app.get("/auth/steam/profile", async (req, res) => {
  let authenticatedUid = "";
  let sessionFallbackProfile = null;
  try {
    const uid = authenticatedUid = await authenticatedSteamUid(req);
    if (req.supabaseIdentity) {
      const identity = req.supabaseIdentity;
      const steamId64 = identity.steamId64;
      const fallbackAvatar = "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/avatars/fe/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg";
      let synced = supabaseSteamProfileSyncMemory.get(steamId64);
      if (!synced || synced.expiresAt <= Date.now()) {
        const fresh = await getSteamProfile(steamId64);
        const profile = {
          displayName: fresh?.displayName && !/^Игрок \d{4}$/.test(fresh.displayName) && fresh.displayName !== "Steam Player"
            ? fresh.displayName : null,
          avatarUrl: fresh?.avatarUrl && fresh.avatarUrl !== fallbackAvatar ? fresh.avatarUrl : null,
        };
        if (profile.displayName || profile.avatarUrl) {
          try {
            await supabaseAuth.updateSteamProfile(identity, profile);
          } catch (error) {
            console.error("Supabase Steam profile sync failed:", error?.message || "unknown error");
          }
        }
        synced = { ...profile, expiresAt: Date.now() + ((profile.displayName || profile.avatarUrl) ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000) };
        supabaseSteamProfileSyncMemory.set(steamId64, synced);
        if (supabaseSteamProfileSyncMemory.size > 5000) supabaseSteamProfileSyncMemory.clear();
      }
      const displayName = synced.displayName || identity.displayName || ("Игрок " + steamId64.slice(-4));
      const avatarUrl = synced.avatarUrl || identity.avatarUrl || fallbackAvatar;
      const [publicId, , socialProfile] = await Promise.all([
        supabaseAuth.ensurePublicId(identity.id),
        supabaseAuth.recordAccess(identity.id, clientIp(req)),
        supabaseAuth.getAppUserProfile(identity.id),
      ]);
      const isOwner = CMS_OWNER_IDS.has(steamId64);
      const accessRole = isOwner ? "owner" : (["admin", "moderator"].includes(req.supabaseAppUser?.role) ? req.supabaseAppUser.role : "player");
      return res.status(200).json({
        ok: true, steamId: steamId64, steamId64, publicId,
        personaName: displayName, displayName,
        avatar: avatarUrl, avatarUrl,
        customDisplayName: typeof socialProfile.customDisplayName === "string" ? socialProfile.customDisplayName : null,
        discordId: socialProfile.discordId || null,
        discordUsername: socialProfile.discordUsername || null,
        discordAvatarUrl: socialProfile.discordAvatarUrl || null,
        discordGuildJoinStatus: socialProfile.discordGuildJoinStatus || null,
        publicProfileVisibility: socialProfile.publicProfileVisibility === "private" ? "private" : "public",
        role: accessRole, isOwner, cmsAccess: isOwner || ["admin", "moderator"].includes(accessRole),
      });
    }
    const bearerToken = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "")?.[1] || "";
    const tokenClaims = bearerToken ? await verifyFirebaseIdToken(auth, bearerToken) : {};
    const steamId64 = uid.slice("steam_".length);
    const authProfile = await auth.getUser(uid).catch(() => null);
    const tokenPersonaName = authProfile?.displayName || (typeof tokenClaims.name === "string" && tokenClaims.name.trim() ? tokenClaims.name.trim() : "Игрок " + uid.slice(-4));
    const tokenAvatar = authProfile?.photoURL || (typeof tokenClaims.picture === "string" && tokenClaims.picture.startsWith("https://") ? tokenClaims.picture : "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/avatars/fe/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg");
    sessionFallbackProfile = {
      ok: true, steamId: steamId64, steamId64,
      personaName: tokenPersonaName, displayName: tokenPersonaName,
      avatar: tokenAvatar, avatarUrl: tokenAvatar,
      role: "player", isOwner: isOwnerUid(uid), cmsAccess: CMS_OWNER_IDS.has(steamId64),
    };
    const profileRef = db.collection("users").doc(uid);
    await ensurePublicId(db, FieldValue, uid).catch(() => {});
    await recordAccess(db, FieldValue, uid, clientIp(req)).catch(() => {});
    let snapshot = await profileRef.get().catch((error) => {
      console.warn("Steam profile Firestore read unavailable:", error?.message || "unknown error");
      return null;
    });
    if (!snapshot?.exists) {
      userDirectory.upsert({ uid, steamId64, personaName: tokenPersonaName, displayName: tokenPersonaName, avatarUrl: tokenAvatar, role: CMS_OWNER_IDS.has(steamId64) ? "owner" : "user", lastSeenAt: new Date().toISOString() });
      return res.status(200).json(sessionFallbackProfile);
    }
    // Retry incomplete profiles after a cooldown; failed Steam requests must not
    // be recorded as successful syncs or trigger another request on every page load.
    const profileData = snapshot.data() || {};
    const hasDisplayName = typeof profileData.displayName === "string" &&
      profileData.displayName.trim().length > 0 && profileData.displayName !== "Steam Player";
    const hasAvatar = typeof profileData.avatarUrl === "string" && profileData.avatarUrl.startsWith("https://");
    const syncedAt = profileData.steamSyncedAt?.toMillis?.() || 0;
    const attemptedAt = profileData.steamProfileAttemptAt?.toMillis?.() || 0;
    const retryAfterMs = 5 * 60 * 1000;
    const refreshAfterMs = 24 * 60 * 60 * 1000;
    const missingProfileData = !hasDisplayName || !hasAvatar;
    const shouldRetryMissingData = missingProfileData && Date.now() - attemptedAt >= retryAfterMs;
    const shouldRefreshExistingData = !missingProfileData && Date.now() - syncedAt >= refreshAfterMs;
    if (shouldRetryMissingData || shouldRefreshExistingData) {
      await profileRef.set({ steamProfileAttemptAt: FieldValue.serverTimestamp() }, { merge: true }).catch((error) => console.warn("Steam profile retry marker deferred:", error?.message || "unknown error"));
      const fresh = await getSteamProfile(uid.slice("steam_".length));
      const update = {};
      if (fresh?.displayName) update.displayName = fresh.displayName;
      if (fresh?.avatarUrl) update.avatarUrl = fresh.avatarUrl;
      if (fresh?.displayName || fresh?.avatarUrl) {
        update.steamSyncedAt = FieldValue.serverTimestamp();
        await profileRef.set(update, { merge: true }).catch((error) => console.warn("Steam profile Firestore update deferred:", error?.message || "unknown error"));
        await auth.updateUser(uid, {
          ...(fresh.displayName ? { displayName: fresh.displayName } : {}),
          ...(fresh.avatarUrl ? { photoURL: fresh.avatarUrl } : {}),
        }).catch(() => {});
        userDirectory.upsert({ uid, steamId64: uid.slice("steam_".length), personaName: update.displayName || sessionFallbackProfile.personaName, displayName: update.displayName || sessionFallbackProfile.personaName, avatarUrl: update.avatarUrl || sessionFallbackProfile.avatarUrl, role: CMS_OWNER_IDS.has(uid.slice("steam_".length)) ? "owner" : (profileData.role || "user"), lastSeenAt: new Date().toISOString() });
        recordUserEvent({ steamId64: uid.slice("steam_".length), personaName: update.displayName || sessionFallbackProfile.personaName, status: "success", action: "profile_sync", message: "Профиль Steam синхронизирован." });
      }
      snapshot = await profileRef.get().catch(() => snapshot);
      if (!fresh?.displayName && !fresh?.avatarUrl) recordUserEvent({ steamId64: uid.slice("steam_".length), personaName: sessionFallbackProfile.personaName, status: "error", action: "profile_sync", message: "Не удалось получить ник и аватар Steam.", details: "steam_profile_unavailable" });
    }
    const steamIdOfUser = uid.slice("steam_".length);
    const cmsAccess = CMS_OWNER_IDS.has(steamIdOfUser) || snapshot.data()?.role === "admin";
    const { role: _storedRole, knownIps: _knownIps, ...visibleProfile } = snapshot.data();
    const linkedDiscord = [...discordLinksMemory.values()].find((link) => link.uid === uid);
    const responseProfile = {
      ...sessionFallbackProfile,
      ...visibleProfile,
      ok: true,
      personaName: typeof visibleProfile.displayName === "string" && visibleProfile.displayName.trim() ? visibleProfile.displayName : sessionFallbackProfile.personaName,
      avatar: typeof visibleProfile.avatarUrl === "string" ? visibleProfile.avatarUrl : sessionFallbackProfile.avatar,
      ...(linkedDiscord ? { discordId: linkedDiscord.discordId, discordUsername: linkedDiscord.username, discordAvatarUrl: linkedDiscord.avatarUrl, discordGuildJoinStatus: linkedDiscord.guildJoinStatus } : {}),
      role: isOwnerUid(uid) ? "owner" : "player", isOwner: isOwnerUid(uid), cmsAccess,
    };
    steamProfileMemory.set(uid, { profile: responseProfile, expiresAt: Date.now() + steamProfileMemoryTtlMs });
    return res.status(200).json(responseProfile);
  } catch (error) {
    if (error?.message === "banned") return res.status(403).json({ error: "banned" });
    if (authenticatedUid) {
      const cached = steamProfileMemory.get(authenticatedUid);
      if (cached && cached.expiresAt > Date.now()) return res.status(200).json(cached.profile);
      const linkedDiscord = [...discordLinksMemory.values()].find((link) => link.uid === authenticatedUid);
      return res.status(200).json({
        ...(sessionFallbackProfile || { ok: true, steamId: authenticatedUid.slice(6), steamId64: authenticatedUid.slice(6), personaName: "Steam Player", displayName: "Steam Player", avatar: "", avatarUrl: "", role: "player", isOwner: isOwnerUid(authenticatedUid), cmsAccess: CMS_OWNER_IDS.has(authenticatedUid.slice(6)) }),
        ...(linkedDiscord ? { discordId: linkedDiscord.discordId, discordUsername: linkedDiscord.username, discordAvatarUrl: linkedDiscord.avatarUrl, discordGuildJoinStatus: linkedDiscord.guildJoinStatus } : {}),
      });
    }
    return res.status(401).json({ error: "unauthorized" });
  }
});

app.get("/admin/orders", async (req, res) => {
  let uid;
  try { uid = await authenticatedSteamUid(req); } catch { return res.status(401).json({ error: "unauthorized" }); }
  if (!isOwnerUid(uid)) return res.sendStatus(403);
  try {
    if (req.supabaseIdentity) {
      if (!supabaseAdminOrders) return res.status(503).json({ error: "admin_orders_unavailable" });
      const orders = await supabaseAdminOrders.listOrders({ limit: 100 });
      return res.status(200).json({ orders });
    }
    const snapshot = await db.collection("orders").orderBy("createdAt", "desc").limit(100).get();
    const orders = snapshot.docs.map((doc) => {
      const data = doc.data() || {};
      return {
        id: doc.id, userId: data.userId || null, steamId64: data.steamId64 || null,
        displayName: data.displayName || "Steam Player", product: data.product || "unknown",
        amount: Number.isFinite(data.amount) ? data.amount : null, currency: data.currency || "RUB",
        status: data.status || "unknown", paymentMode: data.paymentMode || "provider",
        isTest: data.isTest === true, paymentMethod: data.paymentMethod || null,
        createdAt: data.createdAt?.toDate?.()?.toISOString?.() || null,
        paidAt: data.paidAt?.toDate?.()?.toISOString?.() || null,
        vipStatus: data.vipStatus || null,
        vipExpiresAt: data.vipExpiresAt?.toDate?.()?.toISOString?.() || null,
        vipPeriodStartsAt: data.vipPeriodStartsAt?.toDate?.()?.toISOString?.() || null,
        vipPeriodEndsAt: data.vipPeriodEndsAt?.toDate?.()?.toISOString?.() || null,
        vipPermanent: data.vipPermanent === true,
        vipReason: data.vipReason || null,
        vipRevocationReason: data.vipRevocationReason || null,
      };
    });
    return res.status(200).json({ orders });
  } catch (error) {
    console.error("Admin orders list failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "admin_orders_unavailable" });
  }
});

app.post("/admin/orders/test-vip", async (req, res) => {
  let adminUid;
  try { adminUid = await authenticatedSteamUid(req); } catch { return res.status(401).json({ error: "unauthorized" }); }
  if (!isOwnerUid(adminUid)) return res.sendStatus(403);
  let vipPersonaName = "Steam Player";
  const steamId64 = String(req.body?.steamId64 || "");
  const duration = ["10d", "14d"].includes(req.body?.duration) ? req.body.duration : "";
  const reason = typeof req.body?.reason === "string" ? req.body.reason.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 300) : "";
  if (!duration) return res.status(400).json({ error: "invalid_duration" });
  if (reason.length < 3) return res.status(400).json({ error: "reason_required" });
  if (!/^\d{17}$/.test(steamId64) ||
      BigInt(steamId64) < 76561197960265728n ||
      BigInt(steamId64) > 76561202255233023n) {
    return res.status(400).json({ error: "invalid_steam_id" });
  }
  try {
    const isSupabaseSession = Boolean(req.supabaseIdentity);
    if (isSupabaseSession && (!supabasePayments || !supabaseCarbonVipBridge)) {
      return res.status(503).json({ error: "test_order_unavailable" });
    }
    const carbonOnline = isSupabaseSession
      ? await supabaseCarbonVipBridge.isOnline()
      : await carbonVipBridge.isOnline();
    if (CARBON_SYNC_SECRET.length < 32 || !carbonOnline) {
      return res.status(503).json({ error: "carbon_bridge_offline" });
    }
    if (req.supabaseIdentity && supabasePayments) {
      const grantId = crypto.randomUUID();
      await supabasePayments.createOwnerTestOrder({
        userId: req.supabaseIdentity.id, orderId: grantId, steamId64,
        displayName: vipPersonaName, reason, duration,
      });
      let grant;
      try {
        grant = await supabasePayments.adminGrantVip({
          steamId64, actorUid: adminUid, grantId, duration, reason, durationMs: getVipDurationMs(),
        });
      } catch (error) {
        await supabasePayments.deleteOwnerTestOrder(grantId).catch((cleanupError) =>
          console.error("Could not remove interrupted owner test order:", cleanupError?.message || "unknown error"));
        throw error;
      }
      if (grant.error) {
        await supabasePayments.deleteOwnerTestOrder(grantId).catch((error) =>
          console.error("Could not remove rejected owner test order:", error?.message || "unknown error"));
        if (grant.error === "user_not_found") return res.status(404).json({ error: "user_not_found" });
        const status = ["vip_suspended", "vip_already_active", "vip_already_permanent", "vip_grant_pending"].includes(grant.error) ? 409 : 503;
        return res.status(status).json({ error: grant.error });
      }
      vipPersonaName = grant.displayName || "Rusty.Lub Player";
      await supabasePayments.updateOwnerTestOrder({
        orderId: grantId, steamId64, displayName: vipPersonaName, reason, duration,
        expiresAt: grant.expiresAt || null, permanent: grant.permanent === true,
      }).catch((error) => console.error("Could not refresh owner test order details:", error?.message || "unknown error"));
      try {
        await sendVipDiscordLog({
          action: "VIP поставлен в очередь", steamId64, displayName: vipPersonaName,
          duration: grant.permanent ? "Навсегда" : `${getVipDurationDays()} дней`, reason,
          occurredAt: new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }),
        });
      } catch (discordError) {
        console.error("[VIP-DISCORD] Could not publish VIP queued event:", discordError?.message || "unknown error");
      }
      recordUserEvent({ steamId64, personaName: vipPersonaName, status: "success", action: "vip_grant",
        message: grant.permanent ? "Выдан постоянный VIP." : "Выдача VIP поставлена в очередь.",
        details: { duration, expiresAt: grant.expiresAt, reason } });
      return res.status(202).json({ ok: true, orderId: grantId, steamId64, status: "paid", vipStatus: "grant_pending", duration, permanent: grant.permanent, expiresAt: grant.expiresAt, isTest: true });
    }
    const uid = "steam_" + steamId64;
    const profileSnapshot = await db.collection("users").doc(uid).get();
    if (!profileSnapshot.exists) return res.status(404).json({ error: "user_not_found" });
    const profile = profileSnapshot.data() || {};
    const displayName = String(profile.customDisplayName || profile.displayName || "Rusty.Lub Player").slice(0, 64);
    const orderId = crypto.randomUUID();
    const orderRef = db.collection("orders").doc(orderId);
    const entitlementSnapshot = await db.collection("entitlements").where("userId", "==", uid).limit(20).get();
    const existing = [...entitlementSnapshot.docs].sort((a, b) =>
      (b.data()?.permanent === true ? Number.MAX_SAFE_INTEGER : (b.data()?.expiresAt?.toMillis?.() || 0)) -
      (a.data()?.permanent === true ? Number.MAX_SAFE_INTEGER : (a.data()?.expiresAt?.toMillis?.() || 0)))[0];
    const entitlementRef = existing?.ref || db.collection("entitlements").doc(uid);
    const grantResult = await db.runTransaction(async (transaction) => {
      const entitlement = await transaction.get(entitlementRef);
      const current = entitlement.exists ? entitlement.data() || {} : {};
      if (current.status === "suspended" ||
          (current.status === "revoke_pending" && ["suspended", "revoked"].includes(current.revokeToStatus))) {
        throw new Error("vip_suspended");
      }
      const currentExpiry = current.expiresAt?.toMillis?.();
      const permanent = current.permanent === true;
      const period = permanent ? null : calculateVipPeriod(currentExpiry, Date.now(), getVipDurationMs());
      const periodStartsAt = period ? Timestamp.fromMillis(period.startsAtMs) : null;
      const expiry = period ? Timestamp.fromMillis(period.endsAtMs) : null;
      transaction.create(orderRef, {
        userId: uid, steamId64, displayName, product: "vip_queue_pass_10d",
        amount: 0, currency: "RUB", status: "paid", paymentMode: "owner_test",
        isTest: true, paymentMethod: "owner_test", createdAt: FieldValue.serverTimestamp(),
        paidAt: FieldValue.serverTimestamp(), vipStatus: "grant_pending", vipExpiresAt: expiry,
        vipPeriodStartsAt: periodStartsAt, vipPeriodEndsAt: expiry, vipPermanent: permanent, vipReason: reason,
      });
      transaction.set(entitlementRef, {
        userId: uid, steamId64, displayName, orderId, lastOrderId: orderId,
        status: "grant_pending", ...(permanent ? { expiresAt: FieldValue.delete() } : { expiresAt: expiry }), permanent, source: "owner_test_order",
        actionType: "grant", actionReason: reason, actionActor: adminUid, actionId: orderId, actionDurationDays: permanent ? null : getVipDurationDays(),
        revokeToStatus: FieldValue.delete(), processingToken: FieldValue.delete(),
        processingUntil: FieldValue.delete(), lastDeliveryError: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
        ...(entitlement.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
      }, { merge: true });
      return { expiresAt: expiry?.toDate?.()?.toISOString?.() || null, permanent };
    });
    return res.status(201).json({ ok: true, orderId, steamId64, status: "paid", vipStatus: "grant_pending", expiresAt: grantResult.expiresAt, permanent: grantResult.permanent, isTest: true });
  } catch (error) {
    if (error?.message === "vip_suspended") return res.status(409).json({ error: "vip_suspended" });
    console.error("Owner test VIP order failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "test_order_failed" });
  }
});

const adminVipUsersCache = new Map();
const buildOwnerVipRows = () => [...CMS_OWNER_IDS].map((steamId64) => ({
  steamId64, nickname: steamId64 === "76561199180387602" ? "[EAC]{CHEATER} Rusty.Lub" : "Owner",
  registeredAt: null, lastAuthorizedAt: null, vipStatus: null, expiresAt: null, vipExpiresAt: null, vipActive: false,
  vipRemainingMs: null, vipPermanent: false, vipProcessingUntil: null, vipDeliveryError: null,
}));
app.get("/admin/users", async (req, res) => {
  let uid;
  try {
    uid = await authenticatedSteamUid(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isOwnerUid(uid)) return res.sendStatus(403);

  const rawCursor = typeof req.query.cursor === "string" ? req.query.cursor : "";
  const cacheKey = rawCursor || "__first_page__";
  if (rawCursor && !/^steam_\d{17}$/.test(rawCursor)) {
    return res.status(400).json({ error: "invalid_cursor" });
  }

  try {
    const pageSize = 200;
    if (req.supabaseIdentity) {
      if (!supabaseAuth?.listAdminUsers) return res.status(503).json({ error: "admin_users_unavailable" });
      const allUsers = await supabaseAuth.listAdminUsers();
      const cursorIndex = rawCursor ? allUsers.findIndex((row) => row.uid === rawCursor) : -1;
      if (rawCursor && cursorIndex < 0) return res.status(400).json({ error: "invalid_cursor" });
      const startIndex = rawCursor ? cursorIndex + 1 : 0;
      const page = allUsers.slice(startIndex, startIndex + pageSize);
      let users = page.map((row) => ({
        steamId64: row.steamId64,
        nickname: row.steamId64 === "76561199180387602" ? "[EAC]{CHEATER} Rusty.Lub" : (row.displayName || "Steam Player"),
        registeredAt: row.createdAt || null,
        lastAuthorizedAt: row.lastIpAt || null,
        vipStatus: row.vipStatus || null,
        expiresAt: row.vipExpiresAt || null,
        vipExpiresAt: row.vipExpiresAt || null,
        vipPermanent: row.vipPermanent === true,
        vipProcessingUntil: row.vipProcessingUntil || null,
        vipDeliveryError: row.vipDeliveryError || null,
      }));
      if (!rawCursor) {
        const existing = new Set(users.map((row) => row.steamId64));
        users = [...buildOwnerVipRows().filter((row) => !existing.has(row.steamId64)), ...users];
      }
      const nextCursor = allUsers.length > startIndex + pageSize ? page[page.length - 1]?.uid || null : null;
      return res.status(200).json({ users, nextCursor });
    }
    let usersQuery = db.collection("users")
      .orderBy(FieldPath.documentId())
      .limit(pageSize);
    if (rawCursor) usersQuery = usersQuery.startAfter(rawCursor);
    const snapshot = await usersQuery.get();
    const entitlementSnapshot = await db.collection("entitlements")
      .where("status", "in", ["active", "grant_pending", "revoke_pending", "expired", "revoked"])
      .limit(1000).get();
    const entitlementByUser = new Map();
    for (const entitlementDoc of entitlementSnapshot.docs) {
      const entitlement = entitlementDoc.data() || {};
      const current = entitlementByUser.get(entitlement.userId);
      const expiry = entitlement.permanent === true ? Number.MAX_SAFE_INTEGER : (entitlement.expiresAt?.toMillis?.() || 0);
      const priority = ({ active: 5, grant_pending: 4, revoke_pending: 3, expired: 2, revoked: 1 })[entitlement.status] || 0;
      if (!current || priority > current.priority || (priority === current.priority && expiry > current.expiry)) {
        entitlementByUser.set(entitlement.userId, {
          status: entitlement.status || "unknown",
          priority,
          expiresAt: entitlement.expiresAt?.toDate?.()?.toISOString?.() || null,
          permanent: entitlement.permanent === true,
          vipActive: entitlement.status === "active" && (entitlement.permanent === true || (entitlement.expiresAt?.toMillis?.() || 0) > Date.now()),
          vipRemainingMs: entitlement.permanent === true ? null : Math.max(0, (entitlement.expiresAt?.toMillis?.() || 0) - Date.now()),
          processingUntil: entitlement.processingUntil?.toDate?.()?.toISOString?.() ||
            (entitlement.status === "grant_pending" && entitlement.updatedAt?.toMillis
              ? new Date(entitlement.updatedAt.toMillis() + 60_000).toISOString() : null),
          deliveryError: typeof entitlement.lastDeliveryError === "string" ? entitlement.lastDeliveryError : null,
          expiry,
        });
      }
    }
    let users = await Promise.all(snapshot.docs.map(async (document) => {
      const data = document.data() || {};
      let authUser = null;
      try { authUser = await auth.getUser(document.id); } catch {}
      const registeredAt = data.createdAt?.toDate?.()?.toISOString?.() ||
        (authUser?.metadata?.creationTime ? new Date(authUser.metadata.creationTime).toISOString() : null);
      const lastAuthorizedAt = data.lastLoginAt?.toDate?.()?.toISOString?.() ||
        (authUser?.metadata?.lastSignInTime ? new Date(authUser.metadata.lastSignInTime).toISOString() : null);
      const steamId64 = typeof data.steamId64 === "string" ? data.steamId64 :
        (typeof data.steamId === "string" ? data.steamId : document.id.replace(/^steam_/, ""));
      const nickname = CMS_OWNER_IDS.has(steamId64) && steamId64 === "76561199180387602" ? "[EAC]{CHEATER} Rusty.Lub" :
        (typeof data.displayName === "string" && data.displayName.trim()
          ? data.displayName.trim()
          : (typeof authUser?.displayName === "string" ? authUser.displayName : "Steam Player"));
      const vip = entitlementByUser.get(document.id) || null;
      return {
        steamId64, nickname, registeredAt, lastAuthorizedAt,
        vipStatus: vip?.status || null,
        expiresAt: vip?.expiresAt || null,
        vipExpiresAt: vip?.expiresAt || null,
        vipActive: vip?.vipActive === true,
        vipRemainingMs: vip?.vipRemainingMs ?? null,
        vipPermanent: vip?.permanent === true,
        vipProcessingUntil: vip?.processingUntil || null,
        vipDeliveryError: vip?.deliveryError || null,
      };
    }));
    if (!rawCursor) {
      const existing = new Set(users.map((row) => row.steamId64));
      users = [...buildOwnerVipRows().filter((row) => !existing.has(row.steamId64)), ...users];
    }
    const result = { users, nextCursor: snapshot.size === pageSize ? snapshot.docs[snapshot.docs.length - 1].id : null };
    adminVipUsersCache.set(cacheKey, result);
    if (adminVipUsersCache.size > 20) adminVipUsersCache.delete(adminVipUsersCache.keys().next().value);
    return res.status(200).json(result);
  } catch (error) {
    console.error("Admin user list failed:", error?.message || "unknown error");
    if (req.supabaseIdentity) return res.status(503).json({ error: "admin_users_unavailable" });
    const cached = adminVipUsersCache.get(cacheKey);
    if (cached) return res.status(200).json({ ...cached, quotaExceeded: true, stale: true });
    return res.status(200).json({ users: rawCursor ? [] : buildOwnerVipRows(), nextCursor: null, quotaExceeded: true });
  }
});

app.get("/admin/users/:steamId64/vip-status", async (req, res) => {
  let adminUid;
  try {
    adminUid = await authenticatedSteamUid(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isOwnerUid(adminUid)) return res.sendStatus(403);

  const steamId64 = String(req.params.steamId64 || "");
  if (!/^\d{17}$/.test(steamId64) ||
      BigInt(steamId64) < 76561197960265728n ||
      BigInt(steamId64) > 76561202255233023n) {
    return res.status(400).json({ error: "invalid_steam_id" });
  }
  try {
    if (req.supabaseIdentity && supabasePayments) {
      const entitlement = await supabasePayments.getAdminVipStatus(steamId64);
      return res.status(200).json(entitlement || { status: null, expiresAt: null });
    }
    const snapshot = await db.collection("entitlements")
      .where("userId", "==", "steam_" + steamId64).limit(20).get();
    const latest = [...snapshot.docs].sort((a, b) =>
      (b.data()?.permanent === true ? Number.MAX_SAFE_INTEGER : (b.data()?.expiresAt?.toMillis?.() || 0)) -
      (a.data()?.permanent === true ? Number.MAX_SAFE_INTEGER : (a.data()?.expiresAt?.toMillis?.() || 0)))[0];
    if (!latest) return res.status(200).json({ status: null, expiresAt: null });
    const data = latest.data() || {};
    return res.status(200).json({
      status: data.status || "unknown",
      permanent: data.permanent === true,
      expiresAt: data.expiresAt?.toDate?.()?.toISOString?.() || null,
    });
  } catch (error) {
    console.error("Admin VIP status lookup failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "admin_vip_status_failed" });
  }
});

app.post("/admin/users/:steamId64/vip-grant", async (req, res) => {
  let vipPersonaName = "Steam Player";
  let adminUid;
  try { adminUid = await authenticatedSteamUid(req); } catch { return res.status(401).json({ error: "unauthorized" }); }
  if (!isOwnerUid(adminUid)) return res.sendStatus(403);

  const steamId64 = String(req.params.steamId64 || "");
  if (!/^\d{17}$/.test(steamId64) ||
      BigInt(steamId64) < 76561197960265728n ||
      BigInt(steamId64) > 76561202255233023n) return res.status(400).json({ error: "invalid_steam_id" });

  const duration = req.body?.duration === "permanent" ? "permanent" : ["10d", "14d"].includes(req.body?.duration) ? req.body.duration : "";
  const reason = typeof req.body?.reason === "string" ? req.body.reason.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 300) : "";
  if (!duration) return res.status(400).json({ error: "invalid_duration" });
  if (reason.length < 3) return res.status(400).json({ error: "reason_required" });
  const isSupabaseSession = Boolean(req.supabaseIdentity);
  if (isSupabaseSession && (!supabasePayments || !supabaseCarbonVipBridge)) {
    return res.status(503).json({ error: "admin_vip_grant_unavailable" });
  }
  try {
    const carbonOnline = isSupabaseSession
      ? await supabaseCarbonVipBridge.isOnline()
      : await carbonVipBridge.isOnline();
    if (CARBON_SYNC_SECRET.length < 32 || !carbonOnline) {
      return res.status(503).json({ error: "carbon_bridge_offline" });
    }
  } catch {
    return res.status(503).json({ error: "carbon_bridge_offline" });
  }

  try {
    if (req.supabaseIdentity) {
      const grantId = crypto.randomUUID();
      const grant = await supabasePayments.adminGrantVip({
        steamId64, actorUid: adminUid, grantId, duration, reason, durationMs: getVipDurationMs(),
      });
      if (grant.error === "user_not_found") return res.status(404).json({ error: "user_not_found" });
      if (grant.error) {
        const status = ["vip_suspended", "vip_already_permanent", "vip_grant_pending"].includes(grant.error) ? 409 : 503;
        return res.status(status).json({ error: grant.error });
      }
      vipPersonaName = grant.displayName || "Rusty.Lub Player";
      try {
        await sendVipDiscordLog({
          action: "VIP поставлен в очередь", steamId64, displayName: vipPersonaName,
          duration: grant.permanent ? "Навсегда" : `${getVipDurationDays()} дней`, reason,
          occurredAt: new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }),
        });
      } catch (discordError) {
        console.error("[VIP-DISCORD] Could not publish VIP queued event:", discordError?.message || "unknown error");
      }
      recordUserEvent({
        steamId64, personaName: vipPersonaName, status: "success", action: "vip_grant",
        message: grant.permanent ? "Выдан постоянный VIP." : "Выдача VIP поставлена в очередь.",
        details: { duration, expiresAt: grant.expiresAt, reason },
      });
      return res.status(202).json({
        ok: true, steamId64, status: "grant_pending", duration,
        permanent: grant.permanent, expiresAt: grant.expiresAt,
      });
    }

    const uid = "steam_" + steamId64;
    const profileSnapshot = await db.collection("users").doc(uid).get();
    if (!profileSnapshot.exists) return res.status(404).json({ error: "user_not_found" });
    const profile = profileSnapshot.data() || {};
    const displayName = String(profile.customDisplayName || profile.displayName || "Rusty.Lub Player").slice(0, 64);
    vipPersonaName = displayName;
    const entitlements = await db.collection("entitlements").where("userId", "==", uid).limit(20).get();
    const existing = [...entitlements.docs].sort((a, b) =>
      (b.data()?.permanent === true ? Number.MAX_SAFE_INTEGER : (b.data()?.expiresAt?.toMillis?.() || 0)) -
      (a.data()?.permanent === true ? Number.MAX_SAFE_INTEGER : (a.data()?.expiresAt?.toMillis?.() || 0)))[0];
    const entitlementRef = existing?.ref || db.collection("entitlements").doc(uid);
    const grantId = crypto.randomUUID();
    const auditRef = db.collection("adminVipGrants").doc(grantId);

    let grantedPermanent = false;
    const expiresAt = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(entitlementRef);
      const current = snapshot.exists ? snapshot.data() : {};
      if (current.status === "suspended" ||
          (current.status === "revoke_pending" && ["suspended", "revoked"].includes(current.revokeToStatus))) throw new Error("vip_suspended");
      const nowMs = Date.now();
      if (current.status === "active" && duration !== "permanent" &&
          (current.permanent === true || (current.expiresAt?.toMillis?.() || 0) > nowMs)) {
        throw new Error("vip_already_active");
      }
      const processingUntil = current.processingUntil?.toMillis?.();
      const updatedAtMs = current.updatedAt?.toMillis?.();
      const pendingUntil = Number.isFinite(processingUntil)
        ? processingUntil
        : (Number.isFinite(updatedAtMs) ? updatedAtMs + 60_000 : 0);
      if (current.status === "grant_pending" && pendingUntil > nowMs) {
        throw new Error("vip_grant_pending");
      }
      const currentExpiry = current.expiresAt?.toMillis?.();
      const permanent = duration === "permanent" || current.permanent === true;
      grantedPermanent = permanent;
      const base = Number.isFinite(currentExpiry) && currentExpiry > Date.now() ? currentExpiry : Date.now();
      const grantDurationMs = getVipDurationDays() * 86400000;
      const nextExpiry = permanent ? null : Timestamp.fromMillis(base + grantDurationMs);
      const entitlementData = {
        actionDurationDays: permanent ? null : grantDurationMs / 86400000,
        userId: uid, steamId64, displayName,
        orderId: grantId, lastOrderId: grantId,
        status: "grant_pending", permanent,
        actionType: "grant", actionReason: reason, actionActor: adminUid, actionId: grantId,
        actionDurationLabel: permanent ? "Навсегда" : `${getVipDurationDays()} дней`,
        ...(permanent ? { expiresAt: FieldValue.delete() } : { expiresAt: nextExpiry }),
        revokeToStatus: FieldValue.delete(), processingToken: FieldValue.delete(),
        processingUntil: FieldValue.delete(), lastDeliveryError: FieldValue.delete(),
        source: "admin_manual", adminGrantedBy: adminUid,
        updatedAt: FieldValue.serverTimestamp(),
        ...(snapshot.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
      };
      transaction.set(entitlementRef, entitlementData, { merge: true });
      transaction.set(auditRef, {
        grantId, adminUid, targetUserId: uid, steamId64, displayName,
        duration, durationDays: permanent ? null : grantDurationMs / 86400000,
        permanent, expiresAt: nextExpiry, reason, source: "admin_manual",
        createdAt: FieldValue.serverTimestamp(),
      });
      return nextExpiry?.toDate?.().toISOString?.() || null;
    });
    try {
      await sendVipDiscordLog({
        action: "VIP поставлен в очередь",
        steamId64, displayName,
        duration: grantedPermanent ? "Навсегда" : `${getVipDurationDays()} дней`,
        reason,
        occurredAt: new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }),
      });
    } catch (discordError) {
      console.error("[VIP-DISCORD] Could not publish VIP queued event:", discordError?.message || "unknown error");
    }
    recordUserEvent({ steamId64, personaName: vipPersonaName, status: "success", action: "vip_grant", message: grantedPermanent ? "Выдан постоянный VIP." : "Выдача VIP поставлена в очередь.", details: { duration, expiresAt, reason } });
    return res.status(202).json({ ok: true, steamId64, status: "grant_pending", duration, permanent: grantedPermanent, expiresAt });
  } catch (error) {
    recordUserEvent({ steamId64, personaName: vipPersonaName, status: "error", action: "vip_grant", message: "Не удалось выдать VIP.", details: error?.message || "admin_vip_grant_failed" });
    if (error?.message === "vip_suspended") return res.status(409).json({ error: "vip_suspended" });
    if (error?.message === "vip_grant_pending") return res.status(409).json({ error: "vip_grant_pending" });
    if (error?.message === "vip_already_active") return res.status(409).json({ error: "vip_already_active" });
    if (error?.message === "vip_already_permanent") return res.status(409).json({ error: "vip_already_permanent" });
    console.error("Admin VIP grant failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "admin_vip_grant_failed" });
  }
});

app.post("/admin/users/:steamId64/vip-revoke", async (req, res) => {
  let adminUid;
  try { adminUid = await authenticatedSteamUid(req); } catch { return res.status(401).json({ error: "unauthorized" }); }
  if (!isOwnerUid(adminUid)) return res.sendStatus(403);
  const steamId64 = String(req.params.steamId64 || "");
  if (!/^\d{17}$/.test(steamId64) ||
      BigInt(steamId64) < 76561197960265728n || BigInt(steamId64) > 76561202255233023n) return res.status(400).json({ error: "invalid_steam_id" });
  const reason = typeof req.body?.reason === "string" ? req.body.reason.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 300) : "";
  if (reason.length < 3) return res.status(400).json({ error: "reason_required" });
  if (CARBON_SYNC_SECRET.length < 32 || !await carbonVipBridge.isOnline()) return res.status(503).json({ error: "carbon_bridge_offline" });
  try {
    if (req.supabaseIdentity && supabasePayments) {
      const actionId = crypto.randomUUID();
      const result = await supabasePayments.adminRevokeVip({ steamId64, actorUid: adminUid, actionId, reason });
      if (result.error === "user_not_found") return res.status(404).json({ error: "user_not_found" });
      if (result.error === "vip_not_active") return res.status(409).json({ error: "vip_not_active" });
      if (result.error) return res.status(503).json({ error: "admin_vip_revoke_failed" });
      return res.status(202).json({ ok: true, steamId64, status: "revoke_pending", actionId, affected: result.affected });
    }
    const uid = "steam_" + steamId64;
    const profile = await db.collection("users").doc(uid).get();
    if (!profile.exists) return res.status(404).json({ error: "user_not_found" });
    const data = profile.data() || {};
    const displayName = String(data.customDisplayName || data.displayName || "Rusty.Lub Player").slice(0, 64);
    const entitlements = await db.collection("entitlements").where("userId", "==", uid).get();
    const candidates = entitlements.docs.filter((doc) =>
      ["active", "grant_pending", "revoke_pending"].includes(doc.data()?.status));
    if (!candidates.length) return res.status(409).json({ error: "vip_not_active" });
    const actionId = crypto.randomUUID();
    const revokedCount = await db.runTransaction(async (transaction) => {
      const snapshots = await Promise.all(candidates.map((doc) => transaction.get(doc.ref)));
      const currentRecords = snapshots
        .map((snapshot, index) => ({ snapshot, ref: candidates[index].ref }))
        .filter(({ snapshot }) => snapshot.exists &&
          ["active", "grant_pending", "revoke_pending"].includes(snapshot.data()?.status));
      if (!currentRecords.length) throw new Error("vip_not_active");

      for (const [index, { snapshot, ref }] of currentRecords.entries()) {
        const current = snapshot.data() || {};
        transaction.update(ref, {
          status: "revoke_pending", revokeToStatus: "revoked",
          actionDurationLabel: current.permanent === true ? "Навсегда" :
            (Number(current.actionDurationDays) > 0 ? Number(current.actionDurationDays) + " дней" : getVipDurationDays() + " дней"),
          permanent: false, actionType: index === 0 ? "revoke" : "revoke_linked", actionReason: reason,
          actionActor: adminUid, actionId, displayName, steamId64,
          processingToken: FieldValue.delete(), processingUntil: FieldValue.delete(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      transaction.create(db.collection("adminVipRevocations").doc(actionId), {
        actionId, adminUid, targetUserId: uid, steamId64, displayName,
        affectedEntitlements: currentRecords.map(({ ref }) => ref.id),
        affectedCount: currentRecords.length,
        reason, source: "admin_manual", createdAt: FieldValue.serverTimestamp(),
      });
      return currentRecords.length;
    });
    return res.status(202).json({ ok: true, steamId64, status: "revoke_pending", actionId, affected: revokedCount });
  } catch (error) {
    if (error?.message === "vip_not_active") return res.status(409).json({ error: "vip_not_active" });
    console.error("Admin VIP revoke failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "admin_vip_revoke_failed" });
  }
});

app.post("/auth/steam/profile", async (req, res) => {
  try {
    const uid = await authenticatedSteamUid(req);
    const displayName = typeof req.body?.customDisplayName === "string" ? req.body.customDisplayName.trim() : "";
    if (displayName.length < 2 || displayName.length > 24) {
      return res.status(400).json({ error: "invalid_display_name" });
    }
    if (req.supabaseIdentity) {
      if (!supabaseAuth) return res.status(503).json({ error: "profile_unavailable" });
      await supabaseAuth.updateAppUserProfile(req.supabaseIdentity.id, { customDisplayName: displayName });
      return res.status(200).json({ ok: true, customDisplayName: displayName });
    }
    await db.collection("users").doc(uid).set({
      customDisplayName: displayName,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return res.status(200).json({ ok: true, customDisplayName: displayName });
  } catch (error) {
    if (req.supabaseIdentity) {
      console.error("Supabase custom profile update failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "profile_unavailable" });
    }
    return res.status(401).json({ error: "unauthorized" });
  }
});

app.post("/auth/steam/exchange", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  if (!req.is("application/json")) return res.sendStatus(415);

  const code = req.body?.code;
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]{40,50}$/.test(code)) {
    return res.status(400).json({ error: "invalid_code" });
  }

  const ref = db.collection(EXCHANGE_COLLECTION).doc(sha256(code));
  const memoryEntry = steamExchangeCodes.get(sha256(code));
  if (memoryEntry) {
    // Keep the entry (marked used) so the Firestore copy cannot be replayed.
    const usable = !memoryEntry.used && memoryEntry.expiresAt > Date.now();
    memoryEntry.used = true;
    void ref.delete().catch(() => {});
    return usable ? res.status(200).json({ customToken: memoryEntry.customToken }) : res.status(401).json({ error: "code_expired_or_used" });
  }
  try {
    const customToken = await withTimeout(db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return null;
      const data = snapshot.data();
      if (!data?.expiresAt || data.expiresAt.toMillis() <= Date.now() ||
          typeof data.customToken !== "string") {
        transaction.delete(ref);
        return null;
      }
      transaction.delete(ref);
      return data.customToken;
    }), 5000, "Steam code exchange");

    if (!customToken) return res.status(401).json({ error: "code_expired_or_used" });
    return res.status(200).json({ customToken });
  } catch (error) {
    console.error("Steam token exchange failed:", error?.message || "unknown error");
    return res.status(500).json({ error: "exchange_failed" });
  }
});


app.post("/auth/discord/start", async (req, res) => {
  let activitySteamId64 = "";
  const frontendOrigin = resolveDiscordFrontendOrigin(req, FRONTEND_ORIGINS, FRONTEND_ORIGIN);
  if (!frontendOrigin) {
    console.warn("[DISCORD-LINK] Untrusted browser origin rejected", {
      origin: req.headers.origin || null,
      referer: req.headers.referer || null,
      allowedOrigins: FRONTEND_ORIGINS,
    });
    return res.status(403).type("text/plain").send("Discord linking request came from an untrusted website.");
  }
  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    return res.redirect(303, frontendOrigin + "/account?discordError=not_configured");
  }
  try {
    const uid = await authenticatedSteamUid(req, true);
    activitySteamId64 = uid.slice("steam_".length);
    const state = crypto.randomBytes(32).toString("base64url");
    if (discordAuthStatesMemory.size >= 2000) {
      const now = Date.now();
      for (const [key, value] of discordAuthStatesMemory) if (value.expiresAt <= now) discordAuthStatesMemory.delete(key);
      if (discordAuthStatesMemory.size >= 2000) {
        return res.status(429).type("text/plain").send("Too many pending Discord authorization attempts.");
      }
    }
    discordAuthStatesMemory.set(state, { uid, frontendOrigin, supabaseUserId: req.supabaseIdentity?.id || null, expiresAt: Date.now() + 5 * 60 * 1000 });
    setDiscordStateCookie(res, state);
    recordUserEvent({ steamId64: activitySteamId64, status: "success", action: "discord_link", message: "Начата привязка Discord." });
    return res.redirect(303, buildDiscordAuthorizeUrl(state));
  } catch (error) {
    if (activitySteamId64) recordUserEvent({ steamId64: activitySteamId64, status: "error", action: "discord_link", message: "Не удалось начать привязку Discord.", details: error?.message || "link_start_failed" });
    const reason = error?.message === "unauthorized" ? "unauthorized" : "link_start_failed";
    return res.redirect(303, frontendOrigin + "/account?discordError=" + reason);
  }
});

app.get("/auth/discord/callback", async (req, res) => {
  let frontendOrigin = FRONTEND_ORIGIN;
  let activitySteamId64 = "";
  const fail = (reason = "link_failed") => {
    if (activitySteamId64) recordUserEvent({ steamId64: activitySteamId64, status: "error", action: "discord_link", message: "Не удалось привязать Discord.", details: reason });
    clearDiscordStateCookie(res);
    return res.redirect(303, frontendOrigin + "/account?discordError=" + encodeURIComponent(reason));
  };
  try {
    const state = parseCookies(req.headers.cookie)[DISCORD_STATE_COOKIE];
    if (!state || typeof req.query.state !== "string" || req.query.state !== state || typeof req.query.code !== "string") {
      return fail("state_invalid");
    }
    const stateData = discordAuthStatesMemory.get(state);
    discordAuthStatesMemory.delete(state);
    if (!stateData || stateData.expiresAt <= Date.now() ||
        !/^steam_\d{17}$/.test(stateData.uid || "") || !FRONTEND_ORIGINS.includes(stateData.frontendOrigin)) {
      return fail("state_expired");
    }
    frontendOrigin = stateData.frontendOrigin;
    const uid = stateData.uid;
    activitySteamId64 = uid.slice("steam_".length);

    const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(DISCORD_CLIENT_ID + ":" + DISCORD_CLIENT_SECRET).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: req.query.code,
        redirect_uri: DISCORD_REDIRECT_URI,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!tokenResponse.ok) return fail("token_exchange_failed");
    const tokenData = await tokenResponse.json();
    if (typeof tokenData.access_token !== "string") return fail("token_exchange_failed");

    const userResponse = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: "Bearer " + tokenData.access_token, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!userResponse.ok) return fail("profile_fetch_failed");
    const discordUser = await userResponse.json();
    if (!/^\d{17,20}$/.test(String(discordUser.id || "")) || typeof discordUser.username !== "string") {
      return fail("profile_invalid");
    }

    const discordId = String(discordUser.id);
    const existingMemoryLink = discordLinksMemory.get(discordId);
    if (existingMemoryLink && existingMemoryLink.uid !== uid) return fail("already_linked");
    const guildJoin = await addDiscordUserToGuild(discordId, tokenData.access_token);
    const profileRef = db.collection("users").doc(uid);
    const linkRef = db.collection("discordLinks").doc(discordId);
    const username = String(discordUser.global_name || discordUser.username).slice(0, 80);
    const avatarUrl = typeof discordUser.avatar === "string"
      ? "https://cdn.discordapp.com/avatars/" + discordId + "/" + discordUser.avatar + ".png?size=128"
      : null;

    if (stateData.supabaseUserId && supabaseAuth) {
      try {
        await supabaseAuth.linkDiscordAccount(activitySteamId64, discordId, username, avatarUrl, guildJoin.status, DISCORD_GUILD_ID || null);
      } catch (error) {
        if (error?.message === "discord_already_linked") return fail("already_linked");
        console.error("Supabase Discord link save failed:", error?.message || "unknown error");
        return fail("link_failed");
      }
      for (const [existingId, existing] of discordLinksMemory) if (existing.uid === uid && existingId !== discordId) discordLinksMemory.delete(existingId);
      const linkRecord = { discordId, uid, username, avatarUrl, guildJoinStatus: guildJoin.status, linkedAt: new Date().toISOString() };
      discordLinksMemory.set(discordId, linkRecord);
      appendLocalBackup(DISCORD_LINK_BACKUP, linkRecord);
      const cachedProfile = steamProfileMemory.get(uid);
      steamProfileMemory.set(uid, { profile: { ...(cachedProfile?.profile || { steamId: activitySteamId64, steamId64: activitySteamId64, displayName: "Steam Player" }), discordId, discordUsername: username, discordAvatarUrl: avatarUrl, discordGuildJoinStatus: guildJoin.status }, expiresAt: Date.now() + steamProfileMemoryTtlMs });
      recordUserEvent({ steamId64: activitySteamId64, personaName: steamProfileMemory.get(uid)?.profile?.displayName || "Steam Player", status: "success", action: "discord_link", message: "Discord успешно привязан.", details: { discordUsername: username, guildJoinStatus: guildJoin.status } });
      clearDiscordStateCookie(res);
      return res.redirect(303, frontendOrigin + "/account?discordLinked=1&discordGuildJoin=" + encodeURIComponent(guildJoin.status));
    }

    const previousLink = [...discordLinksMemory.entries()].find(([, value]) => value.uid === uid);
    if (previousLink && previousLink[0] !== discordId) discordLinksMemory.delete(previousLink[0]);
    const linkRecord = { discordId, uid, username, avatarUrl, guildJoinStatus: guildJoin.status, linkedAt: new Date().toISOString() };
    discordLinksMemory.set(discordId, linkRecord);
    appendLocalBackup(DISCORD_LINK_BACKUP, linkRecord);
    const cachedProfile = steamProfileMemory.get(uid);
    steamProfileMemory.set(uid, { profile: { ...(cachedProfile?.profile || { steamId: uid.slice(6), steamId64: uid.slice(6), displayName: "Steam Player" }), discordId, discordUsername: username, discordAvatarUrl: avatarUrl, discordGuildJoinStatus: guildJoin.status }, expiresAt: Date.now() + steamProfileMemoryTtlMs });
    const persistLink = db.runTransaction(async (transaction) => {
      const [profileSnapshot, linkSnapshot] = await Promise.all([transaction.get(profileRef), transaction.get(linkRef)]);
      if (linkSnapshot.exists && linkSnapshot.data()?.uid !== uid) throw new Error("discord_already_linked");
      const previousDiscordId = profileSnapshot.data()?.discordId;
      if (previousDiscordId && previousDiscordId !== discordId) {
        const previousRef = db.collection("discordLinks").doc(String(previousDiscordId));
        const previousSnapshot = await transaction.get(previousRef);
        if (previousSnapshot.exists && previousSnapshot.data()?.uid === uid) transaction.delete(previousRef);
      }
      transaction.set(linkRef, { uid, linkedAt: FieldValue.serverTimestamp() });
      transaction.set(profileRef, {
        discordId, discordUsername: username, discordAvatarUrl: avatarUrl,
        discordLinkedAt: FieldValue.serverTimestamp(), discordGuildJoinStatus: guildJoin.status,
        ...(DISCORD_GUILD_ID ? { discordGuildId: DISCORD_GUILD_ID } : {}),
        ...(guildJoin.status === "joined" ? { discordGuildJoinedAt: FieldValue.serverTimestamp() } : { discordGuildJoinedAt: FieldValue.delete() }),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });
    try {
      await withFirestoreTimeout(persistLink, "discord_link_write");
    } catch (error) {
      if (error?.message === "discord_already_linked") {
        discordLinksMemory.delete(discordId);
        return fail("already_linked");
      }
      console.warn("Discord link saved in memory; Firestore update deferred:", error?.message || "unknown error");
    }
    recordUserEvent({ steamId64: activitySteamId64, personaName: steamProfileMemory.get(uid)?.profile?.displayName || "Steam Player", status: "success", action: "discord_link", message: "Discord успешно привязан.", details: { discordUsername: username, guildJoinStatus: guildJoin.status } });
    clearDiscordStateCookie(res);
    return res.redirect(303, frontendOrigin + "/account?discordLinked=1&discordGuildJoin=" + guildJoin.status);
  } catch (error) {
    console.error("Discord account linking failed:", error?.message || "unknown error");
    return fail(error?.message === "discord_already_linked" ? "already_linked" : "link_failed");
  }
});

app.post("/auth/discord/unlink", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  let activitySteamId64 = "";
  try {
    const uid = await authenticatedSteamUid(req);
    activitySteamId64 = uid.slice("steam_".length);
    if (req.supabaseIdentity && supabaseAuth?.unlinkDiscordAccount) {
      await supabaseAuth.unlinkDiscordAccount(activitySteamId64);
      for (const [discordId, link] of discordLinksMemory) if (link.uid === uid) discordLinksMemory.delete(discordId);
      const cachedProfile = steamProfileMemory.get(uid);
      if (cachedProfile?.profile) {
        const profile = { ...cachedProfile.profile };
        for (const key of ["discordId", "discordUsername", "discordAvatarUrl", "discordGuildJoinStatus"]) delete profile[key];
        steamProfileMemory.set(uid, { ...cachedProfile, profile });
      }
      recordUserEvent({ steamId64: activitySteamId64, status: "success", action: "discord_link", message: "Discord отвязан от аккаунта." });
      return res.status(200).json({ ok: true });
    }
    const profileRef = db.collection("users").doc(uid);
    await db.runTransaction(async (transaction) => {
      const profile = await transaction.get(profileRef);
      const discordId = profile.data()?.discordId;
      if (discordId) {
        const linkRef = db.collection("discordLinks").doc(String(discordId));
        const link = await transaction.get(linkRef);
        if (link.exists && link.data()?.uid === uid) transaction.delete(linkRef);
        transaction.update(profileRef, {
          discordId: FieldValue.delete(),
          discordUsername: FieldValue.delete(),
          discordAvatarUrl: FieldValue.delete(),
          discordLinkedAt: FieldValue.delete(),
          discordGuildId: FieldValue.delete(),
          discordGuildJoinStatus: FieldValue.delete(),
          discordGuildJoinedAt: FieldValue.delete(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    });
    recordUserEvent({ steamId64: activitySteamId64, status: "success", action: "discord_link", message: "Discord отвязан от аккаунта." });
    return res.status(200).json({ ok: true });
  } catch (error) {
    if (activitySteamId64) recordUserEvent({ steamId64: activitySteamId64, status: "error", action: "discord_link", message: "Не удалось отвязать Discord.", details: error?.message || "discord_unlink_failed" });
    return res.status(401).json({ error: "unauthorized" });
  }
});

const readCachedServerStatus = createCachedServerStatusReader(async () => {
  const response = await sendRconCommand("serverinfo", 4500);
  return parseRustServerInfo(response);
}, { ttlMs: 10_000 });

app.get("/public/server-status", async (_req, res) => {
  try {
    const status = await readCachedServerStatus();
    res.setHeader("Cache-Control", "public, max-age=20, stale-while-revalidate=10");
    return res.status(200).json(status);
  } catch {
    return res.status(503).json({ online: null, available: false });
  }
});



const RUST_STATS_INGEST_SECRET = process.env.RUST_STATS_INGEST_SECRET || "";
const RUST_STATS_COLLECTION = "rustStatsPlayers";
const RUST_STATS_WIPES_COLLECTION = "rustStatsWipes";
const RUST_STATS_META_DOC = db.collection("rustStatsMeta").doc("current");
const publicStatsCache = new Map();

function validSteamId64(value) {
  return typeof value === "string" && /^7656119\d{10}$/.test(value);
}

function safePlayerName(value) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 64) : "";
}

function statsIncrement(data, field, amount = 1) {
  data[field] = FieldValue.increment(amount);
}

function addPlayerStatsUpdate(transaction, playerId, displayName, wipeId, deltas, publicStatsEnabled = false) {
  const lifetimeRef = db.collection(RUST_STATS_COLLECTION).doc(playerId);
  const wipeRef = db.collection(RUST_STATS_WIPES_COLLECTION).doc(wipeId).collection("players").doc(playerId);
  const updates = [lifetimeRef, wipeRef].map((ref) => ({
    ref,
    data: {
      steamId64: playerId,
      ...(displayName ? { displayName } : {}),
      publicStatsEnabled: publicStatsEnabled === true,
      kills: FieldValue.increment(deltas.kills || 0),
      deaths: FieldValue.increment(deltas.deaths || 0),
      pvpKills: FieldValue.increment(deltas.pvpKills || 0),
      playtimeSeconds: FieldValue.increment(deltas.playtimeSeconds || 0),
      sessions: FieldValue.increment(deltas.sessions || 0),
      resourcesGathered: FieldValue.increment(deltas.resourcesGathered || 0),
      updatedAt: FieldValue.serverTimestamp(),
      lastSeenAt: FieldValue.serverTimestamp(),
    },
  }));
  for (const update of updates) transaction.set(update.ref, update.data, { merge: true });
}

function buildActivityRewardPatch(existing, deltaSeconds, settings, fieldValue) {
  const reward = calculateActivityReward(
    existing?.unrewardedPlaytimeSec,
    deltaSeconds,
    settings?.baseRate ?? 100,
    settings?.multiplier ?? 1,
  );
  return {
    reward,
    patch: {
      unrewardedPlaytimeSec: reward.unrewardedPlaytimeSec,
      activityPoints: fieldValue.increment(reward.amount),
      activityPointsUpdatedAt: fieldValue.serverTimestamp(),
    },
  };
}

// One event carries up to 40 players, which keeps Firestore writes low.
async function addStatsBatch(transaction, players, wipeId, publicStatsByPlayer, eventKey) {
  if (!Array.isArray(players) || players.length < 1 || players.length > 40) throw new Error("invalid_batch");
  const rows = players.map((entry) => {
    if (!validSteamId64(entry?.playerId)) throw new Error("invalid_player_id");
    const refs = [
      db.collection(RUST_STATS_COLLECTION).doc(entry.playerId),
      db.collection(RUST_STATS_WIPES_COLLECTION).doc(wipeId).collection("players").doc(entry.playerId),
    ];
    return { id: entry.playerId, name: safePlayerName(entry.displayName), refs, ...cleanPlayerStats(entry) };
  });
  if (new Set(rows.map((row) => row.id)).size !== rows.length) throw new Error("invalid_batch");
  // Records such as the longest kill need the old value, and all reads come before writes.
  const maxRefs=rows.filter(row=>Object.keys(row.max).length).flatMap(row=>row.refs);
  const readRefs=[...new Map([...rows.map(row=>row.refs[0]),...maxRefs].map(ref=>[ref.path,ref])).values()];
  const previous=readRefs.length?await transaction.getAll(...readRefs):[];
  const before=new Map(previous.map(doc=>[doc.ref.path,doc.data()||{}]));
  const settingsSnapshot=await transaction.get(db.collection("cmsSites").doc("rusty-lub-online").collection("private").doc("settings"));
  const pointsSettings=settingsSnapshot.data()?.activityPoints||{},pointsEnabled=pointsSettings.enabled!==false,baseRate=Number.isFinite(Number(pointsSettings.baseRate))?Number(pointsSettings.baseRate):100,multiplier=[1,1.5,2].includes(Number(pointsSettings.multiplier))?Number(pointsSettings.multiplier):1;
  for (const row of rows) {
    const lifetimeRef = row.refs[0];
    const old = before.get(lifetimeRef.path) || {};
    const activityReward = pointsEnabled
      ? buildActivityRewardPatch(old, row.add.playtimeSeconds || 0, { baseRate, multiplier }, FieldValue)
      : null;
    for (const ref of row.refs) {
      const data = {
        steamId64: row.id,
        ...(row.name ? { displayName: row.name } : {}),
        publicStatsEnabled: publicStatsByPlayer.get(row.id) === true,
        updatedAt: FieldValue.serverTimestamp(),
        lastSeenAt: FieldValue.serverTimestamp(),
      };
      // Zero increments keep the leaderboard's sort fields present on every document.
      for (const key of ["kills", "deaths", "pvpKills", "playtimeSeconds", "resourcesGathered"]) data[key] = FieldValue.increment(row.add[key] || 0);
      for (const [key, amount] of Object.entries(row.add)) data[key] = FieldValue.increment(amount);
      for (const [key, value] of Object.entries(row.max)) data[key] = Math.max(value, Number(before.get(ref.path)?.[key] || 0));
      if (activityReward && ref.path === lifetimeRef.path) Object.assign(data, activityReward.patch);
      transaction.set(ref, data, { merge: true });
    }
    if (activityReward?.reward.amount > 0) {
      const history = lifetimeRef.collection("pointsHistory").doc(String(eventKey) + "-" + row.id);
      transaction.set(history, {
        id: history.id,
        uid: "steam_" + row.id,
        steamId64: row.id,
        type: "playtime",
        amount: activityReward.reward.amount,
        reason: activityReward.reward.hoursToReward + " ч. активной игры",
        createdAt: FieldValue.serverTimestamp(),
      });
    }
  }
}

async function loadPublicStatsConsents(database, playerIds) {
  const snapshots = playerIds.length
    ? await database.getAll(...playerIds.map((id) => database.collection("publicStatsConsents").doc(id)))
    : [];
  return new Map(playerIds.map((id, index) => [
    id,
    snapshots[index].exists && snapshots[index].data()?.enabled === true,
  ]));
}

function statsSecretMatches(value) {
  if (!RUST_STATS_INGEST_SECRET || typeof value !== "string") return false;
  const expected = Buffer.from(RUST_STATS_INGEST_SECRET);
  const actual = Buffer.from(value);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

app.post("/internal/rust-stats/event", async (req, res) => {
  if (!RUST_STATS_INGEST_SECRET) return res.status(503).json({ error: "stats_ingestion_not_configured" });
  if (!statsSecretMatches(req.headers.authorization?.replace(/^Bearer\s+/i, ""))) {
    return res.status(401).json({ error: "unauthorized" });
  }
  const body = req.body || {};
  const eventId = typeof body.eventId === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(body.eventId) ? body.eventId : "";
  const type = typeof body.type === "string" ? body.type : "";
  if (!eventId || !["wipe_prepare", "wipe_start", "session_end", "player_kill", "player_death", "resource_gathered", "stats_batch"].includes(type)) {
    return res.status(400).json({ error: "invalid_event" });
  }
  const eventRef = db.collection("rustStatsEvents").doc(sha256(eventId));
  const batchPlayers = type === "stats_batch" && Array.isArray(body.players) && body.players.length >= 1 && body.players.length <= 40 ? body.players : null;
  if (type === "stats_batch" && (!batchPlayers || !batchPlayers.every((entry) => validSteamId64(entry?.playerId)))) return res.status(400).json({ error: "invalid_batch" });
  if (batchPlayers && new Set(batchPlayers.map((entry) => entry.playerId)).size !== batchPlayers.length) return res.status(400).json({ error: "invalid_batch" });
  if (type === "wipe_start" && (typeof body.wipeId !== "string" || !/^[A-Za-z0-9_-]{6,48}$/.test(body.wipeId))) return res.status(400).json({ error: "invalid_wipe_id" });
  if (type === "wipe_prepare" && (typeof body.wipeId !== "string" || !/^[A-Za-z0-9_-]{6,48}$/.test(body.wipeId) || !["global", "map"].includes(body.wipeKind) || !Number.isFinite(Date.parse(body.startsAt)) || Date.parse(body.startsAt) < Date.now() - 30 * 24 * 60 * 60 * 1000 || Date.parse(body.startsAt) > Date.now() + 180 * 24 * 60 * 60 * 1000)) return res.status(400).json({ error: "invalid_wipe_schedule" });
  if (type === "session_end" && (!Number.isInteger(Number(body.seconds)) || Number(body.seconds) < 0 || Number(body.seconds) > 604800)) return res.status(400).json({ error: "invalid_session_duration" });
  if (type === "resource_gathered" && (!Number.isInteger(Number(body.amount)) || Number(body.amount) < 1 || Number(body.amount) > 1000000)) return res.status(400).json({ error: "invalid_resource_amount" });
  if (supabaseRustStats) {
    try {
      let payload = body;
      let pointsSettings = {};
      if (type === "stats_batch") {
        const settings = {};
        pointsSettings = {
          enabled: settings.enabled !== false,
          baseRate: Number.isFinite(Number(settings.baseRate)) ? Number(settings.baseRate) : 100,
          multiplier: [1, 1.5, 2].includes(Number(settings.multiplier)) ? Number(settings.multiplier) : 1,
        };
        payload = {
          ...body,
          players: batchPlayers.map((entry) => ({
            playerId: entry.playerId,
            displayName: safePlayerName(entry.displayName),
            ...cleanPlayerStats(entry),
          })),
        };
      }
      const result = await supabaseRustStats.ingestEvent({
        eventKey: sha256(eventId),
        eventType: type,
        payload,
        pointsSettings,
      });
      return res.status(202).json({ ok: true, duplicate: result.duplicate === true });
    } catch (error) {
      console.error("Supabase Rust stats event failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "stats_event_failed" });
    }
  }
  const affectedPlayerIds = type === "wipe_start" || type === "wipe_prepare" ? [] : type === "stats_batch" ? [...new Set(batchPlayers.map((entry) => entry.playerId))] : [body.playerId, ...(type === "player_kill" ? [body.victimId] : [])];
  if (type !== "stats_batch" && !validSteamId64(body.playerId) && type !== "wipe_start" && type !== "wipe_prepare") return res.status(400).json({ error: "invalid_player_id" });
  if (type === "player_kill" && !validSteamId64(body.victimId)) return res.status(400).json({ error: "invalid_victim_id" });
  try {
    const publicStatsByPlayer = await loadPublicStatsConsents(db, affectedPlayerIds);
    await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(eventRef);
      if (existing.exists) return;
      if (type === "wipe_prepare") {
        const wipeId = body.wipeId;
        const startsAt = Date.parse(body.startsAt);
        if (!wipeId || !Number.isFinite(startsAt)) throw new Error("invalid_wipe_schedule");
        const wipeRef = db.collection(RUST_STATS_WIPES_COLLECTION).doc(wipeId);
        const existingWipe = await transaction.get(wipeRef);
        const startedAt = existingWipe.exists && existingWipe.data()?.startedAt
          ? existingWipe.data().startedAt
          : Timestamp.fromMillis(startsAt);
        transaction.set(wipeRef, {
          wipeId, kind: body.wipeKind, label: safePlayerName(body.label) || wipeId,
          startedAt, scheduled: true,
        }, { merge: true });
      } else if (type === "wipe_start") {
        const wipeId = typeof body.wipeId === "string" && /^[A-Za-z0-9_-]{6,48}$/.test(body.wipeId) ? body.wipeId : "";
        if (!wipeId) throw new Error("invalid_wipe_id");
        const [current, existingWipe] = await Promise.all([
          transaction.get(RUST_STATS_META_DOC),
          transaction.get(db.collection(RUST_STATS_WIPES_COLLECTION).doc(wipeId)),
        ]);
        const startedAt = existingWipe.exists && existingWipe.data()?.scheduled && existingWipe.data()?.startedAt
          ? existingWipe.data().startedAt
          : Timestamp.now();
        const previousWipeId = current.data()?.currentWipeId;
        if (typeof previousWipeId === "string" && previousWipeId && previousWipeId !== wipeId) {
          transaction.set(db.collection(RUST_STATS_WIPES_COLLECTION).doc(previousWipeId), { endedAt: startedAt }, { merge: true });
        }
        transaction.set(db.collection(RUST_STATS_WIPES_COLLECTION).doc(wipeId), {
          wipeId, kind: body.wipeKind === "global" ? "global" : "map",
          label: safePlayerName(body.label) || wipeId, startedAt, scheduled: false,
        }, { merge: true });
        transaction.set(RUST_STATS_META_DOC, { currentWipeId: wipeId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      } else {
        const current = await transaction.get(RUST_STATS_META_DOC);
        let wipeId = current.data()?.currentWipeId;
        let startTracking = null;
        if (typeof wipeId !== "string" || !wipeId) {
          wipeId = "tracking-" + new Date().toISOString().slice(0, 10).replace(/-/g, "");
          startTracking = () => {
            transaction.set(db.collection(RUST_STATS_WIPES_COLLECTION).doc(wipeId), {
              wipeId, kind: "tracking", label: "Статистика с момента подключения", startedAt: Timestamp.now(),
            }, { merge: true });
            transaction.set(RUST_STATS_META_DOC, { currentWipeId: wipeId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          };
        }
        const playerId = body.playerId;
        const name = safePlayerName(body.displayName);
        if (type === "stats_batch") {
          await addStatsBatch(transaction, batchPlayers, wipeId, publicStatsByPlayer, eventRef.id);
        } else if (type === "session_end") {
          const seconds = Number(body.seconds);
          if (!Number.isInteger(seconds) || seconds < 0 || seconds > 604800) throw new Error("invalid_session_duration");
          if (seconds > 0) addPlayerStatsUpdate(transaction, playerId, name, wipeId, { playtimeSeconds: seconds, sessions: 1 }, publicStatsByPlayer.get(playerId));
        } else if (type === "player_death") {
          addPlayerStatsUpdate(transaction, playerId, name, wipeId, { deaths: 1 }, publicStatsByPlayer.get(playerId));
        } else if (type === "player_kill") {
          const victimId = body.victimId;
          const victimName = safePlayerName(body.victimName);
          if (playerId === victimId) {
            addPlayerStatsUpdate(transaction, playerId, name, wipeId, { deaths: 1 }, publicStatsByPlayer.get(playerId));
          } else {
            addPlayerStatsUpdate(transaction, playerId, name, wipeId, { kills: 1, pvpKills: 1 }, publicStatsByPlayer.get(playerId));
            addPlayerStatsUpdate(transaction, victimId, victimName, wipeId, { deaths: 1 }, publicStatsByPlayer.get(victimId));
          }
        } else if (type === "resource_gathered") {
          const amount = Number(body.amount);
          if (!Number.isInteger(amount) || amount < 1 || amount > 1000000) throw new Error("invalid_resource_amount");
          addPlayerStatsUpdate(transaction, playerId, name, wipeId, { resourcesGathered: amount }, publicStatsByPlayer.get(playerId));
        }
        startTracking?.();
      }
      transaction.create(eventRef, {
        type,
        receivedAt: FieldValue.serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000),
      });
    });
    return res.status(202).json({ ok: true });
  } catch (error) {
    if (error?.message?.startsWith("invalid_")) return res.status(400).json({ error: error.message });
    console.error("Rust stats event failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "stats_event_failed" });
  }
});

app.get("/public/leaderboard",async(_req,res)=>{try{const players=supabaseRustStatsRead?await supabaseRustStatsRead.listLeaderboard({limit:20}):serializeActivityLeaderboard((await db.collection(RUST_STATS_COLLECTION).orderBy("activityPoints","desc").limit(20).get()).docs,safePlayerName);res.setHeader("Cache-Control","public, max-age=30");return res.json({players});}catch{return res.status(503).json({error:"leaderboard_unavailable",players:[]});}});
app.get("/me/activity-points", async (req, res) => {
  let uid;
  try { uid = await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "unauthorized" }); }
  const steamId64 = uid.startsWith("steam_") ? uid.slice(6) : "";
  if (!validSteamId64(steamId64)) return res.status(401).json({ error: "unauthorized" });
  try {
    let pending;
    let points;
    let seasonRank;
    if (req.supabaseIdentity) {
      if (!supabaseRustStatsSessionRead) return res.status(503).json({ error: "activity_points_unavailable" });
      const result = await supabaseRustStatsSessionRead.getActivityPoints(steamId64);
      pending = Math.max(0, Number(result?.unrewardedPlaytimeSec) || 0);
      points = Math.max(0, Number(result?.activityPoints) || 0);
      seasonRank = result?.seasonRank ?? null;
    } else {
      const [snapshot, top] = await Promise.all([
        db.collection(RUST_STATS_COLLECTION).doc(steamId64).get(),
        db.collection(RUST_STATS_COLLECTION).orderBy("activityPoints", "desc").limit(20).get(),
      ]);
      const data = snapshot.data() || {};
      pending = Math.max(0, Number(data.unrewardedPlaytimeSec) || 0);
      points = Math.max(0, Number(data.activityPoints) || 0);
      const rankIndex = top.docs.findIndex((row) => row.id === steamId64);
      seasonRank = rankIndex < 0 ? null : rankIndex + 1;
      await db.collection("users").doc(uid).set({ activityPoints: points, unrewardedPlaytimeSec: pending }, { merge: true });
    }
    const settings = {};
    const baseRate = Number.isFinite(Number(settings.baseRate)) ? Math.max(0, Number(settings.baseRate)) : 100;
    const multiplier = [1, 1.5, 2].includes(Number(settings.multiplier)) ? Number(settings.multiplier) : 1;
    const nextReward = Math.floor(baseRate * multiplier);
    return res.json({
      activityPoints: points, unrewardedPlaytimeSec: pending,
      progress: Math.min(100, Math.floor(pending / 36)),
      remainingMinutes: Math.ceil((3600 - pending) / 60), nextReward, seasonRank,
    });
  } catch (error) {
    console.error("Activity points read failed:", error?.message || "unknown error");
    return res.status(req.supabaseIdentity ? 503 : 401).json({ error: req.supabaseIdentity ? "activity_points_unavailable" : "unauthorized" });
  }
});

app.get("/public/player-stats", async (req, res) => {
  let requesterUid;
  try { requesterUid = await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "owner_access_required" }); }
  if (!isOwnerUid(requesterUid)) return res.status(403).json({ error: "owner_access_required" });
  const scope = req.query.scope === "alltime" ? "alltime" : "current";
  const allowedSort = ["kills", "deaths", "playtimeSeconds", "resourcesGathered", "pvpKills"];
  const sort = allowedSort.includes(String(req.query.sort)) ? String(req.query.sort) : "kills";
  const limit = Math.max(1, Math.min(100, Number.parseInt(String(req.query.limit || "50"), 10) || 50));
  try {
    if (req.supabaseIdentity) {
      if (!supabaseRustStatsSessionRead) return res.status(503).json({ error: "stats_unavailable" });
      const result = await supabaseRustStatsSessionRead.getPublicPlayerStats({ scope, wipeId: typeof req.query.wipeId === "string" ? req.query.wipeId : null, sort, limit });
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json(result);
    }
    let collection;
    let wipeId = "";
    if (scope === "alltime") {
      collection = db.collection(RUST_STATS_COLLECTION);
    } else {
      if (typeof req.query.wipeId === "string" && /^[A-Za-z0-9_-]{6,48}$/.test(req.query.wipeId)) {
        wipeId = req.query.wipeId;
      } else {
        const meta = await RUST_STATS_META_DOC.get();
        wipeId = meta.data()?.currentWipeId || "";
      }
      if (!wipeId) return res.status(200).json({ scope, wipeId: null, consentRequired: true, consentVersion: "public-stats-2026-12-15-v4", players: [] });
      const wipeSnapshot = await db.collection(RUST_STATS_WIPES_COLLECTION).doc(wipeId).get();
      if (!wipeSnapshot.exists) return res.status(200).json({ scope, wipeId, consentRequired: true, consentVersion: "public-stats-2026-12-15-v4", players: [] });
      collection = db.collection(RUST_STATS_WIPES_COLLECTION).doc(wipeId).collection("players");
    }
    const cacheKey = [scope, wipeId, sort, limit].join("|");
    const cached = publicStatsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json(cached.payload);
    }
    let consentRows = [];
    try {
      const consentSnapshot = await db.collection("publicStatsConsents").where("enabled", "==", true).get();
      consentRows = consentSnapshot.docs.map((consent) => [consent.id, consent.data()]);
    } catch (error) {
      console.warn("Public stats consent read using memory cache:", error?.message || "unknown error");
    }
    for (const [steamId64, consent] of publicStatsConsentMemory) {
      consentRows = consentRows.filter(([id]) => id !== steamId64);
      if (consent.enabled === true) consentRows.push([steamId64, consent]);
    }
    const playerSnapshots = await Promise.all(consentRows.map(([steamId64]) => collection.doc(steamId64).get()));
    const rows = playerSnapshots.flatMap((doc, index) => {
      if (!doc.exists) return [];
      const data = doc.data();
      const consent = consentRows[index][1];
      const memoryConsent = publicStatsConsentMemory.get(doc.id);
      if ((memoryConsent ? memoryConsent.enabled !== true : data.publicStatsEnabled !== true) ||
          !Array.isArray(consent.dataCategories) || consent.dataCategories.length === 0) return [];
      const selected = new Set(consent.dataCategories);
      const kills = Number(data.kills || 0);
      const deaths = Number(data.deaths || 0);
      return [{
        ...(selected.has("steamProfileLink") ? { steamId64: doc.id } : {}),
        displayName: selected.has("displayName") ? (safePlayerName(data.displayName) || "Unknown player") : "__anonymous__",
        kills: selected.has("kills") ? kills : null,
        deaths: selected.has("deaths") ? deaths : null,
        kd: selected.has("kd") ? (deaths > 0 ? Number((kills / deaths).toFixed(2)) : kills) : null,
        playtimeSeconds: selected.has("playtimeSeconds") ? Number(data.playtimeSeconds || 0) : null,
        resourcesGathered: selected.has("resourcesGathered") ? Number(data.resourcesGathered || 0) : null,
        pvpKills: selected.has("pvpKills") ? Number(data.pvpKills || 0) : null,
      }];
    });
    rows.sort((a, b) => Number(b[sort] || 0) - Number(a[sort] || 0) || a.displayName.localeCompare(b.displayName));
    const payload = {
      scope,
      wipeId: wipeId || null,
      consentRequired: true,
      consentVersion: "public-stats-2026-12-15-v4",
      players: rows.slice(0, limit),
    };
    if (publicStatsCache.size > 200) publicStatsCache.clear();
    publicStatsCache.set(cacheKey, { expiresAt: Date.now() + 15_000, payload });
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json(payload);
  } catch (error) {
    console.error("Public Rust stats read failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "stats_unavailable" });
  }
});

app.get("/me/player-stats/public-consent", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    const uid = await authenticatedSteamUid(req);
    const steamId64 = uid.slice("steam_".length);
    if (req.supabaseIdentity) {
      if (!supabaseRustStatsSessionRead) return res.status(503).json({ error: "consent_read_failed" });
      const consent = await supabaseRustStatsSessionRead.getPublicStatsConsent(steamId64);
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json(consent);
    }
    const cached = publicStatsConsentMemory.get(steamId64);
    if (cached) {
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json({ enabled: cached.enabled === true, dataCategories: cached.dataCategories || [], documentVersion: cached.documentVersion || null });
    }
    try {
      const snapshot = await withFirestoreTimeout(db.collection("publicStatsConsents").doc(steamId64).get(), "public_stats_consent_read");
      const data = snapshot.data() || {};
      publicStatsConsentMemory.set(steamId64, { steamId64, enabled: data.enabled === true, dataCategories: Array.isArray(data.dataCategories) ? data.dataCategories : [], documentVersion: data.documentVersion || null });
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json({ enabled: data.enabled === true, dataCategories: Array.isArray(data.dataCategories) ? data.dataCategories : [], documentVersion: data.documentVersion || null });
    } catch (error) {
      console.warn("Public stats consent read unavailable; defaulting to private:", error?.message || "unknown error");
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json({ enabled: false, dataCategories: [], documentVersion: null });
    }
  } catch (error) {
    if (req.supabaseIdentity) {
      console.error("Supabase public stats consent read failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "consent_read_failed" });
    }
    return res.status(401).json({ error: "unauthorized" });
  }
});

app.post("/me/player-stats/public-consent", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  if (!req.is("application/json")) return res.sendStatus(415);
  if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "invalid_consent_choice" });
  let uid;
  try { uid = await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "unauthorized" }); }
  const steamId64 = uid.slice("steam_".length);
  const enabled = req.body.enabled;
  const allowedCategories = ["displayName", "steamProfileLink", "kills", "deaths", "kd", "playtimeSeconds", "resourcesGathered", "pvpKills"];
  const requestedCategories = req.body.dataCategories;
  if (requestedCategories !== undefined && (!Array.isArray(requestedCategories) || requestedCategories.length > allowedCategories.length || requestedCategories.some((item) => !allowedCategories.includes(item)))) {
    recordUserEvent({ steamId64, personaName: steamProfileMemory.get(uid)?.profile?.displayName || "Steam Player", status: "error", action: "privacy_update", message: "Настройки публикации не сохранены.", details: "invalid_consent_categories" });
    return res.status(400).json({ error: "invalid_consent_categories" });
  }
  if (enabled && (!Array.isArray(requestedCategories) || requestedCategories.length < 1)) {
    recordUserEvent({ steamId64, personaName: steamProfileMemory.get(uid)?.profile?.displayName || "Steam Player", status: "error", action: "privacy_update", message: "Настройки публикации не сохранены.", details: "invalid_consent_categories" });
    return res.status(400).json({ error: "invalid_consent_categories" });
  }
  const previousData = publicStatsConsentMemory.get(steamId64) || {};
  const dataCategories = enabled
    ? [...new Set(requestedCategories)]
    : (Array.isArray(requestedCategories) ? [...new Set(requestedCategories)] : (Array.isArray(previousData.dataCategories) ? previousData.dataCategories : []));
  const documentVersion = "public-stats-2026-12-15-v4";
  const documentHash = sha256("Отдельное согласие на публикацию. Выбери категории данных самостоятельно: игровой ник; ссылка на профиль Steam (SteamID64); убийства; смерти; K/D; время в игре; собранные ресурсы; PvP-убийства. Разрешённые данные используются только для показа в рейтинге Rusty.Lub; проект не передаёт их третьим лицам для других целей. Согласие добровольное и может быть отозвано здесь в любой момент. Разрешаю публикацию выбранных категорий в публичном рейтинге Rusty.Lub. Получатель — все посетители сайта. Только отмеченные категории; дополнительные ограничения можно направить на почту из Политики конфиденциальности. I separately consent to publication. Select data categories yourself: in-game name; Steam profile link (SteamID64); kills; deaths; K/D; playtime; gathered resources; PvP kills. Permitted data is used only to display the Rusty.Lub leaderboard; the project does not transfer it to third parties for other purposes. Consent is voluntary and can be withdrawn here at any time. I agree to publish the selected categories in the Rusty.Lub public leaderboard. Recipient: all website visitors. Only checked categories are published; additional restrictions can be sent to the contact email in the Privacy Policy.");
  const consent = { steamId64, userId: uid, enabled, dataCategories, documentVersion, documentHash,
    conditions: "Use only for display in the Rusty.Lub public leaderboard; no transfer by the project to third parties for other purposes.",
    publicId: previousData.publicId || crypto.randomUUID(), updatedAt: new Date().toISOString() };
  if (req.supabaseIdentity) {
    if (!supabaseRustStatsSessionRead) return res.status(503).json({ error: "consent_save_failed" });
    try {
      await supabaseRustStatsSessionRead.savePublicStatsConsent({ ...consent, userId: req.supabaseIdentity.id }, enabled ? "granted" : "withdrawn");
    } catch (error) {
      console.error("Supabase public stats consent save failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "consent_save_failed" });
    }
  }
  publicStatsConsentMemory.set(steamId64, consent);
  appendLocalBackup(PUBLIC_STATS_BACKUP, consent);
  recordUserEvent({ steamId64, personaName: steamProfileMemory.get(uid)?.profile?.displayName || "Steam Player", status: "success", action: "privacy_update", message: enabled ? "Публичная статистика включена." : "Публичная статистика отключена.", details: { enabled, dataCategories } });
  publicStatsCache.clear();
  res.setHeader("Cache-Control", "private, no-store");
  res.status(200).json({ ok: true, enabled, dataCategories });
  if (req.supabaseIdentity) return;
  const persistConsent = async () => {
    const consentRef = db.collection("publicStatsConsents").doc(steamId64);
    const consentEventRef = db.collection("publicStatsConsentEvents").doc(crypto.randomUUID());
    const batch = db.batch();
    batch.set(consentRef, {
      userId: uid, steamId64, enabled, dataCategories, documentVersion, documentHash,
      conditions: consent.conditions, publicId: consent.publicId,
      ...(enabled ? { grantedAt: FieldValue.serverTimestamp(), revokedAt: FieldValue.delete() } : { revokedAt: FieldValue.serverTimestamp() }),
      updatedAt: FieldValue.serverTimestamp(), source: "account-public-stats-control",
    }, { merge: true });
    batch.set(consentEventRef, { userId: uid, steamId64, action: enabled ? "granted" : "withdrawn", dataCategories,
      documentVersion, documentHash, conditions: consent.conditions, source: "account-public-stats-control", occurredAt: FieldValue.serverTimestamp() });
    await batch.commit();
    const [lifetime, wipePeriods] = await Promise.all([
      db.collection(RUST_STATS_COLLECTION).doc(steamId64).get(),
      db.collection(RUST_STATS_WIPES_COLLECTION).get(),
    ]);
    const refs = [];
    if (lifetime.exists) refs.push(lifetime.ref);
    const playerSnapshots = await Promise.all(wipePeriods.docs.map((wipe) => wipe.ref.collection("players").doc(steamId64).get()));
    for (const player of playerSnapshots) if (player.exists) refs.push(player.ref);
    for (let offset = 0; offset < refs.length; offset += 450) {
      const updateBatch = db.batch();
      for (const ref of refs.slice(offset, offset + 450)) updateBatch.update(ref, { publicStatsEnabled: enabled, updatedAt: FieldValue.serverTimestamp() });
      await updateBatch.commit();
    }
  };
  void withFirestoreTimeout(persistConsent(), "public_stats_consent_write")
    .catch((error) => console.warn("Public stats consent saved in memory; Firestore update deferred:", error?.message || "unknown error"));
});

const ownStatsCache = new Map();
app.get("/me/player-stats", async (req, res) => {
  let uid;
  try { uid = await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "unauthorized" }); }
  res.setHeader("Cache-Control", "private, no-store");
  try {
    // The SteamID comes from the verified token, never from the request.
    const steamId64 = uid.slice("steam_".length);
    if (req.supabaseIdentity && !supabaseRustStatsSessionRead) return res.status(503).json({ error: "stats_unavailable" });
    const source = req.supabaseIdentity ? "supabase" : "firebase";
    const cached = ownStatsCache.get(steamId64);
    const cachedForSource = cached?.source === source ? cached : null;
    if (cachedForSource && cachedForSource.expiresAt > Date.now()) return res.status(200).json(cachedForSource.payload);
    try {
      const payload = req.supabaseIdentity
        ? await supabaseRustStatsSessionRead.readPlayerStats(steamId64)
        : await readPlayerStats(db, steamId64);
      if (ownStatsCache.size > 2000) ownStatsCache.clear();
      ownStatsCache.set(steamId64, { payload, source, expiresAt: Date.now() + 30_000, staleUntil: Date.now() + 6 * 60 * 60 * 1000 });
      return res.status(200).json(payload);
    } catch (readError) {
      // Quota or network trouble: show the last good numbers from the same storage provider.
      if (cachedForSource && cachedForSource.staleUntil > Date.now()) return res.status(200).json(cachedForSource.payload);
      if (readError?.code === 8 || /RESOURCE_EXHAUSTED|quota/i.test(String(readError?.message || ""))) {
        console.error("Own Rust stats read hit the Firestore quota; serving zeroed stats.");
        return res.status(200).json(emptyPlayerStats(steamId64));
      }
      throw readError;
    }
  } catch (error) {
    console.error("Own Rust stats read failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "stats_unavailable" });
  }
});

app.get("/me/player-stats/rank", async (req, res) => {
  let uid;
  try { uid = await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "unauthorized" }); }
  res.setHeader("Cache-Control", "private, no-store");
  const wipeId = typeof req.query.wipeId === "string" && /^[A-Za-z0-9_-]{6,48}$/.test(req.query.wipeId) ? req.query.wipeId : "";
  if (!wipeId) return res.status(400).json({ error: "invalid_wipe_id" });
  try {
    const steamId64 = uid.slice("steam_".length);
    if (req.supabaseIdentity && !supabaseRustStatsSessionRead) return res.status(503).json({ error: "stats_unavailable" });
    const result = req.supabaseIdentity
      ? await supabaseRustStatsSessionRead.readPlayerRank(steamId64, wipeId)
      : await readPlayerRank(db, steamId64, wipeId);
    return res.status(200).json(result);
  } catch (error) {
    console.error("Rust stats rank read failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "stats_unavailable" });
  }
});

app.get("/public/player-stats/wipes", async (req, res) => {
  let requesterUid;
  try { requesterUid = await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "owner_access_required" }); }
  if (!isOwnerUid(requesterUid)) return res.status(403).json({ error: "owner_access_required" });
  try {
    if (req.supabaseIdentity) {
      if (!supabaseRustStatsSessionRead) return res.status(503).json({ error: "stats_unavailable" });
      const result = await supabaseRustStatsSessionRead.listWipes({ limit: 30 });
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json(result);
    }
    const [snapshot, meta] = await Promise.all([
      db.collection(RUST_STATS_WIPES_COLLECTION).orderBy("startedAt", "desc").limit(31).get(),
      RUST_STATS_META_DOC.get(),
    ]);
    const currentWipeId = meta.data()?.currentWipeId || null;
    const wipes = snapshot.docs.filter((doc) => doc.id !== currentWipeId).slice(0, 30).map((doc) => {
      const data = doc.data();
      return {
        wipeId: doc.id,
        kind: data.kind || "map",
        label: safePlayerName(data.label) || doc.id,
        startedAt: data.startedAt?.toDate?.().toISOString() || null,
      };
    });
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json({ wipes });
  } catch (error) {
    console.error("Rust wipe history read failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "stats_unavailable" });
  }
});

function isVipCheckoutEnabled() {
  return isValidVipRuntimeConfig({
    legalDetailsComplete: LEGAL_DETAILS_COMPLETE,
    merchantId: PLATEGA_MERCHANT_ID,
    plategaSecret: PLATEGA_SECRET,
    plategaApiBase: PLATEGA_API_BASE,
    carbonSyncSecret: CARBON_SYNC_SECRET,
    vipPriceRub: getVipPriceRub(),
    paymentMethod: PLATEGA_PAYMENT_METHOD,
  });
}

function isCarbonBridgeRequest(req) {
  const match = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ""));
  return Boolean(CARBON_SYNC_SECRET && match && constantTimeEqual(CARBON_SYNC_SECRET, match[1]));
}

async function plategaRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      "X-MerchantId": PLATEGA_MERCHANT_ID,
      "X-Secret": PLATEGA_SECRET,
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(10000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("Platega API returned HTTP " + response.status);
  return payload;
}

const legacyCarbonVipBridge = createCarbonVipBridge({ db, FieldValue, Timestamp, durationMs: getVipDurationMs() });
const supabaseCarbonVipBridge = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createSupabaseCarbonVipBridge({ projectUrl: SUPABASE_URL, secretKey: SUPABASE_SECRET_KEY, durationMs: getVipDurationMs() })
  : null;
const carbonVipBridge = {
  recordHeartbeat: async () => {
    const results = await Promise.allSettled([
      supabaseCarbonVipBridge ? supabaseCarbonVipBridge.recordHeartbeat() : Promise.resolve(),
      legacyCarbonVipBridge.recordHeartbeat(),
    ]);
    if (results.every((result) => result.status === "rejected")) throw results[0].reason;
  },
  isOnline: async () => {
    try {
      if (supabaseCarbonVipBridge && await supabaseCarbonVipBridge.isOnline()) return true;
    } catch (error) {
      logCarbonPollDegradation(error, "Supabase heartbeat lookup");
    }
    return legacyCarbonVipBridge.isOnline();
  },
  claimJobs: async (limit = 20) => {
    let supabaseJobs = [];
    if (supabaseCarbonVipBridge) {
      try { supabaseJobs = await supabaseCarbonVipBridge.claimJobs(limit); }
      catch (error) { logCarbonPollDegradation(error, "Supabase job queue"); }
    }
    const remaining = Math.max(0, limit - supabaseJobs.length);
    const legacyJobs = remaining > 0 ? await legacyCarbonVipBridge.claimJobs(remaining) : [];
    return [...supabaseJobs, ...legacyJobs].slice(0, limit);
  },
  listActive: async () => {
    const [supabaseItems, legacyItems] = await Promise.all([
      supabaseCarbonVipBridge ? supabaseCarbonVipBridge.listActive() : [],
      legacyCarbonVipBridge.listActive(),
    ]);
    const bySteamId = new Map();
    for (const item of [...legacyItems, ...supabaseItems]) {
      const current = bySteamId.get(item.steamId64);
      if (!current || item.permanent || (!current.permanent && Date.parse(item.expiresAt || "") > Date.parse(current.expiresAt || ""))) bySteamId.set(item.steamId64, item);
    }
    return [...bySteamId.values()];
  },
  acknowledgeJob: async (payload) => {
    if (supabaseCarbonVipBridge) {
      const result = await supabaseCarbonVipBridge.acknowledgeJob(payload);
      if (result.error !== "job_not_found") return result;
    }
    return legacyCarbonVipBridge.acknowledgeJob(payload);
  },
  getEntitlement: async (id) => {
    if (supabaseCarbonVipBridge) {
      const entitlement = await supabaseCarbonVipBridge.getEntitlement(id);
      if (entitlement) return entitlement;
    }
    const snapshot = await db.collection("entitlements").doc(id).get();
    return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
  },
  markDiscordNotified: async (id, actionId) => {
    if (supabaseCarbonVipBridge && await supabaseCarbonVipBridge.markDiscordNotified(id, actionId)) return true;
    const ref = db.collection("entitlements").doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) return false;
    await ref.set({ discordNotifiedActionId: actionId, discordNotifiedAt: FieldValue.serverTimestamp() }, { merge: true });
    return true;
  },
};

async function processVipQueueWorker() {
  let processed = 0;
  if (supabasePayments) {
    try { processed += await supabasePayments.expireStaleVipOrders(100); }
    catch (error) { console.error("Supabase VIP order expiry failed:", error?.message || "unknown error"); }
  }
  const expired = await db.collection("entitlements").where("status", "==", "active")
    .where("expiresAt", "<=", Timestamp.now()).limit(100).get();
  const staleOrders = await db.collection("orders").where("status", "in", ["creating", "pending"])
    .where("expiresAt", "<=", Timestamp.now()).limit(100).get();
  for (const doc of expired.docs) {
    const expiryActionId = crypto.randomUUID();
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(doc.ref);
      if (!current.exists || current.data()?.status !== "active" ||
          current.data()?.expiresAt?.toMillis?.() > Date.now()) return;
      transaction.update(doc.ref, {
        status: "revoke_pending",
        revokeToStatus: "expired",
        actionType: "expire",
        actionReason: "Истёк срок действия",
        actionId: expiryActionId,
        processingToken: FieldValue.delete(),
        processingUntil: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
    processed += 1;
  }
  for (const orderDoc of staleOrders.docs) {
    const orderLockRef = db.collection("paymentLocks").doc(orderDoc.data()?.userId || "");
    await db.runTransaction(async (transaction) => {
      const stalePromo = orderDoc.data()?.promoCode ? db.collection("promoCodes").doc(orderDoc.data().promoCode) : null;
      const [currentOrder, lock, promoSnapshot] = await Promise.all([
        transaction.get(orderDoc.ref), transaction.get(orderLockRef), stalePromo ? transaction.get(stalePromo) : Promise.resolve(null),
      ]);
      if (!currentOrder.exists || !["creating", "pending"].includes(currentOrder.data()?.status) ||
          currentOrder.data()?.expiresAt?.toMillis?.() > Date.now()) return;
      transaction.update(orderDoc.ref, { status: "expired", updatedAt: FieldValue.serverTimestamp() });
      if (promoSnapshot?.exists) transaction.update(stalePromo, { usedCount: FieldValue.increment(-1), updatedAt: FieldValue.serverTimestamp() });
      if (lock.exists && lock.data()?.orderId === orderDoc.id) transaction.update(orderLockRef, {
        status: "expired", expiresAt: Timestamp.fromMillis(Date.now()), updatedAt: FieldValue.serverTimestamp(),
      });
    });
    processed += 1;
  }
  return processed;
}

function isPlategaCheckoutEnabled() {
  let api;
  try { api = new URL(PLATEGA_API_BASE); } catch { return false; }
  return LEGAL_DETAILS_COMPLETE === true &&
    ["api.eu.payplatform.cc", "api.payplatform.cc"].includes(api.hostname) &&
    api.protocol === "https:" && !api.username && !api.password && api.pathname === "/" && !api.search && !api.hash &&
    Boolean(PLATEGA_MERCHANT_ID && PLATEGA_SECRET) &&
    [2, 3, 11, 12, 13, 14].includes(PLATEGA_PAYMENT_METHOD);
}

function holdBoostMonthOneStock(stock) {
  const value = stock?.month1 ?? stock?.data?.month1 ?? stock?.stock?.month1 ?? null;
  if (value === null || value === undefined) return null;
  if (Number.isInteger(value)) return value;
  if (value && typeof value === "object") {
    for (const key of ["available", "quantity", "count", "stock"]) {
      const number = Number(value[key]);
      if (Number.isFinite(number)) return number;
    }
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

app.get("/discord-boosts/config", async (_req, res) => {
  if (!HOLDBOOST_API_KEY || !isPlategaCheckoutEnabled()) {
    return res.status(200).json({ enabled: false, price: DISCORD_BOOST_PRICE_RUB, currency: "RUB", min: 2, max: 12, step: 2, boostMonths: 1 });
  }
  try {
    const stock = await getDiscordBoostStock(HOLDBOOST_API_KEY);
    const available = holdBoostMonthOneStock(stock);
    return res.status(200).json({
      enabled: available === null || available > 0,
      available: available === null ? null : available,
      price: DISCORD_BOOST_PRICE_RUB, currency: "RUB", min: 2, max: 12, step: 2, boostMonths: 1,
    });
  } catch {
    return res.status(200).json({ enabled: false, price: DISCORD_BOOST_PRICE_RUB, currency: "RUB", min: 2, max: 12, step: 2, boostMonths: 1 });
  }
});

app.post("/discord-boosts/validate-invite", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  if (!req.is("application/json")) return res.sendStatus(415);
  try {
    const invite = normalizeDiscordInvite(req.body?.guildInvite);
    const details = await getDiscordInviteDetails(invite);
    return res.status(200).json(details);
  } catch (error) {
    if (error?.message === "invalid_discord_invite" || error?.message === "discord_invite_not_found") {
      return res.status(400).json({ error: "invalid_discord_invite" });
    }
    console.warn("Discord invite validation failed:", error?.message || "unknown error");
    return res.status(502).json({ error: "discord_invite_validation_unavailable" });
  }
});

app.post("/discord-boosts/orders", async (req, res) => {
  const frontendOrigin = requestFrontendOrigin(req);
  if (!frontendOrigin) return res.sendStatus(403);
  if (!req.is("application/json")) return res.sendStatus(415);
  if (!HOLDBOOST_API_KEY) return res.status(503).json({ error: "holdboost_not_configured" });
  if (!isPlategaCheckoutEnabled()) return res.status(503).json({ error: "payment_not_configured" });
  try {
    const uid = await authenticatedSteamUid(req);
    const amount = validateDiscordBoostAmount(req.body?.amount);
    const guildInvite = normalizeDiscordInvite(req.body?.guildInvite);
    await getDiscordInviteDetails(guildInvite);
    const requestId = req.body?.requestId;
    if (typeof requestId !== "string" || !/^[0-9a-f-]{36}$/i.test(requestId)) return res.status(400).json({ error: "invalid_request_id" });
    if (req.body?.termsVersion !== VIP_TERMS_VERSION) return res.status(400).json({ error: "vip_terms_not_accepted" });

    const stock = await getDiscordBoostStock(HOLDBOOST_API_KEY);
    const available = holdBoostMonthOneStock(stock);
    if (available !== null && available < amount) return res.status(409).json({ error: "boost_stock_unavailable", available });

    if (req.supabaseIdentity && supabaseDiscordBoosts) {
      const userId = req.supabaseIdentity.id;
      const steamId64 = req.supabaseIdentity.steamId64;
      const displayName = String(req.supabaseIdentity.displayName || req.supabaseAppUser?.display_name || "Rusty.Lub Player").slice(0, 64);
      const orderId = crypto.randomUUID();
      const total = amount * DISCORD_BOOST_PRICE_RUB;
      const reservation = await supabaseDiscordBoosts.reserveOrder({
        userId, steamId64, displayName, orderId,
        idempotencyKey: sha256(userId + ":" + requestId),
        requestHash: sha256(JSON.stringify({ userId, requestId, product: "discord_boosts_month1", amount, guildInvite, termsVersion: VIP_TERMS_VERSION })),
        amount: total, boostAmount: amount, guildInvite,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(), termsVersion: VIP_TERMS_VERSION,
      });
      if (reservation.error) return res.status(reservation.error === "supabase_user_not_found" ? 401 : 409).json({ error: reservation.error });
      if (reservation.existing) {
        if (reservation.redirectUrl) return res.status(200).json({ orderId: reservation.orderId, redirectUrl: reservation.redirectUrl });
        return res.status(409).json({ error: "order_creation_in_progress" });
      }
      try {
        const createRequest = buildPlategaCreateRequest({
          amount: total, orderId, steamId64, displayName, paymentMethod: PLATEGA_PAYMENT_METHOD, frontendOrigin,
          description: "Rusty.Lub — Discord Boosts (" + amount + " × 1 month)",
        });
        const providerResponse = await plategaRequest(PLATEGA_API_BASE.replace(/\/$/, "") + "/transaction/process", { method: "POST", body: JSON.stringify(createRequest) });
        if (!isSafePlategaRedirect(providerResponse.redirect) || typeof providerResponse.transactionId !== "string" || !/^[0-9a-f-]{36}$/i.test(providerResponse.transactionId)) throw new Error("Invalid Platega checkout response");
        const redirectUrl = new URL(providerResponse.redirect).toString();
        const finalized = await supabaseDiscordBoosts.finalizeOrder({ userId, orderId, providerTransactionId: providerResponse.transactionId, providerStatus: providerResponse.status || "PENDING", redirectUrl, paymentMethod: PLATEGA_PAYMENT_METHOD });
        if (finalized !== true) throw new Error("Supabase Discord Boost order reservation expired before finalization");
        return res.status(201).json({ orderId, redirectUrl, amount: total, currency: "RUB" });
      } catch (error) {
        await supabaseDiscordBoosts.failOrder({ userId, orderId }).catch(() => null);
        console.error("Supabase Discord Boost payment creation failed:", error?.message || "unknown error");
        return res.status(502).json({ error: "payment_creation_failed" });
      }
    }

    const pending = await db.collection("orders").where("userId", "==", uid).limit(30).get();
    if (pending.docs.some((doc) => ["creating", "pending"].includes(doc.data()?.status) &&
        doc.data()?.expiresAt?.toMillis?.() > Date.now())) {
      return res.status(409).json({ error: "payment_already_pending" });
    }
    const profile = await db.collection("users").doc(uid).get();
    const steamId64 = uid.slice("steam_".length);
    const displayName = String(profile.data()?.customDisplayName || profile.data()?.displayName || "Rusty.Lub Player").slice(0, 64);
    const orderId = crypto.randomUUID();
    const orderRef = db.collection("orders").doc(orderId);
    const idempotencyRef = db.collection("paymentRequests").doc(sha256(uid + ":" + requestId));
    const orderLockRef = db.collection("paymentLocks").doc(uid);
    const total = amount * DISCORD_BOOST_PRICE_RUB;
    const reservation = await db.runTransaction(async (transaction) => {
      const [existing, lock] = await Promise.all([transaction.get(idempotencyRef), transaction.get(orderLockRef)]);
      if (existing.exists) return { existing: true, ...existing.data() };
      if (lock.exists && isCheckoutLockActive(lock.data())) return { locked: true };
      const expiresAt = Timestamp.fromMillis(Date.now() + 60 * 60 * 1000);
      transaction.create(idempotencyRef, { userId: uid, orderId, status: "creating", createdAt: FieldValue.serverTimestamp() });
      transaction.create(orderRef, {
        userId: uid, steamId64, displayName, product: "discord_boosts_month1",
        amount: total, currency: "RUB", boostAmount: amount, boostMonths: 1, guildInvite,
        status: "creating", createdAt: FieldValue.serverTimestamp(), expiresAt,
      });
      transaction.set(orderLockRef, { userId: uid, orderId, status: "creating", expiresAt, updatedAt: FieldValue.serverTimestamp() });
      return { existing: false, orderId };
    });
    if (reservation.locked) return res.status(409).json({ error: "payment_already_pending" });
    if (reservation.existing) {
      if (reservation.redirectUrl) return res.status(200).json({ orderId: reservation.orderId, redirectUrl: reservation.redirectUrl });
      return res.status(409).json({ error: "order_creation_in_progress" });
    }

    try {
      const createRequest = buildPlategaCreateRequest({
        amount: total, orderId, steamId64, displayName,
        paymentMethod: PLATEGA_PAYMENT_METHOD, frontendOrigin,
        description: "Rusty.Lub — Discord Boosts (" + amount + " × 1 month)",
      });
      const providerResponse = await plategaRequest(PLATEGA_API_BASE.replace(/\/$/, "") + "/transaction/process", {
        method: "POST", body: JSON.stringify(createRequest),
      });
      if (!isSafePlategaRedirect(providerResponse.redirect)) throw new Error("Unsafe Platega redirect URL");
      if (typeof providerResponse.transactionId !== "string" || !/^[0-9a-f-]{36}$/i.test(providerResponse.transactionId)) {
        throw new Error("Invalid Platega transaction ID");
      }
      await persistCreatedVipOrder({
        db, orderRef, orderLockRef, idempotencyRef, orderId,
        providerTransactionId: providerResponse.transactionId, providerStatus: providerResponse.status || "PENDING",
        redirectUrl: new URL(providerResponse.redirect).toString(), paymentMethod: PLATEGA_PAYMENT_METHOD, FieldValue,
      });
      return res.status(201).json({ orderId, redirectUrl: providerResponse.redirect, amount: total, currency: "RUB" });
    } catch (error) {
      await db.runTransaction(async (transaction) => {
        const [currentOrder, currentRequest, lock] = await Promise.all([
          transaction.get(orderRef), transaction.get(idempotencyRef), transaction.get(orderLockRef),
        ]);
        if (currentOrder.exists && currentOrder.data()?.status === "creating") transaction.update(orderRef, { status: "creation_failed", updatedAt: FieldValue.serverTimestamp() });
        if (currentRequest.exists) transaction.update(idempotencyRef, { status: "failed", updatedAt: FieldValue.serverTimestamp() });
        if (lock.exists && lock.data()?.orderId === orderId) transaction.update(orderLockRef, {
          status: "failed", expiresAt: Timestamp.fromMillis(Date.now()), updatedAt: FieldValue.serverTimestamp(),
        });
      });
      console.error("Discord boost payment creation failed:", error?.message || "unknown error");
      return res.status(502).json({ error: "payment_creation_failed" });
    }
  } catch (error) {
    if (error?.message === "unauthorized") return res.status(401).json({ error: "unauthorized" });
    if (error?.message === "invalid_boost_amount") return res.status(400).json({ error: "invalid_boost_amount" });
    if (error?.message === "invalid_discord_invite" || error?.message === "discord_invite_not_found") return res.status(400).json({ error: "invalid_discord_invite" });
    if (error?.message === "holdboost_not_configured") return res.status(503).json({ error: "holdboost_not_configured" });
    console.error("Discord boost order reservation failed:", error?.message || "unknown error");
    return res.status(500).json({ error: "order_creation_failed" });
  }
});

app.get("/discord-boosts/orders/:orderId", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    const uid = await authenticatedSteamUid(req);
    if (req.supabaseIdentity && supabaseDiscordBoosts) {
      const order = await supabaseDiscordBoosts.getOrder(req.params.orderId);
      if (!order || order.userId !== req.supabaseIdentity.id) return res.sendStatus(404);
      let delivery = await supabaseDiscordBoosts.getDelivery(order.id);
      if (delivery?.holdBoostOrderId && ["PENDING", "PROCESSING"].includes(delivery.status) && HOLDBOOST_API_KEY) {
        try {
          const provider = await getDiscordBoostOrder({ apiKey: HOLDBOOST_API_KEY, orderId: delivery.holdBoostOrderId });
          const normalized = extractHoldBoostOrder(provider);
          await supabaseDiscordBoosts.updateDelivery({ orderId: order.id, holdBoostOrderId: normalized.orderId || delivery.holdBoostOrderId, status: normalized.status, progress: normalized.progress });
          delivery = { ...delivery, status: normalized.status, progress: normalized.progress };
        } catch (error) { console.warn("HoldBoost status lookup failed:", error?.message || "unknown error"); }
      }
      return res.status(200).json({ orderId: order.id, amount: order.boostAmount, total: order.amount, currency: order.currency, status: order.status, boostStatus: delivery?.status || order.boostStatus || null, progress: delivery?.progress ?? order.boostProgress ?? null });
    }
    const orderRef = db.collection("orders").doc(req.params.orderId);
    const snapshot = await orderRef.get();
    if (!snapshot.exists || snapshot.data()?.userId !== uid || snapshot.data()?.product !== "discord_boosts_month1") {
      return res.sendStatus(404);
    }
    const order = snapshot.data();
    const deliveryRef = db.collection("discordBoostDeliveries").doc(snapshot.id);
    const deliverySnapshot = await deliveryRef.get();
    const delivery = deliverySnapshot.data() || {};
    if (delivery.holdBoostOrderId && ["PENDING", "PROCESSING"].includes(delivery.status) && HOLDBOOST_API_KEY) {
      try {
        const provider = await getDiscordBoostOrder({ apiKey: HOLDBOOST_API_KEY, orderId: delivery.holdBoostOrderId });
        const normalized = extractHoldBoostOrder(provider);
        await deliveryRef.set({ status: normalized.status, progress: normalized.progress, checkedAt: FieldValue.serverTimestamp() }, { merge: true });
        await orderRef.set({ boostStatus: normalized.status, boostProgress: normalized.progress, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        return res.status(200).json({
          orderId: snapshot.id, amount: order.boostAmount, total: order.amount, currency: order.currency,
          status: order.status, boostStatus: normalized.status, progress: normalized.progress,
        });
      } catch (error) {
        console.warn("HoldBoost status lookup failed:", error?.message || "unknown error");
      }
    }
    return res.status(200).json({
      orderId: snapshot.id, amount: order.boostAmount, total: order.amount, currency: order.currency,
      status: order.status, boostStatus: delivery.status || order.boostStatus || null,
      progress: delivery.progress ?? order.boostProgress ?? null,
    });
  } catch (error) {
    return res.status(error?.message === "unauthorized" ? 401 : 500).json({ error: "boost_order_lookup_failed" });
  }
});

const promoCheckAllowed = createRateLimiter({ windowMs: 60_000, max: 15 });

// Shows the discounted price for a code. It does not use the code up.
app.get("/promo/check", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  if (!await promoCheckAllowed(clientIp(req) || "unknown")) return res.status(429).json({ error: "too_many_requests" });
  let activitySteamId64 = "";
  if (/^Bearer\s+/i.test(req.headers.authorization || "")) {
    try { activitySteamId64 = (await authenticatedSteamUid(req)).slice("steam_".length); } catch {}
  }
  const code = normalizePromoCode(String(req.query.code || ""));
  if (!code) return res.status(400).json({ error: "promo_not_found" });
  try {
    const promo = supabasePayments
      ? await supabasePayments.getPromoCode(code)
      : await db.collection("promoCodes").doc(code).get().then((snapshot) => snapshot.exists ? snapshot.data() : null);
    const problem = promoProblem(promo);
    if (problem) {
      if (activitySteamId64) recordUserEvent({ steamId64: activitySteamId64, status: "error", action: "promo_apply", message: "Промокод не применён.", details: problem });
      return res.status(200).json({ valid: false, error: problem });
    }
    if (activitySteamId64) recordUserEvent({ steamId64: activitySteamId64, status: "success", action: "promo_apply", message: "Промокод проверен и принят.", details: { code } });
    return res.status(200).json({ valid: true, code, price: promoPrice(getVipPriceRub(), promo), listPrice: VIP_PRICE_RUB });
  } catch (error) {
    if (activitySteamId64) recordUserEvent({ steamId64: activitySteamId64, status: "error", action: "promo_apply", message: "Не удалось проверить промокод.", details: error?.message || "promo_unavailable" });
    return res.status(503).json({ error: "promo_unavailable" });
  }
});

app.get("/public/site-content", async (_req, res) => {
  try {
    const content = supabaseAdminData
      ? await supabaseAdminData.getSiteContent()
      : await db.collection("siteContent").doc("main").get().then((snapshot) => snapshot.data());
    res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
    return res.status(200).json(sanitizeSiteContent(content));
  } catch {
    return res.status(503).json({ error: "content_unavailable" });
  }
});

app.get("/vip/config", async (_req, res) => {
  const price = getVipPriceRub();
  const saleActive = price > 0 && price < VIP_PRICE_RUB;
  return res.status(200).json({
    enabled: isVipCheckoutEnabled() && await carbonVipBridge.isOnline(),
    price: price > 0 ? price : null,
    listPrice: Number.isInteger(VIP_PRICE_RUB) && VIP_PRICE_RUB > 0 ? VIP_PRICE_RUB : null,
    saleEndsAt: saleActive ? new Date(VIP_SALE_END_AT).toISOString() : null,
    currency: "RUB",
    durationDays: getVipDurationDays(),
  });
});

app.get("/me/orders", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    const uid = await authenticatedSteamUid(req);
    if (req.supabaseIdentity && supabasePayments) {
      const orders = await supabasePayments.listUserOrders(req.supabaseIdentity.id, { limit: 30 });
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json({ orders });
    }
    const snapshot = await db.collection("orders").where("userId", "==", uid).orderBy("createdAt", "desc").limit(30).get();
    const orders = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json({ orders });
  } catch (error) {
    return res.status(error?.message === "unauthorized" ? 401 : 503).json({ error: "orders_unavailable" });
  }
});

app.post("/me/orders/:orderId/support", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  const orderId = String(req.params.orderId || "");
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return res.status(400).json({ error: "invalid_order_id" });
  const subject = typeof req.body?.subject === "string"
    ? req.body.subject.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 100) : "";
  const description = typeof req.body?.message === "string"
    ? req.body.message.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 1800) : "";
  if (subject.length < 3 || description.length < 10) {
    return res.status(400).json({ error: "support_message_required" });
  }
  try {
    const uid = await authenticatedSteamUid(req);
    const message = subject + "\n\n" + description;
    if (req.supabaseIdentity && supabasePayments) {
      const order = await supabasePayments.getOrder(orderId);
      if (!order || order.userId !== req.supabaseIdentity.id) return res.sendStatus(404);
      if (!String(order.product || "").startsWith("vip_queue_pass")) return res.status(400).json({ error: "unsupported_order_product" });
      if (!supabaseAdminOrders) return res.status(503).json({ error: "order_support_unavailable" });
      const result = await supabaseAdminOrders.addMessage({
        orderId, authorUid: req.supabaseIdentity.id, role: "customer", type: "public", message,
      });
      if (!result?.ok) return res.status(result?.error === "order_not_found" ? 404 : 503).json({ error: result?.error || "support_request_failed" });
      return res.status(201).json({ ok: true, orderId });
    }
    const orderRef = db.collection("orders").doc(orderId);
    const snapshot = await orderRef.get();
    if (!snapshot.exists || snapshot.data()?.userId !== uid) return res.sendStatus(404);
    const order = snapshot.data() || {};
    if (!String(order.product || "").startsWith("vip_queue_pass")) return res.status(400).json({ error: "unsupported_order_product" });
    const createdAt = new Date();
    const item = { type: "public", message, author: uid, role: "customer", createdAt };
    await orderRef.collection("adminMessages").add(item);
    const replies = Array.isArray(order.customerReplies) ? order.customerReplies : [];
    await orderRef.update({
      customerReplies: [...replies.slice(-49), item],
      updatedAt: FieldValue.serverTimestamp(),
    });
    return res.status(201).json({ ok: true, orderId });
  } catch (error) {
    return res.status(error?.message === "unauthorized" ? 401 : 503).json({ error: "support_request_failed" });
  }
});

app.get("/me/support/chats", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try { await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "unauthorized" }); }
  if (!req.supabaseIdentity || !supabaseSupportChats) return res.status(401).json({ error: "supabase_auth_required" });
  try {
    const type = ["order", "user"].includes(String(req.query.type || "")) ? String(req.query.type) : null;
    const conversations = await supabaseSupportChats.listUserConversations(req.supabaseIdentity.id, type);
    return res.status(200).json({ conversations });
  } catch { return res.status(503).json({ error: "support_chats_unavailable" }); }
});

app.post("/me/support/chats", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try { await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "unauthorized" }); }
  if (!req.supabaseIdentity || !supabaseSupportChats) return res.status(401).json({ error: "supabase_auth_required" });
  const subject = typeof req.body?.subject === "string" ? req.body.subject.trim().slice(0, 120) : "";
  const message = typeof req.body?.message === "string" ? req.body.message.trim().slice(0, 2000) : "";
  if (subject.length < 3 || !message) return res.status(400).json({ error: "message_required" });
  try {
    const result = await supabaseSupportChats.createUserConversation({ userId: req.supabaseIdentity.id, subject, message });
    return result?.ok ? res.status(201).json(result) : res.status(400).json({ error: result?.error || "support_chat_create_failed" });
  } catch { return res.status(503).json({ error: "support_chats_unavailable" }); }
});

app.post("/me/orders/:orderId/support-chat", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  if (!req.supabaseIdentity || !supabaseSupportChats) return res.status(401).json({ error: "supabase_auth_required" });
  const orderId = String(req.params.orderId || "");
  const subject = typeof req.body?.subject === "string" ? req.body.subject.trim().slice(0, 120) : "Обращение по заказу";
  const message = typeof req.body?.message === "string" ? req.body.message.trim().slice(0, 2000) : "";
  if (!/^[0-9a-f-]{36}$/i.test(orderId) || !message) return res.status(400).json({ error: "invalid_support_message" });
  try {
    const result = await supabaseSupportChats.createOrderConversation({ userId: req.supabaseIdentity.id, orderId, subject, message });
    return result?.ok ? res.status(201).json(result) : res.status(result?.error === "order_not_found" ? 404 : 400).json({ error: result?.error || "support_chat_failed" });
  } catch { return res.status(503).json({ error: "support_chats_unavailable" }); }
});

app.get("/me/support/chats/:conversationId", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try { await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "unauthorized" }); }
  if (!req.supabaseIdentity || !supabaseSupportChats) return res.status(401).json({ error: "supabase_auth_required" });
  try {
    const conversation = await supabaseSupportChats.getConversation(req.params.conversationId, req.supabaseIdentity.id);
    if (!conversation) return res.sendStatus(404);
    const messages = await supabaseSupportChats.getMessages(conversation.id);
    return res.status(200).json({ conversation, messages });
  } catch { return res.status(503).json({ error: "support_chats_unavailable" }); }
});

app.post("/me/support/chats/:conversationId/messages", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try { await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "unauthorized" }); }
  if (!req.supabaseIdentity || !supabaseSupportChats) return res.status(401).json({ error: "supabase_auth_required" });
  const message = typeof req.body?.message === "string" ? req.body.message.trim().slice(0, 2000) : "";
  if (!message) return res.status(400).json({ error: "message_required" });
  try {
    const conversation = await supabaseSupportChats.getConversation(req.params.conversationId, req.supabaseIdentity.id);
    if (!conversation) return res.sendStatus(404);
    if (conversation.status === "closed") return res.status(409).json({ error: "conversation_closed" });
    const result = await supabaseSupportChats.sendMessage({ conversationId: conversation.id, userId: req.supabaseIdentity.id, role: "customer", message });
    return res.status(201).json({ message: result });
  } catch { return res.status(503).json({ error: "support_message_failed" }); }
});

app.get("/vip/me", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    const uid = await authenticatedSteamUid(req);
    if (req.supabaseIdentity && supabasePayments) {
      const entitlement = await supabasePayments.getVipEntitlement(req.supabaseIdentity.id, req.supabaseIdentity.steamId64);
      return res.status(200).json({ entitlement });
    }
    const snapshot = await db.collection("entitlements").where("userId", "==", uid).limit(20).get();
    const items = snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id, status: data.status || "unknown",
        expiresAt: data.expiresAt?.toDate?.().toISOString() || null,
        permanent: data.permanent === true && ["active", "grant_pending"].includes(data.status),
      };
    }).sort((a, b) => Number(b.permanent) - Number(a.permanent) ||
      String(b.expiresAt || "").localeCompare(String(a.expiresAt || "")));
    return res.status(200).json({ entitlement: items[0] || null });
  } catch { return res.status(401).json({ error: "unauthorized" }); }
});

const CARBON_ACTIVE_CACHE_TTL_MS = 60_000;
const carbonActiveSnapshotCache = createStaleSafeSnapshotCache({
  load: () => carbonVipBridge.listActive(),
  ttlMs: CARBON_ACTIVE_CACHE_TTL_MS,
});
let carbonHeartbeatAt = 0;
let carbonPollLastErrorAt = 0;

function logCarbonPollDegradation(error, stage) {
  const now = Date.now();
  if (now - carbonPollLastErrorAt < 60_000) return;
  carbonPollLastErrorAt = now;
  console.error("Carbon VIP " + stage + " unavailable; serving a stale-safe response:",
    error?.code || "", error?.message || "unknown error");
}

app.get("/internal/carbon/jobs", async (req, res) => {
  if (!isCarbonBridgeRequest(req)) return res.sendStatus(401);

  let jobs = [];
  let active = carbonActiveSnapshotCache.peek();
  let stale = false;
  try {
    jobs = await carbonVipBridge.claimJobs(20);

    const now = Date.now();
    const snapshot = await carbonActiveSnapshotCache.get();
    active = snapshot.value;
    stale = snapshot.stale;
    if (snapshot.error) logCarbonPollDegradation(snapshot.error, "active entitlement snapshot");

    if (now - carbonHeartbeatAt >= CARBON_ACTIVE_CACHE_TTL_MS) {
      carbonHeartbeatAt = now;
      void carbonVipBridge.recordHeartbeat().catch((error) =>
        logCarbonPollDegradation(error, "heartbeat"));
    }

    return res.status(200).json({
      jobs,
      active: stale ? carbonActiveSnapshotCache.peek() : active,
      stale,
      retryAfterSeconds: stale ? 60 : 0,
    });
  } catch (error) {
    logCarbonPollDegradation(error, "job polling");
    return res.status(200).json({
      jobs: [],
      active: carbonActiveSnapshotCache.peek(),
      stale: true,
      retryAfterSeconds: 60,
    });
  }
});

async function sendVipDiscordLog({ action, steamId64, displayName, duration, reason, amount, orderId, paymentMethod, occurredAt }) {
  const fields = [
    { name: "Действие", value: String(action).slice(0, 100), inline: true },
    { name: "Игрок", value: String(displayName || "Steam Player").slice(0, 64), inline: true },
    { name: "SteamID64", value: String(steamId64 || "Не указан"), inline: false },
    { name: "Срок", value: String(duration || "Не указан").slice(0, 100), inline: true },
    { name: "Причина", value: String(reason || "Не указана").slice(0, 300), inline: false },
    ...(Number.isFinite(Number(amount)) ? [{ name: "Сумма", value: Number(amount) + " RUB", inline: true }] : []),
    ...(orderId ? [{ name: "Заказ", value: String(orderId).slice(0, 100), inline: true }] : []),
    ...(paymentMethod ? [{ name: "Способ оплаты", value: String(paymentMethod).slice(0, 80), inline: true }] : []),
  ];
  return sendCmsDiscordWebhook("vip-log", {
    username: "Rusty.Lub · VIP",
    embeds: [{
      title: "Изменение VIP",
      color: action === "VIP выдан" || action === "VIP куплен" ? 0xD4AF37 : action === "VIP снят" ? 0xC0392B : 0x7F8C8D,
      fields,
      footer: { text: "Rusty.Lub · VIP log" },
      timestamp: Number.isFinite(Date.parse(occurredAt || "")) ? new Date(occurredAt).toISOString() : new Date().toISOString(),
    }],
  });
}

app.post("/internal/carbon/ack", async (req, res) => {
  if (!isCarbonBridgeRequest(req)) return res.sendStatus(401);
  if (!isValidCarbonAck(req.body)) return res.status(400).json({ error: "invalid_ack" });
  try {
    const result = await carbonVipBridge.acknowledgeJob(req.body);
    if (result.ok && req.body.success === true) carbonActiveSnapshotCache.invalidate();
    // Failed delivery attempts stay in backend diagnostics and retry with backoff.
    // Do not post every transient Carbon failure to Discord.
    if (result.ok && req.body.success === true && ["active", "revoked", "expired"].includes(result.status)) {
      try {
        const entitlement = await carbonVipBridge.getEntitlement(req.body.id) || {};
        const actionId = String(entitlement.actionId || entitlement.lastOrderId || req.body.id);
        if (entitlement.actionType !== "revoke_linked" && entitlement.discordNotifiedActionId !== actionId) {
          const action = result.status === "active" ? "VIP выдан" : result.status === "revoked" ? "VIP снят" : "VIP истёк автоматически";
          const duration = entitlement.actionDurationLabel ||
            (entitlement.permanent === true ? "Навсегда" :
            (Number(entitlement.actionDurationDays) > 0 ? Number(entitlement.actionDurationDays) + " дней" : getVipDurationDays() + " дней"));
          const sent = await sendVipDiscordLog({
            action, steamId64: entitlement.steamId64, displayName: entitlement.displayName,
            duration, reason: entitlement.actionReason || (entitlement.source === "payment" || entitlement.source === "owner_test_order" ? "Оплата VIP-заказа" : "Истечение срока"),
            occurredAt: new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }),
          });
          if (sent) await carbonVipBridge.markDiscordNotified(req.body.id, actionId);
        }
      } catch (discordError) {
        console.error("[VIP-DISCORD] Could not publish VIP event:", discordError?.message || "unknown error");
      }
    }
    return res.status(result.ok ? 200 : 409).json(result);
  } catch (error) {
    console.error("Carbon VIP acknowledgement failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "carbon_ack_unavailable" });
  }
});

app.post("/payments/orders", async (req, res) => {
  const frontendOrigin = requestFrontendOrigin(req);
  if (!frontendOrigin) return res.sendStatus(403);
  if (!req.is("application/json")) return res.sendStatus(415);
  if (!await carbonVipBridge.isOnline()) return res.status(503).json({ error: "carbon_bridge_offline" });
  try {
    const uid = await authenticatedSteamUid(req);
    if (supabasePayments) {
      const steamId64 = req.supabaseIdentity?.steamId64 || uid.slice("steam_".length);
      const supabaseUser = req.supabaseIdentity || await supabasePayments.getAppUserBySteamId64(steamId64);
      if (!supabaseUser) return res.status(409).json({ error: "supabase_account_required" });
      const userId = supabaseUser.id;
      const displayName = String(supabaseUser.displayName || req.supabaseAppUser?.display_name || "Rusty.Lub Player").slice(0, 64);
      const rawPromo = typeof req.body?.promoCode === "string" ? req.body.promoCode.trim() : "";
      const promoCode = rawPromo ? normalizePromoCode(rawPromo) : "";
      if (rawPromo && !promoCode) return res.status(400).json({ error: "promo_not_found" });
      if (promoCode && !await promoCheckAllowed(clientIp(req) || uid)) return res.status(429).json({ error: "too_many_requests" });
      const requestId = req.body?.requestId;
      if (typeof requestId !== "string" || !/^[0-9a-f-]{36}$/i.test(requestId)) return res.status(400).json({ error: "invalid_request_id" });
      let promo = null;
      if (promoCode) {
        promo = await supabasePayments.getPromoCode(promoCode);
        const problem = promoProblem(promo);
        if (problem) return res.status(400).json({ error: problem });
      }
      const basePrice = getVipPriceRub();
      const amount = promo ? promoPrice(basePrice, promo) : basePrice;
      if (amount > 0 && !isVipCheckoutEnabled()) return res.status(503).json({ error: "vip_checkout_not_configured" });
      const orderId = crypto.randomUUID();
      const reservationArgs = {
        userId, steamId64, displayName, orderId,
        idempotencyKey: sha256(userId + ":" + requestId),
        requestHash: sha256(JSON.stringify({ userId, requestId, product: "vip_queue_pass_10d", promoCode, termsVersion: VIP_TERMS_VERSION })),
        promoCode, listAmount: VIP_PRICE_RUB,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        termsVersion: VIP_TERMS_VERSION,
      };
      const reservation = amount === 0
        ? await supabasePayments.reserveFreeVipOrder(reservationArgs)
        : await supabasePayments.reserveVipOrder({ ...reservationArgs, amount });
      if (reservation.error) {
        const status = reservation.error === "promo_not_found" || reservation.error.startsWith("promo_") ? 400 : 409;
        return res.status(status).json({ error: reservation.error });
      }
      if (reservation.existing) {
        if (reservation.redirectUrl) return res.status(200).json({ orderId: reservation.orderId, redirectUrl: reservation.redirectUrl });
        if (Number(reservation.amount) === 0 && reservation.status === "paid") {
          return res.status(200).json({ orderId: reservation.orderId, free: true, amount: 0, currency: "RUB" });
        }
        return res.status(409).json({ error: "order_creation_in_progress" });
      }
      if (amount === 0) {
        try {
          const completed = await supabasePayments.completeFreeVipOrder({
            userId, orderId: reservation.orderId, durationMs: getVipDurationDays() * 24 * 60 * 60 * 1000,
          });
          if (completed !== true) throw new Error("free_vip_order_completion_failed");
          return res.status(201).json({ orderId: reservation.orderId, free: true, amount: 0, currency: "RUB" });
        } catch (error) {
          await supabasePayments.failVipOrder({ userId, orderId: reservation.orderId }).catch(() => null);
          console.error("Free promo VIP order completion failed:", error?.message || "unknown error");
          return res.status(502).json({ error: "free_order_creation_failed" });
        }
      }
      try {
        const createRequest = buildPlategaCreateRequest({
          amount: reservation.amount, orderId: reservation.orderId, steamId64, displayName,
          paymentMethod: PLATEGA_PAYMENT_METHOD, frontendOrigin,
          description: `Rusty.Lub VIP Queue Pass — ${getVipDurationDays()} days`,
        });
        const providerResponse = await plategaRequest(PLATEGA_API_BASE.replace(/\/$/, "") + "/transaction/process", {
          method: "POST", body: JSON.stringify(createRequest),
        });
        if (!isSafePlategaRedirect(providerResponse.redirect) ||
            typeof providerResponse.transactionId !== "string" || !/^[0-9a-f-]{36}$/i.test(providerResponse.transactionId)) {
          throw new Error("Invalid Platega checkout response");
        }
        const redirectUrl = new URL(providerResponse.redirect).toString();
        const finalized = await supabasePayments.finalizeVipOrder({
          userId, orderId: reservation.orderId, providerTransactionId: providerResponse.transactionId,
          providerStatus: providerResponse.status || "PENDING", redirectUrl, paymentMethod: PLATEGA_PAYMENT_METHOD,
        });
        if (finalized !== true) throw new Error("Supabase VIP order reservation expired before finalization");
        return res.status(201).json({ orderId: reservation.orderId, redirectUrl, amount: reservation.amount, currency: "RUB" });
      } catch (error) {
        await supabasePayments.failVipOrder({ userId, orderId: reservation.orderId }).catch(() => null);
        console.error("Supabase Platega VIP order creation failed:", error?.message || "unknown error");
        return res.status(502).json({ error: "payment_creation_failed" });
      }
    }
    if (!isVipCheckoutEnabled()) return res.status(503).json({ error: "vip_checkout_not_configured" });
    const steamId64 = uid.slice("steam_".length);
    const rawPromo = typeof req.body?.promoCode === "string" ? req.body.promoCode.trim() : "";
    const promoCode = rawPromo ? normalizePromoCode(rawPromo) : "";
    if (rawPromo && !promoCode) return res.status(400).json({ error: "promo_not_found" });
    if (promoCode && !await promoCheckAllowed(clientIp(req) || uid)) return res.status(429).json({ error: "too_many_requests" });
    const requestId = req.body?.requestId;
    if (typeof requestId !== "string" || !/^[0-9a-f-]{36}$/i.test(requestId)) return res.status(400).json({ error: "invalid_request_id" });

    const entitlements = await db.collection("entitlements").where("userId", "==", uid).limit(20).get();
    const active = entitlements.docs.some((doc) => {
      const item = doc.data();
      return item.status === "suspended" || (item.status === "revoke_pending" && ["suspended", "revoked"].includes(item.revokeToStatus));
    });
    if (active) return res.status(409).json({ error: "vip_suspended" });
    if (entitlements.docs.some((doc) => doc.data()?.status === "grant_pending")) {
      return res.status(409).json({ error: "vip_delivery_pending" });
    }
    if (entitlements.docs.some((doc) => doc.data()?.permanent === true && ["active", "grant_pending"].includes(doc.data()?.status))) {
      return res.status(409).json({ error: "vip_permanent" });
    }
    const recentOrders = await db.collection("orders").where("userId", "==", uid).limit(20).get();
    const pendingOrder = recentOrders.docs.some((doc) => {
      const item = doc.data();
      return ["creating", "pending"].includes(item.status) && item.expiresAt?.toMillis?.() > Date.now();
    });
    if (pendingOrder) return res.status(409).json({ error: "payment_already_pending" });

    const profile = await db.collection("users").doc(uid).get();
    const displayName = String(profile.data()?.customDisplayName || profile.data()?.displayName || "Rusty.Lub Player").slice(0, 64);
    const orderId = crypto.randomUUID();
    const orderRef = db.collection("orders").doc(orderId);
    const idempotencyRef = db.collection("paymentRequests").doc(sha256(uid + ":" + requestId));
    const orderLockRef = db.collection("paymentLocks").doc(uid);
    const reservation = await db.runTransaction(async (transaction) => {
      const activeEntitlementsQuery = db.collection("entitlements").where("userId", "==", uid).limit(20);
      const promoRef = promoCode ? db.collection("promoCodes").doc(promoCode) : null;
      const [existing, lock, currentEntitlements, promoSnapshot] = await Promise.all([
        transaction.get(idempotencyRef),
        transaction.get(orderLockRef),
        transaction.get(activeEntitlementsQuery),
        promoRef ? transaction.get(promoRef) : Promise.resolve(null),
      ]);
      if (existing.exists) return { existing: true, ...existing.data() };
      const hasActiveEntitlement = currentEntitlements.docs.some((doc) => {
        const item = doc.data();
        return item.status === "suspended" || (item.status === "revoke_pending" && ["suspended", "revoked"].includes(item.revokeToStatus));
      });
      if (hasActiveEntitlement) return { suspended: true };
      if (currentEntitlements.docs.some((doc) => doc.data()?.status === "grant_pending")) return { deliveryPending: true };
      if (currentEntitlements.docs.some((doc) => doc.data()?.permanent === true && ["active", "grant_pending"].includes(doc.data()?.status))) {
        return { permanent: true };
      }
      if (lock.exists && isCheckoutLockActive(lock.data())) {
        return { locked: true };
      }
      let amount = getVipPriceRub();
      if (promoRef) {
        const problem = promoProblem(promoSnapshot.exists ? promoSnapshot.data() : null);
        if (problem) return { promoError: problem };
        amount = promoPrice(getVipPriceRub(), promoSnapshot.data());
        // The use is reserved with the order and given back if the order expires or fails.
        transaction.update(promoRef, { usedCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() });
      }

      const expiresAt = Timestamp.fromMillis(Date.now() + 60 * 60 * 1000);
      transaction.create(idempotencyRef, { userId: uid, orderId, status: "creating", createdAt: FieldValue.serverTimestamp() });
      transaction.create(orderRef, {
        userId: uid, steamId64, displayName, product: "vip_queue_pass_10d",
        amount, currency: "RUB", status: "creating",
        termsAcceptance: { version: VIP_TERMS_VERSION, acceptedAt: FieldValue.serverTimestamp(), method: "vip_checkout_checkbox" },
        ...(promoCode ? { promoCode, listAmount: VIP_PRICE_RUB } : {}),
        createdAt: FieldValue.serverTimestamp(), expiresAt, vipDurationDays: getVipDurationDays(),
      });
      transaction.set(orderLockRef, {
        userId: uid, orderId, status: "creating", expiresAt,
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { existing: false, orderId, status: "creating", amount };
    });
    if (reservation.promoError) return res.status(400).json({ error: reservation.promoError });
    if (reservation.suspended) return res.status(409).json({ error: "vip_suspended" });
    if (reservation.deliveryPending) return res.status(409).json({ error: "vip_delivery_pending" });
    if (reservation.permanent) return res.status(409).json({ error: "vip_permanent" });
    if (reservation.locked) return res.status(409).json({ error: "payment_already_pending" });
    if (reservation.existing) {
      if (reservation.redirectUrl) return res.status(200).json({ orderId: reservation.orderId, redirectUrl: reservation.redirectUrl });
      return res.status(409).json({ error: "order_creation_in_progress" });
    }

    const createRequest = buildPlategaCreateRequest({
      amount: reservation.amount, orderId, steamId64, displayName,
      paymentMethod: PLATEGA_PAYMENT_METHOD, frontendOrigin,
      description: `Rusty.Lub VIP Queue Pass — ${getVipDurationDays()} days`,
    });
    try {
      const providerResponse = await plategaRequest(PLATEGA_API_BASE.replace(/\/$/, "") + "/transaction/process", {
        method: "POST", body: JSON.stringify(createRequest),
      });
      if (!isSafePlategaRedirect(providerResponse.redirect)) throw new Error("Unsafe Platega redirect URL");
      const redirectUrl = new URL(providerResponse.redirect);
      if (typeof providerResponse.transactionId !== "string" || !/^[0-9a-f-]{36}$/i.test(providerResponse.transactionId)) {
        throw new Error("Invalid Platega transaction ID");
      }
      await persistCreatedVipOrder({
        db, orderRef, orderLockRef, idempotencyRef, orderId,
        providerTransactionId: providerResponse.transactionId,
        providerStatus: providerResponse.status || "PENDING",
        redirectUrl: redirectUrl.toString(),
        paymentMethod: PLATEGA_PAYMENT_METHOD,
        FieldValue,
      });
      return res.status(201).json({ orderId, redirectUrl: redirectUrl.toString(), amount: reservation.amount, currency: "RUB" });
    } catch (error) {
      await db.runTransaction(async (transaction) => {
        const failedPromoRef = promoCode ? db.collection("promoCodes").doc(promoCode) : null;
        const [currentOrder, currentRequest, lock, promoSnapshot] = await Promise.all([
          transaction.get(orderRef), transaction.get(idempotencyRef), transaction.get(orderLockRef),
          failedPromoRef ? transaction.get(failedPromoRef) : Promise.resolve(null),
        ]);
        if (currentOrder.exists && currentOrder.data()?.status === "creating") {
          transaction.update(orderRef, { status: "creation_failed", updatedAt: FieldValue.serverTimestamp() });
          if (promoSnapshot?.exists) transaction.update(failedPromoRef, { usedCount: FieldValue.increment(-1), updatedAt: FieldValue.serverTimestamp() });
        }
        if (currentRequest.exists) {
          transaction.update(idempotencyRef, { status: "failed", updatedAt: FieldValue.serverTimestamp() });
        }
        if (lock.exists && lock.data()?.orderId === orderId) {
          transaction.update(orderLockRef, {
            status: "failed", expiresAt: Timestamp.fromMillis(Date.now()),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      });
      console.error("Platega order creation failed:", error?.message || "unknown error");
      return res.status(502).json({ error: "payment_creation_failed" });
    }
  } catch (error) {
    return res.status(error?.message === "unauthorized" ? 401 : error?.message === "banned" ? 403 : 500).json({ error: "order_creation_failed" });
  }
});

app.post("/payments/platega/callback", async (req, res) => {
  if (!PLATEGA_MERCHANT_ID || !PLATEGA_SECRET) return res.sendStatus(503);
  if (!constantTimeEqual(PLATEGA_MERCHANT_ID, String(req.headers["x-merchantid"] || "")) ||
      !constantTimeEqual(PLATEGA_SECRET, String(req.headers["x-secret"] || ""))) return res.sendStatus(401);
  const callback = req.body;
  if (!callback || typeof callback.id !== "string" || typeof callback.payload !== "string") {
    return res.status(400).json({ error: "invalid_callback" });
  }
  try {
    const supabaseOrder = supabasePayments ? await supabasePayments.getOrder(callback.payload) : null;
    if (supabaseOrder) {
      if (supabaseOrder.provider !== "platega" || supabaseOrder.providerTransactionId !== callback.id) return res.sendStatus(409);
      if (supabaseOrder.product === "discord_boosts_month1") {
        const providerTransaction = await plategaRequest(PLATEGA_API_BASE.replace(/\/$/, "") + "/transaction/" + encodeURIComponent(callback.id), { method: "GET" });
        const verified = validatePlategaTransaction(callback, providerTransaction, supabaseOrder, PLATEGA_MERCHANT_ID);
        const result = await supabaseDiscordBoosts.applyPaymentEvent({
          orderId: supabaseOrder.id, providerTransactionId: callback.id, providerStatus: verified.status,
          eventKey: paymentEventKey(callback.id, verified.status, callback.refundId || "", verified.refundedAmount),
          refundId: callback.refundId || null, refundedAmount: verified.refundedAmount, fullyRefunded: isFullyRefunded(verified.refundedAmount, supabaseOrder.amount),
        });
        if (!result?.ok) return res.status(result?.error === "order_not_found" ? 404 : 409).json({ error: result?.error || "payment_order_rejected" });
        if (result.shouldSubmit) {
          try {
            const provider = await createDiscordBoostOrder({ apiKey: HOLDBOOST_API_KEY, guildInvite: supabaseOrder.guildInvite, amount: supabaseOrder.boostAmount });
            const normalized = extractHoldBoostOrder(provider);
            if (!normalized.orderId) throw new Error("HoldBoost response did not contain an order ID");
            await supabaseDiscordBoosts.updateDelivery({ orderId: supabaseOrder.id, holdBoostOrderId: normalized.orderId, status: normalized.status, progress: normalized.progress });
          } catch (error) {
            await supabaseDiscordBoosts.updateDelivery({ orderId: supabaseOrder.id, status: "FAILED", failureCode: error?.message || "holdboost_order_failed" }).catch((updateError) => console.error("Supabase HoldBoost failure state write failed:", updateError?.message || "unknown error"));
            console.error("Paid Discord Boost delivery failed:", error?.message || "unknown error");
          }
        }
        return res.sendStatus(200);
      }
      if (supabaseOrder.product !== "vip_queue_pass_10d") return res.sendStatus(409);
      const providerTransaction = await plategaRequest(
        PLATEGA_API_BASE.replace(/\/$/, "") + "/transaction/" + encodeURIComponent(callback.id),
        { method: "GET" },
      );
      const verified = validatePlategaTransaction(callback, providerTransaction, supabaseOrder, PLATEGA_MERCHANT_ID);
      const fullyRefunded = isFullyRefunded(verified.refundedAmount, supabaseOrder.amount);
      const result = await supabasePayments.applyVipPaymentEvent({
        orderId: supabaseOrder.id,
        providerTransactionId: callback.id,
        providerStatus: verified.status,
        eventKey: paymentEventKey(callback.id, verified.status, callback.refundId || "", verified.refundedAmount),
        refundId: callback.refundId || null,
        refundedAmount: verified.refundedAmount,
        fullyRefunded,
        durationMs: getVipDurationDaysForOrder(supabaseOrder) * 86400000,
      });
      if (!result?.ok) return res.status(result?.error === "order_not_found" ? 404 : 409).json({ error: result?.error || "payment_order_rejected" });
      if (result.duplicate !== true && verified.status === "CONFIRMED") {
        if (supabaseNotifications) {
          try { await supabaseNotifications.notifyOrderPaid(supabaseOrder.id); }
          catch (notificationError) { console.warn("Payment notification failed:", notificationError?.message || "unknown error"); }
        }
        try {
          await sendVipDiscordLog({
            action: "VIP куплен", steamId64: supabaseOrder.steamId64, displayName: supabaseOrder.displayName,
            duration: `${getVipDurationDaysForOrder(supabaseOrder)} дней`, reason: "Оплата VIP-заказа", amount: supabaseOrder.amount,
            orderId: supabaseOrder.id, paymentMethod: supabaseOrder.paymentMethod || "Platega",
          });
        } catch (discordError) {
          console.error("[VIP-DISCORD] Could not publish VIP purchase event:", discordError?.message || "unknown error");
        }
      } else if (result.duplicate !== true && ["DISPUTED", "CHARGEBACKED", "PARTIALLY_REFUNDED"].includes(verified.status)) {
        try {
          await sendVipDiscordLog({
            action: verified.status === "DISPUTED" ? "Платёж оспорен" :
              verified.status === "CHARGEBACKED" ? "VIP отменён по chargeback" :
              fullyRefunded ? "VIP возвращён" : "Частичный возврат VIP",
            steamId64: supabaseOrder.steamId64, displayName: supabaseOrder.displayName,
            duration: `${getVipDurationDaysForOrder(supabaseOrder)} дней`, reason: "Изменение статуса платежа", amount: verified.refundedAmount,
            orderId: supabaseOrder.id, paymentMethod: supabaseOrder.paymentMethod || "Platega",
          });
        } catch (discordError) {
          console.error("[VIP-DISCORD] Could not publish VIP payment update:", discordError?.message || "unknown error");
        }
      }
      return res.sendStatus(200);
    }
    const orderRef = db.collection("orders").doc(callback.payload);
    const orderSnapshot = await orderRef.get();
    if (!orderSnapshot.exists) return res.sendStatus(404);
    const order = { id: orderSnapshot.id, ...orderSnapshot.data() };
    if (order.provider !== "platega" || order.providerTransactionId !== callback.id) return res.sendStatus(409);

    const providerTransaction = await plategaRequest(
      PLATEGA_API_BASE.replace(/\/$/, "") + "/transaction/" + encodeURIComponent(callback.id),
      { method: "GET" },
    );
    const verified = validatePlategaTransaction(callback, providerTransaction, order, PLATEGA_MERCHANT_ID);
    const status = verified.status;
    const fullyRefunded = isFullyRefunded(verified.refundedAmount, order.amount);
    if (order.product === "discord_boosts_month1") {
      const eventRef = db.collection("paymentEvents").doc(paymentEventKey(callback.id, status, callback.refundId || "", verified.refundedAmount));
      const deliveryRef = db.collection("discordBoostDeliveries").doc(order.id);
      const orderLockRef = db.collection("paymentLocks").doc(order.userId);
      let shouldSubmit = false;
      await db.runTransaction(async (transaction) => {
        const [currentOrder, eventSnapshot, deliverySnapshot, lockSnapshot] = await Promise.all([
          transaction.get(orderRef), transaction.get(eventRef), transaction.get(deliveryRef), transaction.get(orderLockRef),
        ]);
        if (!currentOrder.exists) throw new Error("Order disappeared during callback processing");
        if (eventSnapshot.exists && currentOrder.data()?.lastProviderStatus === status) return;
        if (!eventSnapshot.exists) transaction.create(eventRef, {
          orderId: order.id, providerTransactionId: callback.id, providerStatus: status,
          refundId: callback.refundId || null, receivedAt: FieldValue.serverTimestamp(),
        });
        const orderStatus = status === "CONFIRMED" ? "paid"
          : status === "CANCELED" ? "canceled"
          : status === "DISPUTED" ? "disputed"
          : status === "CHARGEBACKED" ? "chargebacked"
          : fullyRefunded ? "refunded" : "partially_refunded";
        const update = { status: orderStatus, lastProviderStatus: status, refundedAmount: verified.refundedAmount, updatedAt: FieldValue.serverTimestamp() };
        if (status === "CONFIRMED") {
          update.paidAt = FieldValue.serverTimestamp();
          if (!deliverySnapshot.exists) {
            transaction.create(deliveryRef, {
              userId: order.userId, orderId: order.id, status: "SUBMITTING",
              createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
            });
            update.boostStatus = "SUBMITTING";
            shouldSubmit = true;
          } else {
            update.boostStatus = deliverySnapshot.data()?.status || "SUBMITTING";
          }
        } else if (["DISPUTED", "CHARGEBACKED", "PARTIALLY_REFUNDED"].includes(status) || fullyRefunded) {
          update.boostReviewRequired = true;
        }
        if (lockSnapshot.exists && lockSnapshot.data()?.orderId === order.id) transaction.update(orderLockRef, {
          status: orderStatus, expiresAt: Timestamp.fromMillis(Date.now()), updatedAt: FieldValue.serverTimestamp(),
        });
        transaction.update(orderRef, update);
      });
      if (shouldSubmit) {
        try {
          const provider = await createDiscordBoostOrder({
            apiKey: HOLDBOOST_API_KEY, guildInvite: order.guildInvite, amount: order.boostAmount,
          });
          const normalized = extractHoldBoostOrder(provider);
          if (!normalized.orderId) throw new Error("HoldBoost response did not contain an order ID");
          await deliveryRef.set({
            holdBoostOrderId: normalized.orderId, status: normalized.status, progress: normalized.progress,
            providerCreatedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          await orderRef.set({
            holdBoostOrderId: normalized.orderId, boostStatus: normalized.status, boostProgress: normalized.progress,
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
        } catch (error) {
          await deliveryRef.set({
            status: "FAILED", failureCode: error?.message || "holdboost_order_failed",
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          await orderRef.set({
            boostStatus: "FAILED", boostFailure: "delivery_failed", updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          console.error("Paid Discord boost delivery failed:", error?.message || "unknown error");
        }
      }
      return res.sendStatus(200);
    }
    const eventRef = db.collection("paymentEvents").doc(paymentEventKey(callback.id, status, callback.refundId || "", verified.refundedAmount));
    const userEntitlements = await db.collection("entitlements").where("userId", "==", order.userId).limit(20).get();
    const existingEntitlementDoc = [...userEntitlements.docs].sort((a, b) =>
      (b.data()?.expiresAt?.toMillis?.() || 0) - (a.data()?.expiresAt?.toMillis?.() || 0))[0];
    const entitlementRef = existingEntitlementDoc?.ref || db.collection("entitlements").doc("steam_" + order.steamId64);
    const orderLockRef = db.collection("paymentLocks").doc(order.userId);

    const paymentLogAction = await db.runTransaction(async (transaction) => {
      const [currentOrder, eventSnapshot, entitlementSnapshot, lockSnapshot] = await Promise.all([
        transaction.get(orderRef), transaction.get(eventRef), transaction.get(entitlementRef), transaction.get(orderLockRef),
      ]);
      if (!currentOrder.exists) throw new Error("Order disappeared during callback processing");
      if (status === "CONFIRMED" && currentOrder.data()?.lastProviderStatus === "CONFIRMED") {
        // Platega may retry the same successful callback with a different event/refund identifier.
        // Never extend a paid VIP period twice for one order.
        if (!eventSnapshot.exists) transaction.create(eventRef, {
          orderId: order.id, providerTransactionId: callback.id, providerStatus: status,
          refundId: callback.refundId || null, receivedAt: FieldValue.serverTimestamp(),
        });
        return null;
      }
      if (eventSnapshot.exists && currentOrder.data()?.lastProviderStatus === status) return null;
      if (!eventSnapshot.exists) transaction.create(eventRef, {
        orderId: order.id, providerTransactionId: callback.id, providerStatus: status,
        refundId: callback.refundId || null, receivedAt: FieldValue.serverTimestamp(),
      });
      const orderStatus = status === "CONFIRMED" ? "paid"
        : status === "CANCELED" ? "canceled"
        : status === "DISPUTED" ? "disputed"
        : status === "CHARGEBACKED" ? "chargebacked"
        : fullyRefunded ? "refunded" : "partially_refunded";
      const orderUpdate = {
        status: orderStatus, lastProviderStatus: status,
        refundedAmount: verified.refundedAmount, updatedAt: FieldValue.serverTimestamp(),
        ...(status === "CONFIRMED" ? { paidAt: FieldValue.serverTimestamp(), vipStatus: "grant_pending", vipReason: "Оплата VIP-заказа", vipPermanent: false } : {}),
      };
      if (lockSnapshot.exists && lockSnapshot.data()?.orderId === order.id) {
        transaction.update(orderLockRef, {
          status: orderStatus,
          expiresAt: Timestamp.fromMillis(Date.now()),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      if (status === "CONFIRMED") {
        const currentEntitlement = entitlementSnapshot.exists ? entitlementSnapshot.data() : {};
        const disputeResolved = currentOrder.data()?.lastProviderStatus === "DISPUTED" &&
          (currentEntitlement.status === "suspended" ||
            (currentEntitlement.status === "revoke_pending" && currentEntitlement.revokeToStatus === "suspended"));
        const blocked = !disputeResolved && (currentEntitlement.status === "suspended" ||
          (currentEntitlement.status === "revoke_pending" && ["suspended", "revoked"].includes(currentEntitlement.revokeToStatus)));
        if (!blocked) {
          const currentExpiry = currentEntitlement.expiresAt?.toMillis?.();
          const permanent = currentEntitlement.permanent === true;
          if (permanent) {
            orderUpdate.deliveryReviewRequired = true;
            orderUpdate.vipStatus = "delivery_review_required";
          } else {
            const period = disputeResolved
              ? restoreVipPeriod(currentExpiry, currentOrder.data()?.vipPeriodStartsAt?.toMillis?.(), Date.now(), Number(order.vipDurationDays || getVipDurationDays()) * 86400000)
              : calculateVipPeriod(currentExpiry, Date.now(), Number(order.vipDurationDays || getVipDurationDays()) * 86400000);
            if (!period) {
              orderUpdate.vipStatus = "expired";
              if (entitlementSnapshot.exists) transaction.update(entitlementRef, {
                status: "revoke_pending", revokeToStatus: "expired",
                processingToken: FieldValue.delete(), processingUntil: FieldValue.delete(),
                updatedAt: FieldValue.serverTimestamp(),
              });
            } else {
              const periodStartsAt = Timestamp.fromMillis(period.startsAtMs);
              const periodEndsAt = Timestamp.fromMillis(period.endsAtMs);
              orderUpdate.vipPeriodStartsAt = periodStartsAt;
              orderUpdate.vipPeriodEndsAt = periodEndsAt;
              orderUpdate.vipExpiresAt = periodEndsAt;
              const entitlementData = {
                userId: order.userId, orderId: currentEntitlement.orderId || order.id,
                lastOrderId: order.id, steamId64: order.steamId64, displayName: order.displayName,
                status: "grant_pending", expiresAt: periodEndsAt, permanent: false,
                source: "payment", actionType: "grant", actionReason: "Оплата VIP-заказа",
                actionActor: "payment", actionId: order.id, actionDurationDays: Number(order.vipDurationDays || getVipDurationDays()),
                revokeToStatus: FieldValue.delete(), processingToken: FieldValue.delete(),
                processingUntil: FieldValue.delete(), lastDeliveryError: FieldValue.delete(),
                updatedAt: FieldValue.serverTimestamp(),
              };
              if (entitlementSnapshot.exists) transaction.update(entitlementRef, entitlementData);
              else transaction.create(entitlementRef, { ...entitlementData, createdAt: FieldValue.serverTimestamp() });
            }
          }
        } else {
          orderUpdate.deliveryReviewRequired = true;
          orderUpdate.vipStatus = "delivery_review_required";
        }
      } else if (status === "DISPUTED" || status === "CHARGEBACKED" || (status === "PARTIALLY_REFUNDED" && fullyRefunded)) {
        orderUpdate.vipStatus = "revoke_pending";
        if (entitlementSnapshot.exists && ["active", "grant_pending", "suspended", "revoke_pending"].includes(entitlementSnapshot.data()?.status)) {
          transaction.update(entitlementRef, {
            status: "revoke_pending",
            revokeToStatus: status === "DISPUTED" ? "suspended" : "revoked",
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }
      transaction.update(orderRef, orderUpdate);
      if (status === "CONFIRMED") return "VIP куплен";
      if (status === "DISPUTED") return "Платёж оспорен";
      if (status === "CHARGEBACKED") return "VIP отменён по chargeback";
      if (status === "PARTIALLY_REFUNDED") return fullyRefunded ? "VIP возвращён" : "Частичный возврат VIP";
      return null;
    });

    if (paymentLogAction) {
      try {
        await sendVipDiscordLog({
          action: paymentLogAction, steamId64: order.steamId64, displayName: order.displayName,
          duration: `${getVipDurationDays()} дней`, reason: "Изменение статуса VIP-платежа",
          amount: status === "CONFIRMED" ? order.amount : verified.refundedAmount,
          orderId: order.id, paymentMethod: order.paymentMethod || "Platega",
        });
      } catch (discordError) {
        console.error("[VIP-DISCORD] Could not publish VIP payment event:", discordError?.message || "unknown error");
      }
    }
    return res.sendStatus(200);
  } catch (error) {
    console.error("Platega callback processing failed:", error?.message || "unknown error");
    return res.status(500).json({ error: "callback_processing_failed" });
  }
});

async function isVipSchedulerRequest(req) {
  if (!VIP_SCHEDULER_SERVICE_ACCOUNT) return false;
  const match = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ""));
  if (!match) return false;
  try {
    const ticket = await googleAuthClient.verifyIdToken({
      idToken: match[1],
      audience: CLOUD_RUN_SERVICE_URL,
    });
    const payload = ticket.getPayload();
    return isExpectedSchedulerIdentity(payload, VIP_SCHEDULER_SERVICE_ACCOUNT);
  } catch { return false; }
}

app.post("/internal/vip/reconcile", async (req, res) => {
  if (!await isVipSchedulerRequest(req)) return res.sendStatus(401);
  try {
    const processed = await processVipQueueWorker();
    return res.status(200).json({ ok: true, processed });
  } catch (error) {
    console.error("VIP queue worker failed:", error?.message || "unknown error");
    return res.status(503).json({ ok: false, error: "vip_worker_failed" });
  }
});

registerAdminRoutes({
  app, db, auth, supabaseAuth, supabaseNotifications, supabaseAdminOrders, supabaseSupportChats, supabaseCommerceRead: supabaseAdminData, supabaseAdminOverviewRead, supabaseCmsRead: supabaseAdminOverviewRead, supabaseCommerceEnabled: process.env.SUPABASE_COMMERCE_READ_ENABLED === "true", supabaseRustStats, supabaseRustStatsRead, supabaseRustStatsSessionRead, supabaseRustStatsSessionWrite, supabaseUserActivityLog, FieldValue, Timestamp, authenticatedSteamUid, requestFrontendOrigin,
  ownerIds: CMS_OWNER_IDS, setBlockedIpCache: privateAccess.setBlockedIpCache, listRecentAccess: privateAccess.listRecent, onBanChanged: forgetBanCache, sendRconCommand, sendWebRconCommand, webRconEventStream, f7ServerToken: RUST_F7_SERVER_TOKEN,
  muteCommandTemplate: RCON_MUTE_COMMAND_TEMPLATE, unmuteCommandTemplate: RCON_UNMUTE_COMMAND_TEMPLATE,
  ensurePublicId: (uid) => ensurePublicId(db, FieldValue, uid),
  recordUserEvent,
  getUserActivityPlayers: () => userActivityLog.getPlayers(),
  getUserActivityLogs: (steamId64, status) => userActivityLog.getLogs(steamId64, status),
  getUserDirectoryUsers: () => userDirectory.getUsers(),
  upsertUserDirectory: (user) => userDirectory.upsert(user),
  status: {
    vipCheckout: isVipCheckoutEnabled(), vipPriceRub: getVipPriceRub() || null, discordBoostCheckout: Boolean(HOLDBOOST_API_KEY && isPlategaCheckoutEnabled()), rcon: !!(RCON_HOST && RCON_PASSWORD), steamApiKey: !!STEAM_API_KEY,
    statsIngest: !!RUST_STATS_INGEST_SECRET, discord: !!DISCORD_CLIENT_ID, owners: CMS_OWNER_IDS.size,
  },
});



if (process.env.NODE_ENV !== "test") {
  const cleanupExpiredLogs = () => purgeExpiredPrivateAccessLogs(db, Timestamp, Date.now(), supabaseAdminData)
    .then((count) => { if (count) console.log("Expired private access records deleted:", count); })
    .catch((error) => console.error("Private access log cleanup failed:", error?.message || "unknown error"));
  void cleanupExpiredLogs();
  const cleanupTimer = setInterval(cleanupExpiredLogs, 60 * 60 * 1000);
  cleanupTimer.unref?.();
}

if (process.env.NODE_ENV !== "test") {
  const startServer = async () => {
    if (SUPABASE_URL && SUPABASE_SECRET_KEY && SUPABASE_STEAM_CLIENT_ID &&
        SUPABASE_STEAM_CLIENT_SECRET && SUPABASE_STEAM_REDIRECT_URI) {
      try {
        const result = await ensureSupabaseSteamProvider({
          projectUrl: SUPABASE_URL,
          secretKey: SUPABASE_SECRET_KEY,
          clientId: SUPABASE_STEAM_CLIENT_ID,
          clientSecret: SUPABASE_STEAM_CLIENT_SECRET,
          authorizationUrl: BACKEND_PUBLIC_URL + "/auth/steam/oauth/authorize",
          tokenUrl: BACKEND_PUBLIC_URL + "/auth/steam/oauth/token",
          userinfoUrl: BACKEND_PUBLIC_URL + "/auth/steam/oauth/userinfo",
        });
        console.log("Supabase Steam OAuth provider ready:", result.action);
      } catch (error) {
        console.error("Supabase Steam OAuth provider setup failed:", error?.message || "unknown error");
      }
    }
    app.listen(PORT, "0.0.0.0", () => {
      console.log("Rusty.Lub Steam auth backend listening on port " + PORT);
    });
  };
  void startServer();
}

export { hasActiveBan, parseSteamCommunityXml, app, parseCookies, sha256, steamIdFromClaim, buildSteamOpenIdUrl, verifySteamAssertion, buildDiscordAuthorizeUrl, parseRustServerInfo, sendRconCommand, sendWebRconCommand, processVipQueueWorker, isVipCheckoutEnabled, isVipSchedulerRequest, requestFrontendOrigin, loadPublicStatsConsents, buildActivityRewardPatch, buildPublicProfilePayload };
