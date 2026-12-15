import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import express from "express";
import { OAuth2Client } from "google-auth-library";
import { isExpectedSchedulerIdentity, normalizeCloudRunAudience } from "./scheduler-auth.js";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldPath, FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import { buildPlategaCreateRequest, buildVipGrantCommand, buildVipRemoveCommand, constantTimeEqual, isFullyRefunded, paymentEventKey, validatePlategaTransaction, VIP_DURATION_MS, isSafePlategaRedirect, isCheckoutLockActive, isValidVipRuntimeConfig } from "./payments.js";
import { createCachedServerStatusReader } from "./server-status.js";
import { readPlayerStats, readPlayerRank } from "./my-stats.js";
import { cleanPlayerStats } from "./stat-keys.js";
import { createVipEntitlementProcessor } from "./vip-entitlement.js";
import { persistCreatedVipOrder } from "./payment-order.js";
import { parseFrontendOrigins, resolveFrontendOrigin, resolveDiscordFrontendOrigin } from "./frontend-origin.js";
import { VIP_BETA_PRICE_RUB, VIP_DURATION_DAYS, nextVipExpiry, isValidSteamId64, constantTimeSecretMatch } from "./vip-beta.js";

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

const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID?.trim() || "";
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET?.trim() || "";
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN?.trim() || "";
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID?.trim() || "";
const DISCORD_REDIRECT_URI = process.env.DISCORD_REDIRECT_URI?.trim() || (BACKEND_PUBLIC_URL + "/auth/discord/callback");
const DISCORD_STATE_COOKIE = "rustylub_discord_state";
const RCON_HOST = process.env.RCON_HOST?.trim() || "";
const RCON_PORT = Number(process.env.RCON_PORT || 0);
const RCON_PROTOCOL = process.env.RCON_PROTOCOL?.trim() || "wss";
const RCON_PASSWORD = process.env.RCON_PASSWORD || "";
const PLATEGA_API_BASE = process.env.PLATEGA_API_BASE?.trim() || "https://api.eu.payplatform.cc";
const PLATEGA_MERCHANT_ID = process.env.PLATEGA_MERCHANT_ID?.trim() || "";
const PLATEGA_SECRET = process.env.PLATEGA_SECRET || "";
const VIP_PRICE_RUB = Number(process.env.VIP_PRICE_RUB || 0);
const PLATEGA_PAYMENT_METHOD = Number(process.env.PLATEGA_PAYMENT_METHOD || 2);
const VIP_SCHEDULER_SERVICE_ACCOUNT = process.env.VIP_SCHEDULER_SERVICE_ACCOUNT?.trim() || "";
const LEGAL_DETAILS_COMPLETE = process.env.LEGAL_DETAILS_COMPLETE === "true";
const CARBON_SYNC_SECRET = process.env.CARBON_SYNC_SECRET?.trim() || "";
if (CARBON_SYNC_SECRET && Buffer.byteLength(CARBON_SYNC_SECRET, "utf8") < 32) {
  throw new Error("CARBON_SYNC_SECRET must contain at least 32 bytes.");
}
const googleAuthClient = new OAuth2Client();


// Use the mounted service-account JSON key for local token signing.
// This avoids remote IAM Credentials API signing on Render.
const firebaseCredentialPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
if (process.env.NODE_ENV === "production" && !firebaseCredentialPath) {
  throw new Error("Production requires GOOGLE_APPLICATION_CREDENTIALS pointing to the Firebase service-account JSON file.");
}

if (!getApps().length) {
  const firebaseCredential = firebaseCredentialPath
    ? cert(JSON.parse(readFileSync(firebaseCredentialPath, "utf8")))
    : applicationDefault();
  initializeApp({
    credential: firebaseCredential,
    projectId: FIREBASE_PROJECT_ID,
  });
}

const auth = getAuth();
const db = getFirestore("ai-studio-rustylub-2e66bd8d-85dd-4eba-bb83-f354ddc97d59");
const app = express();
const STEAM_OPENID_ENDPOINT = "https://steamcommunity.com/openid/login";
const OPENID_NS = "http://specs.openid.net/auth/2.0";
const IDENTIFIER_SELECT = OPENID_NS + "/identifier_select";
const STATE_COOKIE = "rustylub_steam_state";
const EXCHANGE_COLLECTION = "steamAuthExchanges";

app.disable("x-powered-by");
// Game statistics arrive in batches, so this one route accepts a larger body.
app.use("/internal/rust-stats/event", express.json({ limit: "64kb", type: "application/json" }));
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
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Credentials", "true");
  }
  if (req.method === "OPTIONS") {
    if (!allowedOrigin) return res.sendStatus(403);
    return res.sendStatus(204);
  }
  next();
});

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

async function verifySteamAssertion(params, expectedState) {
  if (params.get("state") !== expectedState) throw new Error("State mismatch");
  if (params.get("openid.ns") !== OPENID_NS || params.get("openid.mode") !== "id_res") {
    throw new Error("Unexpected OpenID response");
  }
  if (params.get("openid.op_endpoint") !== STEAM_OPENID_ENDPOINT) throw new Error("Unexpected OpenID endpoint");

  const expectedReturnTo = BACKEND_PUBLIC_URL + "/auth/steam/callback?state=" + encodeURIComponent(expectedState);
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
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Steam assertion verification request failed");
  const body = await response.text();
  if (!/^is_valid:true\s*$/m.test(body)) throw new Error("Steam assertion is not valid");

  // Firestore create is atomic: a previously used nonce cannot be replayed.
  await db.collection("steamOpenIdNonces").doc(sha256(nonce)).create({
    expiresAt: Timestamp.fromMillis(Date.now() + 10 * 60 * 1000),
  });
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
  if (!STEAM_API_KEY) return getSteamCommunityProfile(steamId64);
  const viaApi = await getSteamApiProfile(steamId64);
  return viaApi?.displayName && viaApi?.avatarUrl ? viaApi : (await getSteamCommunityProfile(steamId64)) || viaApi;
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
  const existingProfile = await profileRef.get();
  const existingData = existingProfile.data() || {};
  const hasDisplayName = typeof existingData.displayName === "string" &&
    existingData.displayName.trim().length > 0 && existingData.displayName !== "Steam Player";
  const hasAvatar = typeof existingData.avatarUrl === "string" && existingData.avatarUrl.startsWith("https://");
  const syncedAt = existingData.steamSyncedAt?.toMillis?.() || 0;
  const attemptedAt = existingData.steamProfileAttemptAt?.toMillis?.() || 0;
  const missingProfileData = !hasDisplayName || !hasAvatar;
  const shouldLookupProfile = (missingProfileData && Date.now() - attemptedAt >= 5 * 60 * 1000) ||
    (!missingProfileData && Date.now() - syncedAt >= 24 * 60 * 60 * 1000);
  const profile = shouldLookupProfile ? await getSteamProfile(steamId64) : null;
  const storedDisplayName = existingData.displayName === "Steam Player" ? null : existingData.displayName;
  const displayName = profile?.displayName || storedDisplayName || null;
  const avatarUrl = profile?.avatarUrl || existingData.avatarUrl || null;

  try {
    const existingAuthUser = await auth.getUser(uid);
    const authUpdates = {};
    if (profile?.displayName) authUpdates.displayName = profile.displayName;
    if (profile?.avatarUrl) authUpdates.photoURL = profile.avatarUrl;
    if (Object.keys(authUpdates).length) await auth.updateUser(uid, authUpdates);
    if (!existingAuthUser) throw new Error("Firebase user lookup returned no user.");
  } catch (error) {
    if (error?.code !== "auth/user-not-found") throw error;
    try {
      await auth.createUser({
        uid,
        ...(displayName ? { displayName } : {}),
        ...(avatarUrl ? { photoURL: avatarUrl } : {}),
      });
    } catch (createError) {
      if (createError?.code !== "auth/uid-already-exists") throw createError;
      const authUpdates = {};
      if (profile?.displayName) authUpdates.displayName = profile.displayName;
      if (profile?.avatarUrl) authUpdates.photoURL = profile.avatarUrl;
      if (Object.keys(authUpdates).length) await auth.updateUser(uid, authUpdates);
    }
  }

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(profileRef);
    const data = {
      steamId: steamId64,
      steamId64,
      authProvider: "steam",
      updatedAt: FieldValue.serverTimestamp(),
      lastLoginAt: FieldValue.serverTimestamp(),
      ...(displayName ? { displayName } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      ...(shouldLookupProfile ? { steamProfileAttemptAt: FieldValue.serverTimestamp() } : {}),
      ...(profile?.displayName || profile?.avatarUrl ? { steamSyncedAt: FieldValue.serverTimestamp() } : {}),
    };
    if (!snapshot.exists) data.createdAt = FieldValue.serverTimestamp();
    transaction.set(profileRef, data, { merge: true });
  });
  return uid;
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

async function authenticatedSteamUid(req, allowFormToken = false) {
  try {
    const authorization = req.headers.authorization || "";
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    const token = match?.[1] || (allowFormToken && typeof req.body?.idToken === "string" ? req.body.idToken : "");
    if (!token) throw new Error("unauthorized");
    const decoded = await auth.verifyIdToken(token);
    if (!/^steam_\d{17}$/.test(decoded.uid)) throw new Error("unauthorized");
    return decoded.uid;
  } catch {
    throw new Error("unauthorized");
  }
}

app.get("/me/social-links", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    const uid = await authenticatedSteamUid(req);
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
    await db.collection("users").doc(uid).set({
      twitchUrl,
      socialLinksUpdatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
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

async function sendRconCommand(command, timeoutMs = 5000) {
  if (!RCON_HOST || !Number.isInteger(RCON_PORT) || RCON_PORT < 1 || !RCON_PASSWORD || !["ws", "wss"].includes(RCON_PROTOCOL)) {
    throw new Error("RCON is not configured");
  }
  if (process.env.NODE_ENV === "production" && RCON_PROTOCOL !== "wss") throw new Error("Production RCON must use secure WebSocket (wss)");
  if (typeof WebSocket === "undefined") throw new Error("WebSocket client is unavailable in this Node runtime");
  const identifier = crypto.randomInt(1, 2_000_000_000);
  const socketUrl = RCON_PROTOCOL + "://" + RCON_HOST + ":" + RCON_PORT + "/" + encodeURIComponent(RCON_PASSWORD);
  return await new Promise((resolve, reject) => {
    const socket = new WebSocket(socketUrl);
    let settled = false;
    let timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch {}
      if (error) reject(error); else resolve(value);
    };
    timer = setTimeout(() => finish(new Error("RCON command timed out")), timeoutMs);
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ Identifier: identifier, Message: command, Name: "Rusty.Lub" }));
    }, { once: true });
    socket.addEventListener("message", (event) => {
      try {
        const response = JSON.parse(String(event.data));
        if (response.Identifier === identifier) finish(null, String(response.Message || ""));
      } catch {
        finish(new Error("Invalid RCON response"));
      }
    });
    socket.addEventListener("error", () => finish(new Error("RCON connection failed")), { once: true });
    socket.addEventListener("close", () => {
      finish(new Error("RCON connection closed before a response"));
    }, { once: true });
  });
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

app.get("/auth/steam", async (req, res) => {
  const frontendOrigin = req.query.origin === undefined
    ? FRONTEND_ORIGIN
    : resolveFrontendOrigin(req.query.origin, FRONTEND_ORIGINS);
  if (!frontendOrigin) return res.sendStatus(400);
  const state = crypto.randomBytes(32).toString("base64url");
  try {
    await db.collection("steamAuthStates").doc(sha256(state)).create({
      frontendOrigin,
      expiresAt: Timestamp.fromMillis(Date.now() + 5 * 60 * 1000),
    });
  } catch (error) {
    console.error("Steam auth state creation failed:", error?.code || "", error?.message || "unknown error");
    return res.sendStatus(503);
  }
  setStateCookie(res, state);
  return res.redirect(302, buildSteamOpenIdUrl(state));
});

app.get("/auth/steam/callback", async (req, res) => {
  let frontendOrigin = FRONTEND_ORIGIN;
  try {
    const state = parseCookies(req.headers.cookie)[STATE_COOKIE];
    if (!state || typeof req.query.state !== "string" || req.query.state !== state) {
      return frontendError(res, frontendOrigin);
    }
    const stateRef = db.collection("steamAuthStates").doc(sha256(state));
    const stateData = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(stateRef);
      if (!snapshot.exists) return null;
      const data = snapshot.data();
      transaction.delete(stateRef);
      if (FRONTEND_ORIGINS.includes(data?.frontendOrigin)) frontendOrigin = data.frontendOrigin;
      if (!data?.expiresAt || data.expiresAt.toMillis() <= Date.now() ||
          !FRONTEND_ORIGINS.includes(data.frontendOrigin)) return null;
      return data;
    });
    if (!stateData) return frontendError(res, frontendOrigin);
    frontendOrigin = stateData.frontendOrigin;

    const params = new URL(req.originalUrl, BACKEND_PUBLIC_URL).searchParams;
    const steamId64 = await verifySteamAssertion(params, state);
    const uid = await createOrUpdateSteamUser(steamId64);
    const customToken = await auth.createCustomToken(uid, { provider: "steam", steamId64, ...(isOwnerUid(uid) ? { role: "owner" } : {}) });
    const code = crypto.randomBytes(32).toString("base64url");

    await db.collection(EXCHANGE_COLLECTION).doc(sha256(code)).create({
      customToken,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 2 * 60 * 1000),
    });

    clearStateCookie(res);
    return res.redirect(303, frontendOrigin + "/account?steamCode=" + encodeURIComponent(code));
  } catch (error) {
    console.error("Steam sign-in failed:", error?.message || "unknown error");
    return frontendError(res, frontendOrigin);
  }
});

app.get("/auth/steam/profile", async (req, res) => {
  try {
    const uid = await authenticatedSteamUid(req);
    const profileRef = db.collection("users").doc(uid);
    let snapshot = await profileRef.get();
    if (!snapshot.exists) return res.status(404).json({ error: "profile_not_found" });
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
      await profileRef.set({ steamProfileAttemptAt: FieldValue.serverTimestamp() }, { merge: true });
      const fresh = await getSteamProfile(uid.slice("steam_".length));
      const update = {};
      if (fresh?.displayName) update.displayName = fresh.displayName;
      if (fresh?.avatarUrl) update.avatarUrl = fresh.avatarUrl;
      if (fresh?.displayName || fresh?.avatarUrl) {
        update.steamSyncedAt = FieldValue.serverTimestamp();
        await profileRef.set(update, { merge: true });
        await auth.updateUser(uid, {
          ...(fresh.displayName ? { displayName: fresh.displayName } : {}),
          ...(fresh.avatarUrl ? { photoURL: fresh.avatarUrl } : {}),
        }).catch(() => {});
      }
      snapshot = await profileRef.get();
    }
    return res.status(200).json({ ...snapshot.data(), role: isOwnerUid(uid) ? "owner" : "player", isOwner: isOwnerUid(uid) });
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
});

app.get("/admin/users", async (req, res) => {
  let uid;
  try {
    uid = await authenticatedSteamUid(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isOwnerUid(uid)) return res.sendStatus(403);

  const rawCursor = typeof req.query.cursor === "string" ? req.query.cursor : "";
  if (rawCursor && !/^steam_\d{17}$/.test(rawCursor)) {
    return res.status(400).json({ error: "invalid_cursor" });
  }

  try {
    const pageSize = 200;
    let usersQuery = db.collection("users")
      .orderBy(FieldPath.documentId())
      .limit(pageSize);
    if (rawCursor) usersQuery = usersQuery.startAfter(rawCursor);
    const snapshot = await usersQuery.get();
    const users = await Promise.all(snapshot.docs.map(async (document) => {
      const data = document.data() || {};
      let authUser = null;
      try { authUser = await auth.getUser(document.id); } catch {}
      const registeredAt = data.createdAt?.toDate?.()?.toISOString?.() ||
        (authUser?.metadata?.creationTime ? new Date(authUser.metadata.creationTime).toISOString() : null);
      const lastAuthorizedAt = data.lastLoginAt?.toDate?.()?.toISOString?.() ||
        (authUser?.metadata?.lastSignInTime ? new Date(authUser.metadata.lastSignInTime).toISOString() : null);
      const steamId64 = typeof data.steamId64 === "string" ? data.steamId64 :
        (typeof data.steamId === "string" ? data.steamId : document.id.replace(/^steam_/, ""));
      const nickname = typeof data.displayName === "string" && data.displayName.trim()
        ? data.displayName.trim()
        : (typeof authUser?.displayName === "string" ? authUser.displayName : "Steam Player");
      return { steamId64, nickname, registeredAt, lastAuthorizedAt };
    }));
    return res.status(200).json({
      users,
      nextCursor: snapshot.size === pageSize ? snapshot.docs[snapshot.docs.length - 1].id : null,
    });
  } catch (error) {
    console.error("Admin user list failed:", error?.message || "unknown error");
    return res.status(500).json({ error: "user_list_failed" });
  }
});

app.post("/auth/steam/profile", async (req, res) => {
  try {
    const uid = await authenticatedSteamUid(req);
    const displayName = typeof req.body?.customDisplayName === "string" ? req.body.customDisplayName.trim() : "";
    if (displayName.length < 2 || displayName.length > 24) {
      return res.status(400).json({ error: "invalid_display_name" });
    }
    await db.collection("users").doc(uid).set({
      customDisplayName: displayName,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return res.status(200).json({ ok: true, customDisplayName: displayName });
  } catch {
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
  try {
    const customToken = await db.runTransaction(async (transaction) => {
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
    });

    if (!customToken) return res.status(401).json({ error: "code_expired_or_used" });
    return res.status(200).json({ customToken });
  } catch (error) {
    console.error("Steam token exchange failed:", error?.message || "unknown error");
    return res.status(500).json({ error: "exchange_failed" });
  }
});


app.post("/auth/discord/start", async (req, res) => {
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
    const state = crypto.randomBytes(32).toString("base64url");
    await db.collection("discordAuthStates").doc(sha256(state)).create({
      uid,
      frontendOrigin,
      expiresAt: Timestamp.fromMillis(Date.now() + 5 * 60 * 1000),
    });
    setDiscordStateCookie(res, state);
    return res.redirect(303, buildDiscordAuthorizeUrl(state));
  } catch (error) {
    const reason = error?.message === "unauthorized" ? "unauthorized" : "link_start_failed";
    return res.redirect(303, frontendOrigin + "/account?discordError=" + reason);
  }
});

app.get("/auth/discord/callback", async (req, res) => {
  let frontendOrigin = FRONTEND_ORIGIN;
  const fail = (reason = "link_failed") => {
    clearDiscordStateCookie(res);
    return res.redirect(303, frontendOrigin + "/account?discordError=" + encodeURIComponent(reason));
  };
  try {
    const state = parseCookies(req.headers.cookie)[DISCORD_STATE_COOKIE];
    if (!state || typeof req.query.state !== "string" || req.query.state !== state || typeof req.query.code !== "string") {
      return fail("state_invalid");
    }
    const stateRef = db.collection("discordAuthStates").doc(sha256(state));
    const stateData = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(stateRef);
      if (!snapshot.exists) return null;
      const data = snapshot.data();
      transaction.delete(stateRef);
      if (FRONTEND_ORIGINS.includes(data?.frontendOrigin)) frontendOrigin = data.frontendOrigin;
      if (!data?.expiresAt || data.expiresAt.toMillis() <= Date.now() ||
          !/^steam_\d{17}$/.test(data.uid || "") || !FRONTEND_ORIGINS.includes(data.frontendOrigin)) return null;
      return data;
    });
    if (!stateData) return fail("state_expired");
    frontendOrigin = stateData.frontendOrigin;
    const uid = stateData.uid;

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
    const guildJoin = await addDiscordUserToGuild(discordId, tokenData.access_token);
    const profileRef = db.collection("users").doc(uid);
    const linkRef = db.collection("discordLinks").doc(discordId);
    const username = String(discordUser.global_name || discordUser.username).slice(0, 80);
    const avatarUrl = typeof discordUser.avatar === "string"
      ? "https://cdn.discordapp.com/avatars/" + discordId + "/" + discordUser.avatar + ".png?size=128"
      : null;

    await db.runTransaction(async (transaction) => {
      const [profileSnapshot, linkSnapshot] = await Promise.all([
        transaction.get(profileRef),
        transaction.get(linkRef),
      ]);
      if (linkSnapshot.exists && linkSnapshot.data()?.uid !== uid) throw new Error("discord_already_linked");
      const previousDiscordId = profileSnapshot.data()?.discordId;
      if (previousDiscordId && previousDiscordId !== discordId) {
        const previousRef = db.collection("discordLinks").doc(String(previousDiscordId));
        const previousSnapshot = await transaction.get(previousRef);
        if (previousSnapshot.exists && previousSnapshot.data()?.uid === uid) transaction.delete(previousRef);
      }
      transaction.set(linkRef, { uid, linkedAt: FieldValue.serverTimestamp() });
      transaction.set(profileRef, {
        discordId,
        discordUsername: username,
        discordAvatarUrl: avatarUrl,
        discordLinkedAt: FieldValue.serverTimestamp(),
        discordGuildJoinStatus: guildJoin.status,
        ...(DISCORD_GUILD_ID ? { discordGuildId: DISCORD_GUILD_ID } : {}),
        ...(guildJoin.status === "joined"
          ? { discordGuildJoinedAt: FieldValue.serverTimestamp() }
          : { discordGuildJoinedAt: FieldValue.delete() }),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });
    clearDiscordStateCookie(res);
    return res.redirect(303, frontendOrigin + "/account?discordLinked=1&discordGuildJoin=" + guildJoin.status);
  } catch (error) {
    console.error("Discord account linking failed:", error?.message || "unknown error");
    return fail(error?.message === "discord_already_linked" ? "already_linked" : "link_failed");
  }
});

app.post("/auth/discord/unlink", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    const uid = await authenticatedSteamUid(req);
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
    return res.status(200).json({ ok: true });
  } catch {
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

// One event carries up to 40 players, which keeps Firestore writes low.
async function addStatsBatch(transaction, players, wipeId, publicStatsByPlayer) {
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
  const maxRefs = rows.filter((row) => Object.keys(row.max).length).flatMap((row) => row.refs);
  const previous = maxRefs.length ? await transaction.getAll(...maxRefs) : [];
  const before = new Map(previous.map((doc) => [doc.ref.path, doc.data() || {}]));
  for (const row of rows) {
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
      transaction.set(ref, data, { merge: true });
    }
  }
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
  if (!eventId || !["wipe_start", "session_end", "player_kill", "player_death", "resource_gathered", "stats_batch"].includes(type)) {
    return res.status(400).json({ error: "invalid_event" });
  }
  const eventRef = db.collection("rustStatsEvents").doc(sha256(eventId));
  const batchPlayers = type === "stats_batch" && Array.isArray(body.players) && body.players.length >= 1 && body.players.length <= 40 ? body.players : null;
  if (type === "stats_batch" && (!batchPlayers || !batchPlayers.every((entry) => validSteamId64(entry?.playerId)))) return res.status(400).json({ error: "invalid_batch" });
  const affectedPlayerIds = type === "wipe_start" ? [] : type === "stats_batch" ? [...new Set(batchPlayers.map((entry) => entry.playerId))] : [body.playerId, ...(type === "player_kill" ? [body.victimId] : [])];
  if (type !== "stats_batch" && !validSteamId64(body.playerId) && type !== "wipe_start") return res.status(400).json({ error: "invalid_player_id" });
  if (type === "player_kill" && !validSteamId64(body.victimId)) return res.status(400).json({ error: "invalid_victim_id" });
  try {
    const consentSnapshots = await Promise.all(affectedPlayerIds.map((id) => db.collection("publicStatsConsents").doc(id).get()));
    const publicStatsByPlayer = new Map(affectedPlayerIds.map((id, index) => [id, consentSnapshots[index].exists && consentSnapshots[index].data()?.enabled === true]));
    await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(eventRef);
      if (existing.exists) return;
      if (type === "wipe_start") {
        const wipeId = typeof body.wipeId === "string" && /^[A-Za-z0-9_-]{6,48}$/.test(body.wipeId) ? body.wipeId : "";
        if (!wipeId) throw new Error("invalid_wipe_id");
        const wipeRef = db.collection(RUST_STATS_WIPES_COLLECTION).doc(wipeId);
        transaction.set(wipeRef, {
          wipeId,
          kind: body.wipeKind === "global" ? "global" : "map",
          label: safePlayerName(body.label) || wipeId,
          startedAt: Timestamp.now(),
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
          await addStatsBatch(transaction, batchPlayers, wipeId, publicStatsByPlayer);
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
      res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=15");
      return res.status(200).json(cached.payload);
    }
    const consentSnapshot = await db.collection("publicStatsConsents").where("enabled", "==", true).get();
    const playerSnapshots = await Promise.all(consentSnapshot.docs.map((consent) => collection.doc(consent.id).get()));
    const rows = playerSnapshots.flatMap((doc, index) => {
      if (!doc.exists) return [];
      const data = doc.data();
      const consent = consentSnapshot.docs[index].data();
      if (data.publicStatsEnabled !== true || !Array.isArray(consent.dataCategories) || consent.dataCategories.length === 0) return [];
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
    res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=15");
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
    const snapshot = await db.collection("publicStatsConsents").doc(steamId64).get();
    const data = snapshot.data() || {};
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json({
      enabled: data.enabled === true,
      dataCategories: Array.isArray(data.dataCategories) ? data.dataCategories : [],
      documentVersion: data.documentVersion || null,
    });
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
});

app.post("/me/player-stats/public-consent", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  if (!req.is("application/json")) return res.sendStatus(415);
  if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "invalid_consent_choice" });
  let uid;
  try {
    uid = await authenticatedSteamUid(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  try {
    const steamId64 = uid.slice("steam_".length);
    const consentRef = db.collection("publicStatsConsents").doc(steamId64);
    const previous = await consentRef.get();
    const previousData = previous.data() || {};
    const enabled = req.body.enabled;
    const allowedCategories = ["displayName", "steamProfileLink", "kills", "deaths", "kd", "playtimeSeconds", "resourcesGathered", "pvpKills"];
    const requestedCategories = req.body.dataCategories;
    if (enabled && (!Array.isArray(requestedCategories) || requestedCategories.length < 1 || requestedCategories.length > allowedCategories.length || requestedCategories.some((item) => !allowedCategories.includes(item)))) {
      return res.status(400).json({ error: "invalid_consent_categories" });
    }
    const dataCategories = enabled
      ? [...new Set(requestedCategories)]
      : (Array.isArray(previousData.dataCategories) ? previousData.dataCategories : []);
    const eventDataCategories = enabled ? dataCategories : dataCategories;
    const documentVersion = "public-stats-2026-12-15-v4";
    const documentHash = sha256("Отдельное согласие на публикацию. Выбери категории данных самостоятельно: игровой ник; ссылка на профиль Steam (SteamID64); убийства; смерти; K/D; время в игре; собранные ресурсы; PvP-убийства. Разрешённые данные используются только для показа в рейтинге Rusty.Lub; проект не передаёт их третьим лицам для других целей. Согласие добровольное и может быть отозвано здесь в любой момент. Разрешаю публикацию выбранных категорий в публичном рейтинге Rusty.Lub. Получатель — все посетители сайта. Только отмеченные категории; дополнительные ограничения можно направить на почту из Политики конфиденциальности. I separately consent to publication. Select data categories yourself: in-game name; Steam profile link (SteamID64); kills; deaths; K/D; playtime; gathered resources; PvP kills. Permitted data is used only to display the Rusty.Lub leaderboard; the project does not transfer it to third parties for other purposes. Consent is voluntary and can be withdrawn here at any time. I agree to publish the selected categories in the Rusty.Lub public leaderboard. Recipient: all website visitors. Only checked categories are published; additional restrictions can be sent to the contact email in the Privacy Policy.");
    const consentEventRef = db.collection("publicStatsConsentEvents").doc(crypto.randomUUID());
    const consentBatch = db.batch();
    consentBatch.set(consentRef, {
      userId: uid,
      steamId64,
      enabled,
      dataCategories,
      documentVersion,
      documentHash,
      conditions: "Use only for display in the Rusty.Lub public leaderboard; no transfer by the project to third parties for other purposes.",
      publicId: previousData.publicId || crypto.randomUUID(),
      ...(enabled ? { grantedAt: FieldValue.serverTimestamp(), revokedAt: FieldValue.delete() } : { revokedAt: FieldValue.serverTimestamp() }),
      updatedAt: FieldValue.serverTimestamp(),
      source: "account-public-stats-control",
    }, { merge: true });
    consentBatch.set(consentEventRef, {
      userId: uid,
      steamId64,
      action: enabled ? "granted" : "withdrawn",
      dataCategories: eventDataCategories,
      documentVersion,
      documentHash,
      conditions: "Use only for display in the Rusty.Lub public leaderboard; no transfer by the project to third parties for other purposes.",
      source: "account-public-stats-control",
      occurredAt: FieldValue.serverTimestamp(),
    });
    await consentBatch.commit();
    publicStatsCache.clear();

    const [lifetime, wipePeriods] = await Promise.all([
      db.collection(RUST_STATS_COLLECTION).doc(steamId64).get(),
      db.collection(RUST_STATS_WIPES_COLLECTION).get(),
    ]);
    const refs = [];
    if (lifetime.exists) refs.push(lifetime.ref);
    const playerSnapshots = await Promise.all(wipePeriods.docs.map((wipe) => wipe.ref.collection("players").doc(steamId64).get()));
    for (const player of playerSnapshots) if (player.exists) refs.push(player.ref);
    for (let offset = 0; offset < refs.length; offset += 450) {
      const batch = db.batch();
      for (const ref of refs.slice(offset, offset + 450)) {
        batch.update(ref, { publicStatsEnabled: enabled, updatedAt: FieldValue.serverTimestamp() });
      }
      await batch.commit();
    }
    publicStatsCache.clear();
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json({ ok: true, enabled, dataCategories });
  } catch (error) {
    console.error("Public stats consent update failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "public_stats_consent_update_failed" });
  }
});

app.get("/me/player-stats", async (req, res) => {
  let uid;
  try { uid = await authenticatedSteamUid(req); }
  catch { return res.status(401).json({ error: "unauthorized" }); }
  res.setHeader("Cache-Control", "private, no-store");
  try {
    // The SteamID comes from the verified token, never from the request.
    return res.status(200).json(await readPlayerStats(db, uid.slice("steam_".length)));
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
    return res.status(200).json(await readPlayerRank(db, uid.slice("steam_".length), wipeId));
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
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=60");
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
    schedulerServiceAccount: VIP_SCHEDULER_SERVICE_ACCOUNT,
    rconHost: RCON_HOST,
    rconPort: RCON_PORT,
    rconProtocol: RCON_PROTOCOL,
    rconPassword: RCON_PASSWORD,
    vipPriceRub: VIP_PRICE_RUB,
    paymentMethod: PLATEGA_PAYMENT_METHOD,
  });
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

const processVipEntitlement = createVipEntitlementProcessor({
  db,
  FieldValue,
  Timestamp,
  sendRconCommand,
  buildVipGrantCommand,
  buildVipRemoveCommand,
  durationMs: VIP_DURATION_MS,
});

async function processVipQueueWorker() {
  const pending = await db.collection("entitlements").where("status", "in", ["grant_pending", "revoke_pending"]).limit(100).get();
  const expired = await db.collection("entitlements").where("status", "==", "active")
    .where("expiresAt", "<=", Timestamp.now()).limit(100).get();
  const staleOrders = await db.collection("orders").where("status", "in", ["creating", "pending"])
    .where("expiresAt", "<=", Timestamp.now()).limit(100).get();
  const suspendedExpired = await db.collection("entitlements").where("status", "==", "suspended")
    .where("expiresAt", "<=", Timestamp.now()).limit(100).get();
  let processed = 0;
  for (const doc of pending.docs) {
    await processVipEntitlement(doc.ref);
    processed += 1;
  }
  for (const suspendedDoc of suspendedExpired.docs) {
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(suspendedDoc.ref);
      if (!current.exists || current.data()?.status !== "suspended" ||
          current.data()?.expiresAt?.toMillis?.() > Date.now()) return;
      transaction.update(suspendedDoc.ref, {
        status: "expired",
        expiredAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
    processed += 1;
  }
  for (const orderDoc of staleOrders.docs) {
    const orderLockRef = db.collection("paymentLocks").doc(orderDoc.data()?.userId || "");
    await db.runTransaction(async (transaction) => {
      const [currentOrder, lock] = await Promise.all([transaction.get(orderDoc.ref), transaction.get(orderLockRef)]);
      if (!currentOrder.exists || !["creating", "pending"].includes(currentOrder.data()?.status) ||
          currentOrder.data()?.expiresAt?.toMillis?.() > Date.now()) return;
      transaction.update(orderDoc.ref, { status: "expired", updatedAt: FieldValue.serverTimestamp() });
      if (lock.exists && lock.data()?.orderId === orderDoc.id) {
        transaction.update(orderLockRef, { status: "expired", expiresAt: Timestamp.fromMillis(Date.now()), updatedAt: FieldValue.serverTimestamp() });
      }
    });
    processed += 1;
  }
  for (const doc of expired.docs) {
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(doc.ref);
      if (!current.exists || current.data()?.status !== "active" ||
          current.data()?.expiresAt?.toMillis?.() > Date.now()) return;
      transaction.update(doc.ref, {
        status: "revoke_pending",
        revokeToStatus: "expired",
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
    await processVipEntitlement(doc.ref);
    processed += 1;
  }
  return processed;
}

app.get("/vip/config", async (_req, res) => {
  let bridgeOnline = false;
  if (CARBON_SYNC_SECRET) {
    try {
      const status = await db.collection("systemStatus").doc("carbonBridge").get();
      const lastSeen = status.data()?.lastSeenAt?.toMillis?.() || 0;
      bridgeOnline = Date.now() - lastSeen < 90 * 1000;
    } catch {}
  }
  return res.status(200).json({
    enabled: Boolean(CARBON_SYNC_SECRET && bridgeOnline),
    mode: "beta",
    product: "VIP Queue Pass",
    price: VIP_BETA_PRICE_RUB,
    currency: "RUB",
    durationDays: VIP_DURATION_DAYS,
    charged: false,
  });
});

app.get("/vip/me", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  try {
    const uid = await authenticatedSteamUid(req);
    const steamId64 = uid.slice("steam_".length);
    const [entitlementSnapshot, ordersSnapshot] = await Promise.all([
      db.collection("vipEntitlements").doc(steamId64).get(),
      db.collection("vipOrders").where("uid", "==", uid).limit(10).get(),
    ]);
    const entitlement = entitlementSnapshot.exists ? entitlementSnapshot.data() : null;
    const orders = ordersSnapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        amount: data.amount,
        currency: data.currency,
        status: data.status,
        createdAt: data.createdAt?.toDate?.().toISOString() || null,
        charged: false,
      };
    }).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    return res.status(200).json({
      entitlement: entitlement ? {
        id: steamId64,
        status: entitlement.status,
        expiresAt: entitlement.expiresAt?.toDate?.().toISOString() || null,
      } : null,
      orders,
    });
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
});

app.post("/vip/order", async (req, res) => {
  if (!requestFrontendOrigin(req)) return res.sendStatus(403);
  if (!req.is("application/json")) return res.sendStatus(415);
  if (!CARBON_SYNC_SECRET) return res.status(503).json({ error: "carbon_bridge_not_configured" });
  try {
    const uid = await authenticatedSteamUid(req);
    const steamId64 = uid.slice("steam_".length);
    if (!isValidSteamId64(steamId64)) return res.status(403).json({ error: "steam_identity_required" });
    const requestId = req.body?.requestId;
    if (typeof requestId !== "string" || !/^[0-9a-f-]{36}$/i.test(requestId)) {
      return res.status(400).json({ error: "invalid_request_id" });
    }

    const bridgeStatus = await db.collection("systemStatus").doc("carbonBridge").get();
    const lastSeen = bridgeStatus.data()?.lastSeenAt?.toMillis?.() || 0;
    if (Date.now() - lastSeen >= 90 * 1000) {
      return res.status(503).json({ error: "carbon_bridge_offline" });
    }

    const profile = await db.collection("users").doc(uid).get();
    const displayName = String(profile.data()?.customDisplayName || profile.data()?.displayName || "Rusty.Lub Player").slice(0, 64);
    const requestKey = sha256(uid + ":" + requestId);
    const requestRef = db.collection("vipBetaRequests").doc(requestKey);
    const orderRef = db.collection("vipOrders").doc(requestKey);
    const entitlementRef = db.collection("vipEntitlements").doc(steamId64);
    const deliveryRef = db.collection("vipDeliveryQueue").doc(requestKey);
    const expiryRef = db.collection("vipExpiryQueue").doc(steamId64);

    await db.runTransaction(async (transaction) => {
      const [existingRequest, currentEntitlement] = await Promise.all([
        transaction.get(requestRef),
        transaction.get(entitlementRef),
      ]);
      if (existingRequest.exists) return;
      const now = Date.now();
      const currentExpiry = currentEntitlement.data()?.expiresAt?.toMillis?.() || 0;
      const expiresAtMs = nextVipExpiry(now, currentExpiry);
      const startsAtMs = currentExpiry > now ? currentExpiry : now;
      const expiresAt = Timestamp.fromMillis(expiresAtMs);

      transaction.create(requestRef, {
        uid, steamId64, orderId: requestKey, status: "created",
        createdAt: FieldValue.serverTimestamp(),
      });
      transaction.create(orderRef, {
        uid, steamId64, displayName,
        product: "vip_queue_pass_10d",
        mode: "beta",
        provider: "test",
        amount: VIP_BETA_PRICE_RUB,
        currency: "RUB",
        charged: false,
        paymentStatus: "not_charged",
        durationDays: VIP_DURATION_DAYS,
        status: "test_created",
        createdAt: FieldValue.serverTimestamp(),
        startsAt: Timestamp.fromMillis(startsAtMs),
        expiresAt,
      });
      transaction.set(entitlementRef, {
        uid, steamId64, displayName,
        product: "VIP Queue Pass",
        status: "pending_delivery",
        startsAt: Timestamp.fromMillis(startsAtMs),
        expiresAt,
        lastOrderId: requestKey,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      transaction.create(deliveryRef, {
        type: "grant",
        transactionId: requestKey,
        steamId64,
        status: "pending",
        createdAt: FieldValue.serverTimestamp(),
      });
      transaction.set(expiryRef, {
        steamId64,
        dueAt: expiresAt,
        status: "scheduled",
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });

    const [orderSnapshot, entitlementSnapshot] = await Promise.all([orderRef.get(), entitlementRef.get()]);
    const entitlement = entitlementSnapshot.data();
    return res.status(201).json({
      orderId: requestKey,
      mode: "beta",
      charged: false,
      amount: VIP_BETA_PRICE_RUB,
      currency: "RUB",
      status: orderSnapshot.data()?.status || "test_created",
      entitlement: {
        status: entitlement?.status || "pending_delivery",
        expiresAt: entitlement?.expiresAt?.toDate?.().toISOString() || null,
      },
      message: "Beta test order created. No money was charged.",
    });
  } catch (error) {
    console.error("VIP Beta order creation failed:", error?.message || "unknown error");
    return res.status(error?.message === "unauthorized" ? 401 : 500).json({ error: "vip_beta_order_failed" });
  }
});

async function requireCarbon(req, res, next) {
  const authorization = req.headers.authorization || "";
  const supplied = /^Bearer\s+(.+)$/i.exec(authorization)?.[1] || "";
  if (!CARBON_SYNC_SECRET) return res.sendStatus(503);
  if (!constantTimeSecretMatch(supplied, CARBON_SYNC_SECRET)) return res.sendStatus(401);
  return next();
}

async function leaseCarbonJob(collectionName, documentId, kind) {
  const ref = db.collection(collectionName).doc(documentId);
  const leaseToken = crypto.randomBytes(24).toString("base64url");
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return null;
    const data = snapshot.data();
    const now = Date.now();
    const leaseExpired = data.status === "processing" && (data.leaseUntil?.toMillis?.() || 0) <= now;
    const ready = kind === "grant"
      ? data.status === "pending" || leaseExpired
      : (data.status === "scheduled" || leaseExpired) && (data.dueAt?.toMillis?.() || Infinity) <= now;
    if (!ready) return null;

    const entitlementRef = db.collection("vipEntitlements").doc(data.steamId64);
    const entitlementSnapshot = await transaction.get(entitlementRef);
    const entitlement = entitlementSnapshot.data();
    const expiry = entitlement?.expiresAt?.toMillis?.() || 0;
    if (!entitlementSnapshot.exists) {
      transaction.set(ref, { status: "expired", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return null;
    }
    if (kind === "grant" && (expiry <= now || entitlement.status === "review_required")) {
      transaction.set(ref, { status: "expired", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return null;
    }
    if (kind === "expire" && expiry > now) {
      transaction.set(ref, {
        status: "scheduled", dueAt: entitlement.expiresAt,
        leaseToken: FieldValue.delete(), leaseUntil: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return null;
    }

    transaction.set(ref, {
      status: "processing",
      leaseToken,
      leaseUntil: Timestamp.fromMillis(now + 60 * 1000),
      attempts: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { id: documentId, type: kind, steamId64: data.steamId64, leaseToken };
  });
}

app.get("/internal/carbon/jobs", requireCarbon, async (_req, res) => {
  try {
    const nowTimestamp = Timestamp.fromMillis(Date.now());
    const [pendingGrants, expiredGrantLeases, dueExpiries] = await Promise.all([
      db.collection("vipDeliveryQueue").where("status", "==", "pending").limit(20).get(),
      db.collection("vipDeliveryQueue").where("leaseUntil", "<=", nowTimestamp).limit(20).get(),
      db.collection("vipExpiryQueue").where("dueAt", "<=", nowTimestamp).limit(50).get(),
    ]);
    const grantDocs = [
      ...pendingGrants.docs,
      ...expiredGrantLeases.docs.filter((doc) => doc.data().status === "processing"),
    ];
    const jobs = [];
    for (const doc of grantDocs) {
      const job = await leaseCarbonJob("vipDeliveryQueue", doc.id, "grant");
      if (job) jobs.push(job);
    }
    for (const doc of dueExpiries.docs) {
      const job = await leaseCarbonJob("vipExpiryQueue", doc.id, "expire");
      if (job) jobs.push(job);
    }
    await db.collection("systemStatus").doc("carbonBridge").set({
      lastSeenAt: FieldValue.serverTimestamp(), status: "online",
    }, { merge: true });
    return res.status(200).json({ jobs });
  } catch (error) {
    console.error("Carbon job polling failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "carbon_queue_unavailable" });
  }
});

app.post("/internal/carbon/ack", requireCarbon, async (req, res) => {
  const { type, id, leaseToken, success, message: jobMessage } = req.body || {};
  if (!["grant", "expire"].includes(type) || typeof id !== "string" ||
      typeof leaseToken !== "string" || typeof success !== "boolean") {
    return res.status(400).json({ error: "invalid_acknowledgement" });
  }
  const collectionName = type === "grant" ? "vipDeliveryQueue" : "vipExpiryQueue";
  const jobRef = db.collection(collectionName).doc(id);
  try {
    await db.runTransaction(async (transaction) => {
      const jobSnapshot = await transaction.get(jobRef);
      if (!jobSnapshot.exists || jobSnapshot.data().status !== "processing" ||
          jobSnapshot.data().leaseToken !== leaseToken) {
        throw new Error("Carbon job lease is no longer valid");
      }
      const job = jobSnapshot.data();
      const entitlementRef = db.collection("vipEntitlements").doc(job.steamId64);
      const entitlementSnapshot = await transaction.get(entitlementRef);
      const entitlement = entitlementSnapshot.data();
      const expiry = entitlement?.expiresAt?.toMillis?.() || 0;
      const now = Date.now();

      if (type === "grant") {
        const orderRef = db.collection("vipOrders").doc(job.transactionId || id);
        const orderSnapshot = await transaction.get(orderRef);
        if (success && entitlementSnapshot.exists && expiry > now) {
          transaction.set(entitlementRef, { status: "active", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          if (orderSnapshot.exists) transaction.set(orderRef, { status: "delivered", deliveredAt: FieldValue.serverTimestamp() }, { merge: true });
          transaction.set(jobRef, {
            status: "completed", completedAt: FieldValue.serverTimestamp(),
            leaseToken: FieldValue.delete(), leaseUntil: FieldValue.delete(),
          }, { merge: true });
        } else if (success) {
          if (entitlementSnapshot.exists) transaction.set(entitlementRef, { status: "expired", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          transaction.set(jobRef, {
            status: "expired", completedAt: FieldValue.serverTimestamp(),
            leaseToken: FieldValue.delete(), leaseUntil: FieldValue.delete(),
          }, { merge: true });
        } else {
          transaction.set(jobRef, {
            status: "pending", lastError: String(jobMessage || "Carbon grant failed").slice(0, 300),
            leaseToken: FieldValue.delete(), leaseUntil: FieldValue.delete(),
          }, { merge: true });
        }
      } else if (success && entitlementSnapshot.exists && expiry > now) {
        transaction.set(jobRef, {
          status: "scheduled", dueAt: entitlement.expiresAt,
          leaseToken: FieldValue.delete(), leaseUntil: FieldValue.delete(),
        }, { merge: true });
        transaction.set(entitlementRef, { status: "pending_delivery", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        const restoreId = "restore_" + id + "_" + String(expiry);
        transaction.set(db.collection("vipDeliveryQueue").doc(restoreId), {
          type: "grant", transactionId: restoreId, steamId64: job.steamId64,
          status: "pending", createdAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      } else if (success) {
        transaction.set(jobRef, {
          status: "completed", completedAt: FieldValue.serverTimestamp(),
          leaseToken: FieldValue.delete(), leaseUntil: FieldValue.delete(),
        }, { merge: true });
        if (entitlementSnapshot.exists) transaction.set(entitlementRef, {
          status: "expired", expiredAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      } else {
        transaction.set(jobRef, {
          status: "scheduled", dueAt: Timestamp.fromMillis(now + 30 * 1000),
          lastError: String(jobMessage || "Carbon expiry failed").slice(0, 300),
          leaseToken: FieldValue.delete(), leaseUntil: FieldValue.delete(),
        }, { merge: true });
      }
    });
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error("Carbon acknowledgement failed:", error?.message || "unknown error");
    return res.status(409).json({ error: "carbon_acknowledgement_rejected" });
  }
});

app.post("/payments/orders", async (_req, res) => res.status(410).json({ error: "beta_mode_only" }));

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

if (process.env.NODE_ENV !== "test") {
  app.listen(PORT, "0.0.0.0", () => {
    console.log("Rusty.Lub Steam auth backend listening on port " + PORT);
  });
}

export { parseSteamCommunityXml, app, parseCookies, sha256, steamIdFromClaim, buildSteamOpenIdUrl, verifySteamAssertion, buildDiscordAuthorizeUrl, parseRustServerInfo, sendRconCommand, processVipEntitlement, processVipQueueWorker, isVipCheckoutEnabled, isVipSchedulerRequest, requestFrontendOrigin };
