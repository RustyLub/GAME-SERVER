import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import express from "express";
import { registerAdminRoutes } from "./admin-routes.js";
import { calculateActivityReward, getPlaytimeDelta, queueActivityReward, serializeActivityLeaderboard } from "./activity-points.js";
import { ensurePublicId, getActiveBan, recordAccess } from "./user-registry.js";
import { isPublicId } from "./admin-tools.js";
import { createPrivateAccessTools, visitorIp } from "./private-access.js";
import { createFakeDb, FieldValue, Timestamp } from "./fake-firestore.js";

const OWNER = "76561199180387602";
const ADMIN = "76561198000000001";
const PLAYER = "76561198000000002";
const OTHER_ADMIN = "76561198000000003";
const MODERATOR = "76561198000000004";
const ENV_OWNER = "76561198000000005";

async function setup({ extraOwnerIds = [], f7ServerToken = "", listRecentAccess = () => [], supabaseAuth = null, supabaseAdminOverviewRead = null, supabaseCommerceRead = null, supabaseCmsRead = null, supabaseRustStatsSessionRead = null, supabaseRustStatsSessionWrite = null, supabaseNotifications = null, supabaseSupportChats = null, supabaseAdminOrders = null } = {}) {
  const db = createFakeDb();
  const calls = { updateUser: [], revoke: [], rcon: [], rconWeb: [] };
  const auth = {
    updateUser: async (uid, data) => { calls.updateUser.push([uid, data]); },
    revokeRefreshTokens: async (uid) => { calls.revoke.push(uid); },
  };
  const now = Date.now();
  const eventStream = {
    started: false,
    start() { this.started = true; },
    list() { return [{ id: "event-1", type: "chat", message: "test event", at: new Date().toISOString() }]; },
  };
  const seed = async (steamId, extra = {}, offset = 0) => db.collection("users").doc("steam_" + steamId).set({
    steamId64: steamId, displayName: "Player " + steamId.slice(-2), createdAt: Timestamp.fromMillis(now - offset), ...extra,
  });
  await seed(OWNER, { displayName: "Boss" }, 1000);
  await seed(ADMIN, { role: "admin", displayName: "Moder" }, 2000);
  await seed(OTHER_ADMIN, { role: "admin", displayName: "Moder2" }, 2500);
  await seed(PLAYER, { displayName: "Alice" }, 3000);
  await seed(MODERATOR, { role: "moderator", displayName: "Mod" }, 3500);

  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use((req, _res, next) => {
    const supabaseRole = req.headers["x-supabase"];
    if (supabaseRole) {
      req.supabaseIdentity = { steamId64: String(req.headers["x-uid"] || "").replace(/^steam_/, "") };
      req.supabaseAppUser = { role: supabaseRole === "moderator" ? "moderator" : "admin" };
    }
    next();
  });
  registerAdminRoutes({
    app, db, auth, supabaseAuth, supabaseNotifications, supabaseSupportChats, supabaseAdminOrders, supabaseAdminOverviewRead, supabaseCommerceRead, supabaseCmsRead, supabaseRustStatsSessionRead, supabaseRustStatsSessionWrite, FieldValue, Timestamp,
    authenticatedSteamUid: async (req) => { const uid = req.headers["x-uid"]; if (!uid) throw new Error("unauthorized"); return String(uid); },
    requestFrontendOrigin: () => "https://rusty-lub.online",
    ownerIds: new Set([OWNER, ...extraOwnerIds]),
    sendRconCommand: async (command) => { calls.rcon.push(command); },
    sendWebRconCommand: async (command) => {
      calls.rconWeb.push(command);
      if (command === "serverinfo") return JSON.stringify({
        Hostname: "Rusty.Lub EU Medium", Framerate: 120, Players: 1, MaxPlayers: 200,
        Queued: 2, Joining: 1, Map: "Procedural Map", WorldSize: 4000, WorldSeed: 12345,
        SaveCreatedTime: "2026-12-16T00:00:00.000Z", EntityCount: 79575,
      });
      if (command === "playerlist") return JSON.stringify([{
        SteamID: PLAYER, DisplayName: 'Alice "A"', Address: "203.0.113.12:28015",
        Ping: 42, ConnectedSeconds: 3661,
      }]);
      return "ok";
    },
    muteCommandTemplate: 'mute {steamId64} "{reason}" {durationSeconds}',
    unmuteCommandTemplate: "unmute {steamId64}",
    f7ServerToken,
    webRconEventStream: eventStream,
    status: { vipCheckout: false },
    ensurePublicId: (uid) => ensurePublicId(db, FieldValue, uid),
    listRecentAccess,
  });
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const call = async (as, method, path, body, siteId, supabaseRole = null) => {
    const response = await fetch(base + path, {
      method, headers: { ...(as ? { "x-uid": "steam_" + as } : {}), ...(siteId ? { "X-Site-Id": siteId } : {}), ...(supabaseRole ? { "x-supabase": supabaseRole } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };
  return { db, calls, call, base, eventStream, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("private monitoring falls back to current RAM visitor events during Firestore quota exhaustion", async () => {
  const now = new Date().toISOString();
  const t = await setup({ listRecentAccess: () => [{ id: "ram-1", siteId: "rusty-lub-online", ip: "203.0.113.8", steamId64: OWNER, nickname: "[EAC]{CHEATER} Rusty.Lub", sessionHash: "owner-session", path: "/cms/me", lastSeenAt: now, createdAt: now, browser: "Firefox", os: "Windows", device: "Desktop" }] });
  try {
    const originalCollection = t.db.collection;
    t.db.collection = (name) => {
      if (name === "cmsSites") return { doc: () => ({
        get: async () => { throw Object.assign(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded"), { code: 8 }); },
        set: async () => { throw Object.assign(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded"), { code: 8 }); },
        collection: () => ({
          orderBy: () => ({ limit: () => ({ get: async () => { throw Object.assign(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded"), { code: 8 }); } }) }),
          where: () => ({ orderBy: () => ({ limit: () => ({ get: async () => { throw Object.assign(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded"), { code: 8 }); } }) }) }),
        }),
      }) };
      return originalCollection(name);
    };
    const logs = await t.call(OWNER, "GET", "/cms/private-logs");
    assert.equal(logs.status, 200);
    assert.equal(logs.body.entries[0].ip, "203.0.113.8");
    const online = await t.call(OWNER, "GET", "/cms/private-logs/online");
    assert.equal(online.status, 200);
    assert.equal(online.body.visitors[0].steamId64, OWNER);
  } finally { await t.close(); }
});

test("visitor IP resolution prefers verified Cloudflare, then forwarded and real IP headers", () => {
  assert.equal(visitorIp({ headers: { "cf-connecting-ip": "2001:db8::1", "cf-ray": "abc-LHR", "x-forwarded-for": "203.0.113.1" }, ip: "10.0.0.1" }), "2001:db8::1");
  assert.equal(visitorIp({ headers: { "x-forwarded-for": "203.0.113.2, 10.0.0.1" }, ip: "10.0.0.1" }), "203.0.113.2");
  assert.equal(visitorIp({ headers: { "x-real-ip": "198.51.100.4" }, ip: "10.0.0.1" }), "198.51.100.4");
  assert.equal(visitorIp({ headers: {}, ip: "192.0.2.9" }), "192.0.2.9");
});

test("raw known IP history is isolated from the user-readable profile document", async () => {
  const t = await setup();
  try {
    const tools = createPrivateAccessTools({
      db: t.db, FieldValue, Timestamp, secret: "private-access-test-secret-0123456789",
      authenticatedSteamUid: async () => "steam_" + PLAYER,
    });
    await tools.record({
      headers: {
        "x-forwarded-for": "203.0.113.55, 10.0.0.1",
        origin: "https://rusty-lub.online",
        "x-visitor-session": "session-identifier-at-least-20-chars",
        "user-agent": "Mozilla/5.0 Firefox/162.0",
      },
      ip: "10.0.0.1", originalUrl: "/account", url: "/account",
    }, { path: "/account" });
    const publicProfile = await t.db.collection("users").doc("steam_" + PLAYER).get();
    assert.equal(publicProfile.data().knownIps, undefined);
    const privateHistory = await t.db.collection("users").doc("steam_" + PLAYER)
      .collection("privateSecurity").doc("access").get();
    assert.equal(privateHistory.data().knownIps[0].ip, "203.0.113.55");
    assert.equal((await t.db.collection("cmsSites").doc("rusty-lub-online")
      .collection("privateAccessLogs").get()).size, 1);
  } finally { await t.close(); }
});

test("configured owner SteamID64 is authorized from the allowlist without Firestore writes", async () => {
  const t = await setup({ extraOwnerIds: [` ${ENV_OWNER} `] });
  try {
    const response = await t.call(ENV_OWNER, "GET", "/cms/me");
    assert.equal(response.status, 200);
    assert.equal(response.body.role, "owner");
    assert.equal(response.body.steamId64, ENV_OWNER);
    assert.equal((await t.db.collection("users").doc("steam_" + ENV_OWNER).get()).exists, false);
    const primary = await t.call(OWNER, "GET", "/cms/me");
    assert.equal(primary.body.role, "owner");
    assert.equal((await t.db.collection("users").doc("steam_" + OWNER).get()).data().role, undefined);
  } finally { await t.close(); }
});

test("access: anonymous 401, player 403, admin and owner allowed", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(null, "GET", "/cms/overview")).status, 401);
    assert.equal((await t.call(PLAYER, "GET", "/cms/overview")).status, 403);
    assert.equal((await t.call(ADMIN, "GET", "/cms/overview")).status, 200);
    assert.equal((await t.call(null, "GET", "/cms/live")).status, 401);
    assert.equal((await t.call(PLAYER, "GET", "/cms/live")).status, 403);
    const me = await t.call(OWNER, "GET", "/cms/me");
    assert.equal(me.body.role, "owner");
    assert.equal(me.body.publicId, null);
    assert.equal((await t.call(ADMIN, "GET", "/cms/audit")).status, 200);
    assert.equal((await t.call(OWNER, "GET", "/cms/audit")).status, 200);
  } finally { await t.close(); }
});


test("support inbox is visible to moderators and admins; only admins can reply or manage status", async () => {
  const conversation = {
    id: "support-1", conversation_type: "user", user_id: "user-1", order_id: null,
    subject: "Website support", status: "open", assigned_admin_uid: null,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(), last_message_at: new Date().toISOString(),
    customer: { id: "user-1", steam_id64: PLAYER, display_name: "Alice" },
  };
  const messages = [];
  const supportCalls = [];
  const supabaseSupportChats = {
    listAdminConversations: async (type, status) => {
      supportCalls.push(["list", type, status]);
      return [{ ...conversation }];
    },
    getAdminConversation: async (id) => id === conversation.id ? { ...conversation, messages: [...messages], order: null } : null,
    getConversation: async (id) => id === conversation.id ? { ...conversation } : null,
    sendMessage: async (input) => {
      supportCalls.push(["send", input]);
      const row = { id: "message-" + (messages.length + 1), sender_user_id: input.userId, sender_role: input.role, message: input.message, internal_only: input.internalOnly === true, created_at: new Date().toISOString() };
      messages.push(row);
      return row;
    },
    updateConversation: async (id, patch) => {
      supportCalls.push(["update", id, patch]);
      Object.assign(conversation, patch.status ? { status: patch.status } : {});
      return { ...conversation };
    },
  };
  const t = await setup({ supabaseSupportChats });
  try {
    const listed = await t.call(ADMIN, "GET", "/cms/support/chats?type=user&status=open", undefined, undefined, "admin");
    assert.equal(listed.status, 200);
    assert.equal(listed.body.conversations[0].id, conversation.id);
    assert.deepEqual(supportCalls[0], ["list", "user", "open"]);

    const moderatorDetail = await t.call(MODERATOR, "GET", "/cms/support/chats/" + conversation.id, undefined, undefined, "moderator");
    assert.equal(moderatorDetail.status, 200);
    assert.equal(moderatorDetail.body.conversation.id, conversation.id);
    assert.equal((await t.call(MODERATOR, "POST", "/cms/support/chats/" + conversation.id + "/reply", { message: "No access" }, undefined, "moderator")).status, 403);
    assert.equal((await t.call(MODERATOR, "PATCH", "/cms/support/chats/" + conversation.id, { status: "closed" }, undefined, "moderator")).status, 403);
    assert.equal((await t.call(PLAYER, "GET", "/cms/support/chats?type=user")).status, 403);

    const note = await t.call(ADMIN, "POST", "/cms/support/chats/" + conversation.id + "/reply", { message: "Internal note", internalOnly: true }, undefined, "admin");
    assert.equal(note.status, 201);
    assert.equal(messages[0].internal_only, true);
    assert.equal(supportCalls.some((entry) => entry[0] === "update"), false);

    const reply = await t.call(ADMIN, "POST", "/cms/support/chats/" + conversation.id + "/reply", { message: "Public reply" }, undefined, "admin");
    assert.equal(reply.status, 201);
    assert.equal(messages[1].internal_only, false);
    assert.equal(messages[1].sender_role, "admin");
    assert.equal(conversation.status, "waiting_user");

    const closed = await t.call(OWNER, "PATCH", "/cms/support/chats/" + conversation.id, { status: "closed" }, undefined, "admin");
    assert.equal(closed.status, 200);
    assert.equal(conversation.status, "closed");
  } finally { await t.close(); }
});

test("primary site is first in the site registry and public config contains the seeded site data", async () => {
  const t = await setup();
  try {
    const sites = await t.call(OWNER, "GET", "/cms/sites");
    assert.equal(sites.body.sites[0].id, "rusty-lub-online");
    const config = await fetch(t.base + "/public/site-config?siteId=rusty-lub-online").then((response) => response.json());
    assert.equal(config.site.domain, "rusty-lub.online");
    assert.equal(config.server.serverAddress, "202.36.95.233:26536");
    assert.equal(config.contacts.email, "rusty.lub-slq@inbox.ru");
    assert.equal(config.pages.length, 0);
    assert.equal("webhooks" in config.settings, false);
  } finally { await t.close(); }
});

test("first overview request provisions the default site pages and counts them immediately", async () => {
  const t = await setup();
  try {
    const overview = await t.call(OWNER, "GET", "/cms/overview");
    assert.equal(overview.status, 200);
    assert.equal(overview.body.siteId, "rusty-lub-online");
    assert.equal(overview.body.counts.pages, 5);
    assert.equal(overview.body.counts.drafts, 5);
    const pages = await t.call(OWNER, "GET", "/cms/pages", undefined, "rusty-lub-online");
    assert.deepEqual(pages.body.pages.map((page) => page.title), ["Главная", "Сервер", "Правила", "Вайпы", "Новости"]);
    assert.equal(pages.body.pages.find((page) => page.id === "home").sections.length >= 4, true);
    assert.equal(pages.body.pages.find((page) => page.id === "home").status, "draft");
    assert.equal(pages.body.pages.find((page) => page.id === "server").slug, "servers");
    assert.equal(pages.body.pages.find((page) => page.id === "wipe").slug, "wipes");
    assert.equal((await t.db.collection("cmsSites").doc("rusty-lub-online").get()).exists, true);
  } finally { await t.close(); }
});

test("Firebase admin overview stays on Firestore when the Supabase commerce adapter exists", async () => {
  let supabaseCalls = 0;
  const supabaseCommerceRead = new Proxy({}, {
    get() {
      supabaseCalls += 1;
      throw new Error("Supabase commerce adapter must not be used by Firebase sessions");
    },
  });
  const t = await setup({ supabaseCommerceRead });
  try {
    const overview = await t.call(OWNER, "GET", "/cms/overview");
    assert.equal(overview.status, 200);
    assert.equal(supabaseCalls, 0);
  } finally {
    await t.close();
  }
});

test("overview counts users and bans", async () => {
  const t = await setup();
  try {
    const result = await t.call(OWNER, "GET", "/cms/overview");
    assert.equal(result.body.counts.users, 5);
    assert.equal(result.body.counts.banned, 0);
    assert.equal(result.body.recentUsers.length, 5);
    assert.equal(result.body.recentUsers[0].steamId64, OWNER);
    assert.deepEqual(result.body.recentOrders, []);
  } finally { await t.close(); }
});

test("overview exposes live visitor and anti-fraud metrics only to owner/admin and scopes them by site", async () => {
  const t = await setup();
  try {
    await t.call(OWNER, "GET", "/cms/overview", undefined, "rusty-lub-online");
    const logs = t.db.collection("cmsSites").doc("rusty-lub-online").collection("privateAccessLogs");
    const now = Date.now();
    await logs.doc("steam-a").set({
      ip: "203.0.113.42", steamId64: PLAYER, sessionHash: "session-a", path: "/account",
      lastSeenAt: Timestamp.fromMillis(now - 1000), createdAt: Timestamp.fromMillis(now - 1000), statusCode: 403, restrictedAttempt: true,
    });
    await logs.doc("steam-b").set({
      ip: "203.0.113.42", steamId64: ADMIN, sessionHash: "session-b", path: "/admin-v2",
      lastSeenAt: Timestamp.fromMillis(now - 2000), createdAt: Timestamp.fromMillis(now - 2000), statusCode: 404, restrictedAttempt: true,
    });
    await logs.doc("guest").set({
      ip: "198.51.100.10", steamId64: null, sessionHash: "session-c", path: "/",
      lastSeenAt: Timestamp.fromMillis(now - 3000), createdAt: Timestamp.fromMillis(now - 3000), statusCode: 200,
    });

    const admin = await t.call(ADMIN, "GET", "/cms/overview", undefined, "rusty-lub-online");
    assert.equal(admin.status, 200);
    assert.deepEqual(admin.body.privateMetrics.live, { total: 3, steam: 2, guests: 1 });
    assert.equal(admin.body.privateMetrics.newIpMatches, 1);
    assert.equal(admin.body.privateMetrics.anomalies1h, 2);
    assert.equal(admin.body.privateMetrics.popularPages.length > 0, true);

    const moderator = await t.call(MODERATOR, "GET", "/cms/overview", undefined, "rusty-lub-online");
    assert.equal(moderator.status, 200);
    assert.equal(Object.hasOwn(moderator.body, "privateMetrics"), false);
    assert.equal(JSON.stringify(moderator.body).includes("203.0.113.42"), false);

    const other = await t.call(OWNER, "POST", "/cms/sites", { domain: "metrics-other.example", name: "Metrics Other" });
    const isolated = await t.call(ADMIN, "GET", "/cms/overview", undefined, other.body.site.id);
    assert.equal(isolated.body.privateMetrics.live.total, 0);
    assert.equal(isolated.body.privateMetrics.newIpMatches, 0);
  } finally { await t.close(); }
});

test("overview finance and promos are isolated by selected site", async () => {
  const t = await setup();
  try {
    const other = await t.call(OWNER, "POST", "/cms/sites", { domain: "finance-other.example", name: "Finance Other" });
    const otherSiteId = other.body.site.id;
    const now = Timestamp.fromMillis(Date.now());
    await t.db.collection("orders").doc("default-paid").set({
      siteId: "rusty-lub-online", amount: 125, status: "paid", product: "VIP 7 days",
      createdAt: now, paidAt: now,
    });
    await t.db.collection("orders").doc("other-paid").set({
      siteId: otherSiteId, amount: 900, status: "paid", product: "Other VIP",
      createdAt: now, paidAt: now,
    });
    const defaultOverview = await t.call(ADMIN, "GET", "/cms/overview", undefined, "rusty-lub-online");
    const otherOverview = await t.call(ADMIN, "GET", "/cms/overview", undefined, otherSiteId);
    assert.equal(defaultOverview.body.finance.days30.revenue, 125);
    assert.equal(defaultOverview.body.finance.days30.orders, 1);
    assert.equal(otherOverview.body.finance.days30.revenue, 900);
    assert.equal(otherOverview.body.finance.days30.orders, 1);

    const promo = await t.call(ADMIN, "POST", "/cms/promos", {
      code: "OTHER10", type: "percent", value: 10, maxUses: 5,
    }, otherSiteId);
    assert.equal(promo.status, 201);
    assert.equal((await t.call(ADMIN, "GET", "/cms/promos", undefined, "rusty-lub-online")).body.promos.some((row) => row.code === "OTHER10"), false);
    assert.equal((await t.call(ADMIN, "GET", "/cms/promos", undefined, otherSiteId)).body.promos.some((row) => row.code === "OTHER10"), true);
  } finally { await t.close(); }
});

test("configured owner remains visible when the Firestore user document is missing", async () => {
  const t = await setup();
  try {
    await t.db.collection("users").doc("steam_" + OWNER).delete();
    const response = await t.call(OWNER, "GET", "/cms/users");
    const owner = response.body.users.find((row) => row.steamId64 === OWNER);
    assert.equal(owner?.displayName, "[EAC]{CHEATER} Rusty.Lub");
    assert.equal(owner?.role, "owner");
  } finally { await t.close(); }
});

test("user list, search by name, SteamID and public ID", async () => {
  const t = await setup();
  try {
    const all = await t.call(OWNER, "GET", "/cms/users");
    assert.equal(all.body.users.length, 5);
    assert.equal(all.body.users[0].steamId64, OWNER);
    assert.equal(all.body.users.find((row) => row.steamId64 === ADMIN).role, "admin");
    assert.equal(all.body.users.find((row) => row.steamId64 === OWNER).role, "owner");
    assert.equal((await t.call(OWNER, "GET", "/cms/users?q=Ali")).body.users[0].steamId64, PLAYER);
    assert.equal((await t.call(OWNER, "GET", "/cms/users?q=" + PLAYER)).body.users[0].displayName, "Alice");
    const publicId = await ensurePublicId(t.db, FieldValue, "steam_" + PLAYER);
    assert.equal((await t.call(OWNER, "GET", "/cms/users?q=" + publicId)).body.users[0].steamId64, PLAYER);
    assert.equal((await t.call(OWNER, "GET", "/cms/users?q=Nobody")).body.users.length, 0);
  } finally { await t.close(); }
});

test("a public ID is stable and unique", async () => {
  const db = createFakeDb();
  await db.collection("users").doc("steam_1").set({ a: 1 });
  const first = await ensurePublicId(db, FieldValue, "steam_1");
  assert.equal(await ensurePublicId(db, FieldValue, "steam_1"), first);
  assert.ok(isPublicId(first));
  assert.equal((await db.collection("publicIds").doc(first).get()).data().uid, "steam_1");
});

test("IP history keeps distinct addresses and ignores repeats", async () => {
  const db = createFakeDb();
  await recordAccess(db, FieldValue, "steam_1", "203.0.113.5");
  await recordAccess(db, FieldValue, "steam_1", "203.0.113.5");
  await recordAccess(db, FieldValue, "steam_1", "198.51.100.9");
  const data = (await db.collection("userAccess").doc("steam_1").get()).data();
  assert.equal(data.lastIp, "198.51.100.9");
  assert.deepEqual(data.ips.map((item) => item.ip), ["198.51.100.9", "203.0.113.5"]);
  assert.equal(data.ips[1].count, 1);
});

test("ban and unban: record, Firebase account, tokens and game server", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(ADMIN, "POST", "/cms/users/steam_" + PLAYER + "/ban", { reason: "x" })).body.error, "reason_required");
    const ban = await t.call(ADMIN, "POST", "/cms/users/steam_" + PLAYER + "/ban", { reason: "Cheats", days: 7, gameBan: true });
    assert.equal(ban.status, 200);
    assert.equal(ban.body.game, "done");
    assert.ok(await getActiveBan(t.db, "steam_" + PLAYER));
    assert.deepEqual(t.calls.updateUser.at(-1), ["steam_" + PLAYER, { disabled: true }]);
    assert.deepEqual(t.calls.revoke, ["steam_" + PLAYER]);
    assert.match(t.calls.rcon[0], /^banid 76561198000000002 "Alice" "Cheats"$/);
    const list = await t.call(OWNER, "GET", "/cms/users?q=" + PLAYER);
    assert.equal(list.body.users[0].banned, true);
    assert.equal((await t.call(OWNER, "GET", "/cms/users?status=banned")).body.users.length, 1);
    assert.equal((await t.call(OWNER, "GET", "/cms/users?status=active")).body.users.length, 4);
    assert.equal((await t.call(OWNER, "GET", "/cms/overview")).body.counts.banned, 1);
    const unban = await t.call(ADMIN, "POST", "/cms/users/steam_" + PLAYER + "/unban", { gameBan: true });
    assert.equal(unban.status, 200);
    assert.equal(await getActiveBan(t.db, "steam_" + PLAYER), null);
    assert.deepEqual(t.calls.updateUser.at(-1), ["steam_" + PLAYER, { disabled: false }]);
    assert.ok(t.calls.rcon.includes("unban " + PLAYER));
  } finally { await t.close(); }
});

test("an expired ban no longer counts", async () => {
  const db = createFakeDb();
  await db.collection("bans").doc("steam_1").set({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
  assert.equal(await getActiveBan(db, "steam_1"), null);
  await db.collection("bans").doc("steam_2").set({ expiresAt: null });
  assert.ok(await getActiveBan(db, "steam_2"));
});

test("protected targets: owner untouchable, admin only by owner, unknown user 404", async () => {
  const t = await setup();
  try {
    const ban = { reason: "Test reason" };
    assert.equal((await t.call(OWNER, "POST", "/cms/users/steam_" + OWNER + "/ban", ban)).body.error, "cannot_touch_owner");
    assert.equal((await t.call(ADMIN, "POST", "/cms/users/steam_" + OTHER_ADMIN + "/ban", ban)).body.error, "owner_only");
    assert.equal((await t.call(OWNER, "POST", "/cms/users/steam_" + OTHER_ADMIN + "/ban", ban)).status, 200);
    assert.equal((await t.call(OWNER, "POST", "/cms/users/steam_76561198099999999/ban", ban)).status, 404);
    assert.equal((await t.call(OWNER, "POST", "/cms/users/bad/ban", ban)).status, 400);
  } finally { await t.close(); }
});

test("only the owner changes roles", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(ADMIN, "POST", "/cms/users/steam_" + PLAYER + "/role", { role: "admin" })).body.error, "owner_only");
    assert.equal((await t.call(OWNER, "POST", "/cms/users/steam_" + PLAYER + "/role", { role: "admin" })).body.role, "admin");
    assert.equal((await t.call(PLAYER, "GET", "/cms/me")).body.role, "admin");
    assert.equal((await t.call(OWNER, "POST", "/cms/users/steam_" + PLAYER + "/role", { role: "user" })).body.role, "user");
    assert.equal((await t.call(PLAYER, "GET", "/cms/me")).status, 403);
  } finally { await t.close(); }
});

test("promo codes: create, duplicate, toggle, delete rules", async () => {
  const t = await setup();
  try {
    const created = await t.call(ADMIN, "POST", "/cms/promos", { code: "winter", type: "fixed_price", value: 10, maxUses: 5, note: "test" });
    assert.equal(created.status, 201);
    assert.equal(created.body.promo.code, "WINTER");
    assert.equal(created.body.promo.value, 10);
    assert.equal((await t.call(ADMIN, "POST", "/cms/promos", { code: "WINTER", type: "percent", value: 5, maxUses: 1 })).status, 409);
    assert.equal((await t.call(ADMIN, "POST", "/cms/promos", { type: "percent", value: 120, maxUses: 1 })).status, 400);
    const random = await t.call(ADMIN, "POST", "/cms/promos", { type: "percent", value: 20, maxUses: 3 });
    assert.match(random.body.promo.code, /^[A-Z2-9]{8}$/);
    assert.equal((await t.call(ADMIN, "GET", "/cms/promos")).body.promos.length, 2);
    assert.equal((await t.call(ADMIN, "PATCH", "/cms/promos/winter", { active: false })).body.promo.active, false);
    const edited = await t.call(ADMIN, "PATCH", "/cms/promos/WINTER", {
      code: "WINTER25", type: "percent", value: 25, maxUses: 10,
      expiresAt: new Date(Date.now() + 86400000).toISOString(), note: "updated promo", active: true,
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.promo.code, "WINTER25");
    assert.equal(edited.body.promo.value, 25);
    assert.equal(edited.body.promo.maxUses, 10);
    assert.equal(edited.body.promo.note, "updated promo");
    assert.equal(edited.body.promo.active, true);
    assert.ok(edited.body.promo.expiresAt);
    const invalidEdit = await t.call(ADMIN, "PATCH", "/cms/promos/WINTER25", { maxUses: 0 });
    assert.equal(invalidEdit.status, 400);
    assert.equal(invalidEdit.body.error, "invalid_max_uses");
    assert.equal((await t.call(ADMIN, "PATCH", "/cms/promos/WINTER", { active: false })).status, 404);
    assert.equal((await t.call(ADMIN, "PATCH", "/cms/promos/nope", { active: false })).status, 404);
    await t.db.collection("promoCodes").doc("WINTER25").update({ usedCount: 1 });
    assert.equal((await t.call(ADMIN, "DELETE", "/cms/promos/WINTER25")).body.error, "promo_was_used");
    assert.equal((await t.call(ADMIN, "DELETE", "/cms/promos/" + random.body.promo.code)).status, 200);
    assert.equal((await t.call(PLAYER, "POST", "/cms/promos", { type: "percent", value: 5, maxUses: 1 })).status, 403);
  } finally { await t.close(); }
});

test("CMS sites, pages, content, settings and API keys follow the admin session provider", async () => {
  const sites = new Map();
  const pages = new Map();
  const privateData = new Map();
  const apiKeys = new Map();
  const audits = [];
  let content = { news: [], banner: { enabled: false } };
  const pageKey = (siteId, pageId) => siteId + ":" + pageId;
  const adapter = {
    getCmsSite: async (id) => sites.get(id) || null,
    saveCmsSite: async (id, value, options = {}) => {
      if (options.createOnly && sites.has(id)) throw new Error("duplicate key");
      const saved = { ...value, id };
      sites.set(id, saved);
      return saved;
    },
    listCmsSites: async () => [...sites.values()],
    findCmsSiteByDomain: async (domain) => [...sites.values()].find((site) => site.domain === domain) || null,
    listCmsPages: async (siteId) => [...pages.values()].filter((page) => page.siteId === siteId),
    getCmsPage: async (siteId, pageId) => pages.get(pageKey(siteId, pageId)) || null,
    saveCmsPage: async (siteId, pageId, value, options = {}) => {
      const key = pageKey(siteId, pageId);
      if (options.createOnly && pages.has(key)) throw new Error("duplicate key");
      const saved = { ...value, id: pageId, siteId };
      pages.set(key, saved);
      return saved;
    },
    deleteCmsPage: async (siteId, pageId) => pages.delete(pageKey(siteId, pageId)),
    getSiteContent: async () => content,
    saveSiteContent: async (value) => { content = value; return content; },
    getCmsPrivateData: async (siteId, key) => privateData.get(siteId + ":" + key) || null,
    saveCmsPrivateData: async (siteId, key, value) => { privateData.set(siteId + ":" + key, value); return value; },
    listCmsApiKeys: async (siteId) => [...apiKeys.values()].filter((key) => key.siteId === siteId),
    createCmsApiKey: async (value) => {
      const key = { ...value, id: "pg-key-" + (apiKeys.size + 1), revoked: false };
      apiKeys.set(key.id, key);
      return key;
    },
    revokeCmsApiKey: async (siteId, id, actorUid) => {
      const key = apiKeys.get(id);
      if (!key || key.siteId !== siteId) return false;
      apiKeys.set(id, { ...key, revoked: true, revokedBy: actorUid });
      return true;
    },
    recordAdminAudit: async (entry) => { audits.push(entry); },
    listPrivateAccess: async () => [{ id: "pg-visit", siteId: "rusty-lub-online", ip: "203.0.113.55", steamId64: PLAYER, nickname: "PG Visitor", sessionHash: "pg-session", path: "/account", lastSeenAt: new Date().toISOString(), createdAt: new Date().toISOString() }],
    setIpBlocked: async (ip, active, actorUid, reason) => { adapter.ipBlocks ||= new Map(); adapter.ipBlocks.set(ip, { active, actorUid, reason }); },
  };
  const t = await setup({ supabaseCmsRead: adapter });
  try {
    const legacySites = await t.call(ADMIN, "GET", "/cms/sites");
    assert.equal(legacySites.status, 200);
    assert.equal(sites.has("rusty-lub-online"), false);
    assert.equal((await t.db.collection("cmsSites").doc("rusty-lub-online").get()).exists, true);

    const legacyContent = await t.call(OWNER, "PUT", "/cms/content", { news: [{ titleRu: "Legacy" }] });
    assert.equal(legacyContent.status, 200);
    assert.equal((await t.db.collection("siteContent").doc("main").get()).data().news[0].titleRu, "Legacy");
    assert.equal(content.news.length, 0);

    const legacyKey = await t.call(OWNER, "POST", "/cms/settings/api-keys", { name: "Legacy key" }, "rusty-lub-online");
    assert.equal(legacyKey.status, 201);
    assert.equal((await t.db.collection("cmsSites").doc("rusty-lub-online").collection("apiKeys").doc(legacyKey.body.id).get()).exists, true);
    assert.equal(apiKeys.size, 0);

    const supabaseSites = await t.call(OWNER, "GET", "/cms/sites", undefined, undefined, "admin");
    assert.equal(supabaseSites.status, 200);
    assert.equal(sites.has("rusty-lub-online"), true);

    const supabaseContent = await t.call(OWNER, "PUT", "/cms/content", { news: [{ titleRu: "Postgres" }] }, undefined, "admin");
    assert.equal(supabaseContent.status, 200);
    assert.equal(content.news[0].titleRu, "Postgres");
    assert.equal((await t.db.collection("siteContent").doc("main").get()).data().news[0].titleRu, "Legacy");

    const settings = await t.call(OWNER, "PATCH", "/cms/settings", { maintenanceMode: true }, "rusty-lub-online", "admin");
    assert.equal(settings.status, 200);
    assert.equal((await adapter.getCmsPrivateData("rusty-lub-online", "settings")).maintenanceMode, true);

    const createdKey = await t.call(OWNER, "POST", "/cms/settings/api-keys", { name: "Postgres key" }, "rusty-lub-online", "admin");
    assert.equal(createdKey.status, 201);
    assert.equal(apiKeys.size, 1);
    assert.equal((await t.db.collection("cmsSites").doc("rusty-lub-online").collection("apiKeys").get()).size, 1);

    const revoked = await t.call(OWNER, "DELETE", "/cms/settings/api-keys/" + createdKey.body.id, undefined, "rusty-lub-online", "admin");
    assert.equal(revoked.status, 200);
    assert.equal(apiKeys.get(createdKey.body.id).revoked, true);

    const pagesList = await t.call(OWNER, "GET", "/cms/pages", undefined, "rusty-lub-online", "admin");
    assert.equal(pagesList.status, 200);
    assert.ok(pagesList.body.pages.length >= 5);
    const createdPage = await t.call(OWNER, "POST", "/cms/pages", { slug: "postgres-page", title: "Postgres page" }, "rusty-lub-online", "admin");
    assert.equal(createdPage.status, 201);
    assert.equal(pages.has(pageKey("rusty-lub-online", createdPage.body.page.id)), true);
    assert.ok(audits.some((entry) => entry.action === "content_update"));
    const privateLogs = await t.call(OWNER, "GET", "/cms/private-logs", undefined, "rusty-lub-online", "admin");
    assert.equal(privateLogs.status, 200);
    assert.equal(privateLogs.body.entries[0].id, "pg-visit");
    const blockedIp = await t.call(OWNER, "POST", "/cms/security/block-ip", { ip: "203.0.113.55", reason: "test" }, "rusty-lub-online", "admin");
    assert.equal(blockedIp.status, 201);
    assert.equal(adapter.ipBlocks.get("203.0.113.55").active, true);
  } finally {
    await t.close();
  }
});

test("promo codes use the shared PostgreSQL store for both Supabase and legacy admin sessions", async () => {
  const adapter = {
    getCmsSite: async (siteId) => siteId === "rusty-lub-online" ? { id: siteId, status: "active" } : null,
    promoCodes: new Map(),
    audits: [],
    listPromoCodes: async (siteId) => [...adapter.promoCodes.values()].filter((row) => row.siteId === siteId),
    getPromoCode: async (code) => adapter.promoCodes.get(code) || null,
    savePromoCode: async (code, data, { createOnly = false } = {}) => {
      if (createOnly && adapter.promoCodes.has(code)) throw new Error("duplicate key");
      const saved = { ...data, code };
      adapter.promoCodes.set(code, saved);
      return saved;
    },
    updatePromoCode: async (code, nextCode, data) => {
      const current = adapter.promoCodes.get(code);
      if (!current) return null;
      if (nextCode !== code && adapter.promoCodes.has(nextCode)) throw new Error("promo_code_exists");
      if (nextCode !== code && (current.usedCount || 0) > 0) throw new Error("promo_was_used");
      const saved = { ...data, code: nextCode, usedCount: current.usedCount || 0 };
      adapter.promoCodes.set(nextCode, saved);
      if (nextCode !== code) adapter.promoCodes.delete(code);
      return saved;
    },
    deletePromoCode: async (code) => {
      const current = adapter.promoCodes.get(code);
      if (!current || (current.usedCount || 0) > 0) return false;
      return adapter.promoCodes.delete(code);
    },
    recordAdminAudit: async (entry) => { adapter.audits.push(entry); },
  };
  const t = await setup({ supabaseCommerceRead: adapter });
  try {
    const legacy = await t.call(ADMIN, "POST", "/cms/promos", {
      code: "LEGACY1", type: "percent", value: 10, maxUses: 5,
    });
    assert.equal(legacy.status, 201);
    assert.equal((await t.db.collection("promoCodes").doc("LEGACY1").get()).exists, false);
    assert.equal(adapter.promoCodes.has("LEGACY1"), true);

    const created = await t.call(ADMIN, "POST", "/cms/promos", {
      code: "PG10", type: "percent", value: 10, maxUses: 5,
    }, "rusty-lub-online", "admin");
    assert.equal(created.status, 201);
    assert.equal(adapter.promoCodes.has("PG10"), true);
    assert.equal((await t.db.collection("promoCodes").doc("PG10").get()).exists, false);

    const listed = await t.call(ADMIN, "GET", "/cms/promos", undefined, "rusty-lub-online", "admin");
    assert.deepEqual(listed.body.promos.map((row) => row.code), ["LEGACY1", "PG10"]);

    const updated = await t.call(ADMIN, "PATCH", "/cms/promos/PG10", {
      code: "PG15", value: 15,
    }, "rusty-lub-online", "admin");
    assert.equal(updated.status, 200);
    assert.equal(updated.body.promo.code, "PG15");
    assert.equal(adapter.promoCodes.has("PG10"), false);
    assert.equal(adapter.promoCodes.has("PG15"), true);

    adapter.promoCodes.set("PG15", { ...adapter.promoCodes.get("PG15"), usedCount: 1 });
    const usedRename = await t.call(ADMIN, "PATCH", "/cms/promos/PG15", {
      code: "PG20",
    }, "rusty-lub-online", "admin");
    assert.equal(usedRename.status, 409);
    assert.equal(adapter.promoCodes.has("PG15"), true);
    const usagePreserved = await t.call(ADMIN, "PATCH", "/cms/promos/PG15", {
      value: 20,
    }, "rusty-lub-online", "admin");
    assert.equal(usagePreserved.status, 200);
    assert.equal(usagePreserved.body.promo.usedCount, 1);
    const usedDelete = await t.call(ADMIN, "DELETE", "/cms/promos/PG15", undefined, "rusty-lub-online", "admin");
    assert.equal(usedDelete.status, 409);
    adapter.promoCodes.set("PG15", { ...adapter.promoCodes.get("PG15"), usedCount: 0 });
    const deleted = await t.call(ADMIN, "DELETE", "/cms/promos/PG15", undefined, "rusty-lub-online", "admin");
    assert.equal(deleted.status, 200);
    assert.equal(adapter.promoCodes.has("PG15"), false);
    assert.ok(adapter.audits.some((entry) => entry.action === "promo_create" && entry.target === "PG10"));
  } finally { await t.close(); }
});

test("site content is sanitized, saved and read back", async () => {
  const t = await setup();
  try {
    const saved = await t.call(OWNER, "PUT", "/cms/content", {
      banner: { enabled: true, ru: "Вайп завтра", url: "javascript:alert(1)" },
      home: { titleRu: "Привет" },
      news: [{ titleRu: "Новость", bodyRu: "Текст", date: "2026-12-16" }],
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.content.banner.url, "");
    const read = await t.call(OWNER, "GET", "/cms/content");
    assert.equal(read.body.content.banner.ru, "Вайп завтра");
    assert.equal(read.body.content.news.length, 1);
    const withTexts = await t.call(OWNER, "PUT", "/cms/content", { texts: [{ from: "Старый", to: "Новый" }, { from: "Старый", to: "Дубль" }, { from: "Тот же", to: "Тот же" }, { from: "", to: "x" }] });
    assert.deepEqual(withTexts.body.content.texts, [{ from: "Старый", to: "Новый" }]);
    assert.deepEqual((await t.call(OWNER, "GET", "/cms/content")).body.content.texts, [{ from: "Старый", to: "Новый" }]);
    assert.equal((await t.call(PLAYER, "PUT", "/cms/content", {})).status, 403);
  } finally { await t.close(); }
});

test("every change is written to the audit log", async () => {
  const t = await setup();
  try {
    await t.call(ADMIN, "POST", "/cms/users/steam_" + PLAYER + "/ban", { reason: "Cheats" });
    await t.call(ADMIN, "POST", "/cms/promos", { code: "AUD", type: "percent", value: 10, maxUses: 1 });
    await t.call(OWNER, "PUT", "/cms/content", {});
    const audit = await t.call(OWNER, "GET", "/cms/audit");
    assert.deepEqual(audit.body.entries.map((entry) => entry.action).sort(), ["ban", "content_update", "promo_create"]);
  } finally { await t.close(); }
});


test("site-isolated page builder: seed, CRUD, sections, versions and rollback", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(OWNER, "GET", "/cms/pages")).status, 400);
    const seeded = await t.call(OWNER, "GET", "/cms/pages", undefined, "rusty-lub-online");
    assert.equal(seeded.status, 200);
    assert.equal(seeded.body.pages.length, 5);
    assert.deepEqual(seeded.body.pages.map((page) => page.slug), ["/", "servers", "rules", "wipes", "news"]);
    assert.ok(seeded.body.pages.every((page) => page.status === "draft"));

    const created = await t.call(OWNER, "POST", "/cms/pages", {
      slug: "about", title: "О проекте", status: "draft", seo: { title: "About", description: "About Rusty.Lub" },
      sections: [{ id: "intro", type: "hero", title: "О сервере", visible: true, content: { text: "Vanilla Rust" } }],
    }, "rusty-lub-online");
    assert.equal(created.status, 201);
    const pageId = created.body.page.id;
    assert.equal(created.body.page.sections[0].type, "hero");

    const patched = await t.call(OWNER, "PATCH", "/cms/pages/" + pageId, {
      title: "О проекте Rusty.Lub", status: "published",
      sections: [
        { id: "intro", type: "hero", title: "Hero", visible: true, content: { text: "Updated" } },
        { id: "copy", type: "text", title: "Описание", visible: false, content: { text: "Скрытый текст" } },
      ],
    }, "rusty-lub-online");
    assert.equal(patched.status, 200);
    assert.equal(patched.body.page.status, "published");
    assert.deepEqual(patched.body.page.sections.map((section) => section.order), [0, 1]);

    const version = await t.call(OWNER, "POST", "/cms/pages/" + pageId + "/versions", { label: "До правок" }, "rusty-lub-online");
    assert.equal(version.status, 201);
    const versionList = await t.call(OWNER, "GET", "/cms/pages/" + pageId + "/versions", undefined, "rusty-lub-online");
    assert.equal(versionList.body.versions.length, 1);

    await t.call(OWNER, "PATCH", "/cms/pages/" + pageId, { title: "Изменённое название", status: "draft" }, "rusty-lub-online");
    const rollback = await t.call(OWNER, "POST", "/cms/pages/" + pageId + "/rollback/" + version.body.versionId, {}, "rusty-lub-online");
    assert.equal(rollback.status, 200);
    assert.equal(rollback.body.page.title, "О проекте Rusty.Lub");
    assert.equal(rollback.body.page.status, "published");

    assert.equal((await t.call(OWNER, "POST", "/cms/pages", { slug: "bad", title: "Bad", sections: [{ type: "script", content: {} }] }, "rusty-lub-online")).status, 400);
    assert.equal((await t.call(OWNER, "POST", "/cms/pages", { slug: "about", title: "Duplicate" }, "rusty-lub-online")).status, 409);

    const secondSite = await t.call(ADMIN, "POST", "/cms/sites", { domain: "example.org", name: "Example" });
    assert.equal(secondSite.status, 201);
    const otherSiteId = secondSite.body.site.id;
    assert.equal((await t.call(OWNER, "GET", "/cms/pages", undefined, otherSiteId)).body.pages.length, 0);
    const otherPage = await t.call(OWNER, "POST", "/cms/pages", { slug: "home", title: "Other home" }, otherSiteId);
    assert.equal(otherPage.status, 201);
    assert.equal((await t.call(OWNER, "GET", "/cms/pages/" + pageId, undefined, otherSiteId)).status, 404);
    assert.equal((await t.call(OWNER, "GET", "/cms/pages", undefined, "rusty-lub-online")).body.pages.length, 6);

    assert.equal((await t.call(OWNER, "DELETE", "/cms/pages/" + pageId, undefined, "rusty-lub-online")).status, 200);
    assert.equal((await t.call(OWNER, "GET", "/cms/pages/" + pageId, undefined, "rusty-lub-online")).status, 404);
    const audit = await t.call(OWNER, "GET", "/cms/audit");
    assert.ok(audit.body.entries.some((entry) => entry.action === "page_create" && entry.siteId === "rusty-lub-online"));
    assert.ok(audit.body.entries.some((entry) => entry.action === "page_rollback" && entry.siteId === "rusty-lub-online"));
  } finally { await t.close(); }
});

test("page builder requires a valid server session and site context", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(null, "GET", "/cms/pages", undefined, "rusty-lub-online")).status, 401);
    assert.equal((await t.call(PLAYER, "GET", "/cms/pages", undefined, "rusty-lub-online")).status, 403);
    assert.equal((await t.call(OWNER, "GET", "/cms/pages", undefined, "missing-site")).status, 404);
  } finally { await t.close(); }
});


test("site settings, maintenance mode, API keys and backups are site-isolated", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(OWNER, "GET", "/cms/settings")).status, 400);
    assert.equal((await t.call(OWNER, "GET", "/cms/settings", undefined, "rusty-lub-online")).status, 200);
    const patch = await t.call(OWNER, "PATCH", "/cms/settings", {
      seo: { title: "Rusty title", description: "Site description", keywords: "rust, vanilla" },
      maintenanceMode: true, maintenanceMessage: "Вернёмся скоро",
      webhooks: [{ id: "discord", name: "Discord", url: "https://example.org/hook", enabled: true }],
    }, "rusty-lub-online");
    assert.equal(patch.status, 200);
    assert.equal(patch.body.settings.maintenanceMode, true);
    assert.equal(patch.body.settings.seo.title, "Rusty title");
    assert.equal(patch.body.settings.webhooks.length, 1);
    const publicSettings = await fetch(t.base + "/public/site?siteId=rusty-lub-online").then((response) => response.json());
    assert.equal(publicSettings.settings.maintenanceMode, true);
    assert.equal("webhooks" in publicSettings.settings, false);

    const key = await t.call(OWNER, "POST", "/cms/settings/api-keys", { name: "Deploy key" }, "rusty-lub-online");
    assert.equal(key.status, 201);
    assert.match(key.body.token, /^rl_/);
    const listed = await t.call(OWNER, "GET", "/cms/settings", undefined, "rusty-lub-online");
    assert.equal(listed.body.apiKeys.length, 1);
    assert.equal(JSON.stringify(listed.body.apiKeys).includes(key.body.token), false);
    assert.equal((await t.call(OWNER, "DELETE", "/cms/settings/api-keys/" + key.body.id, undefined, "rusty-lub-online")).status, 200);

    const page = await t.call(OWNER, "POST", "/cms/pages", {
      slug: "backup-test", title: "Backup test", status: "published",
      sections: [{ id: "html", type: "html", title: "HTML", visible: true, content: { html: "<h1 onclick=\"bad()\">Hello</h1><script>alert(1)</script><a href=\"javascript:alert(1)\">link</a>" } }],
    }, "rusty-lub-online");
    assert.equal(page.status, 201);
    const exported = await t.call(OWNER, "POST", "/cms/backup/export", {}, "rusty-lub-online");
    assert.equal(exported.status, 200);
    assert.equal(exported.body.backup.pages.length, 6);
    assert.equal(exported.body.backup.settings.maintenanceMode, true);
    assert.equal((await t.call(OWNER, "POST", "/cms/backup/restore", { backup: { schemaVersion: 99 } }, "rusty-lub-online")).status, 400);
    assert.equal((await t.call(OWNER, "POST", "/cms/backup/restore", { backup: exported.body.backup }, "rusty-lub-online")).body.restoredPages, 6);

    const site = await t.call(OWNER, "POST", "/cms/sites", { domain: "other-example.org", name: "Other" });
    const otherId = site.body.site.id;
    const otherSettings = await t.call(OWNER, "GET", "/cms/settings", undefined, otherId);
    assert.equal(otherSettings.body.settings.maintenanceMode, false);
    assert.equal(otherSettings.body.apiKeys.length, 0);
    assert.equal((await t.call(OWNER, "GET", "/cms/pages", undefined, otherId)).body.pages.length, 0);
    assert.equal((await t.call(OWNER, "POST", "/cms/settings/api-keys", { name: "Other site key" }, otherId)).status, 201);
    assert.equal((await t.call(OWNER, "GET", "/cms/settings", undefined, "rusty-lub-online")).body.apiKeys.length, 1);
  } finally { await t.close(); }
});

test("public CMS only returns published pages and visible sections, with safe HTML and maintenance flag", async () => {
  const t = await setup();
  try {
    const created = await t.call(OWNER, "POST", "/cms/pages", {
      slug: "public-test", title: "Public page", status: "published",
      sections: [
        { id: "visible", type: "text", title: "Visible", visible: true, content: { text: "Hello", buttonUrl: "javascript:alert(1)", image: "data:text/html,evil" } },
        { id: "hidden", type: "text", title: "Hidden", visible: false, content: { text: "Secret" } },
        { id: "html", type: "html", title: "Safe HTML", visible: true, content: { html: "<h1 onclick=\"evil()\">Hi</h1><script>alert(1)</script><a href=\"javascript:alert(1)\">bad</a>" } },
      ],
    }, "rusty-lub-online");
    assert.equal(created.status, 201);
    await t.call(OWNER, "PATCH", "/cms/settings", { maintenanceMode: true, maintenanceMessage: "Обновляем сайт" }, "rusty-lub-online");
    const response = await fetch(t.base + "/public/pages/public-test?siteId=rusty-lub-online");
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.settings.maintenanceMode, true);
    assert.equal(result.settings.maintenanceMessage, "Обновляем сайт");
    assert.equal(result.page.sections.length, 2);
    assert.equal(result.page.sections.some((section) => section.id === "hidden"), false);
    assert.equal(result.page.sections.find((section) => section.id === "visible").content.buttonUrl, "");
    assert.equal(result.page.sections.find((section) => section.id === "visible").content.image, "");
    const html = result.page.sections.find((section) => section.type === "html").content.html;
    assert.equal(/<script|onclick|javascript:/i.test(html), false);
    assert.equal((await fetch(t.base + "/public/pages/rules?siteId=rusty-lub-online")).status, 404);
  } finally { await t.close(); }
});

test("role changes reject self-demotion and protect owner privileges", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(OWNER, "POST", "/cms/users/steam_" + OWNER + "/role", { role: "user" })).status, 409);
    assert.equal((await t.call(ADMIN, "POST", "/cms/users/steam_" + ADMIN + "/role", { role: "user" }, "rusty-lub-online")).status, 409);
    assert.equal((await t.call(ADMIN, "POST", "/cms/users/steam_" + PLAYER + "/role", { role: "admin" }, "rusty-lub-online")).status, 403);
    assert.equal((await t.call(ADMIN, "POST", "/cms/users/steam_" + OTHER_ADMIN + "/role", { role: "moderator" }, "rusty-lub-online")).status, 403);
    assert.equal((await t.call(OWNER, "POST", "/cms/users/steam_" + PLAYER + "/role", { role: "moderator" }, "rusty-lub-online")).body.role, "moderator");
    assert.equal((await t.call(OWNER, "GET", "/cms/users?role=moderator", undefined, "rusty-lub-online")).body.users.length, 2);
    assert.equal((await t.call(OWNER, "POST", "/cms/users/steam_" + PLAYER + "/role", { role: "user" }, "rusty-lub-online")).body.role, "user");
  } finally { await t.close(); }
});


test("audit filters are scoped by site, action and administrator", async () => {
  const t = await setup();
  try {
    await t.call(OWNER, "POST", "/cms/pages", { slug: "audit-page", title: "Audit page" }, "rusty-lub-online");
    await t.call(OWNER, "PATCH", "/cms/settings", { maintenanceMode: true }, "rusty-lub-online");
    const site = await t.call(OWNER, "POST", "/cms/sites", { domain: "audit-example.org", name: "Audit" });
    await t.call(OWNER, "PATCH", "/cms/settings", { maintenanceMode: true }, site.body.site.id);
    const selected = await t.call(OWNER, "GET", "/cms/audit?siteId=rusty-lub-online&action=settings_update&actor=steam_" + OWNER);
    assert.ok(selected.body.entries.length >= 1);
    assert.ok(selected.body.entries.every((entry) => entry.siteId === "rusty-lub-online" && entry.action === "settings_update" && entry.actor === "steam_" + OWNER));
  } finally { await t.close(); }
});


test("public site resolver maps the secondary Rusty.Lub domain to the primary CMS site", async () => {
  const t = await setup();
  try {
    await t.call(OWNER, "GET", "/cms/pages", undefined, "rusty-lub-online");
    const response = await fetch(t.base + "/public/site", { headers: { "X-Forwarded-Host": "rusty-lub.ru" } });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.site.id, "rusty-lub-online");
  } finally { await t.close(); }
});



test("order detail, public reply and internal note are role-protected and audited", async () => {
  const t = await setup();
  try {
    await t.db.collection("orders").doc("order-123").set({
      userId: "steam_" + PLAYER, steamId64: PLAYER, displayName: "Alice", product: "VIP 10 days",
      amount: 150, currency: "RUB", status: "paid", createdAt: Timestamp.fromMillis(Date.now()),
      paidAt: Timestamp.fromMillis(Date.now()), provider: "platega", providerTransactionId: "tx-1",
      promoCode: "WINTER", vipStatus: "retry_pending", vipDeliveryError: "Carbon offline",
    });
    await t.db.collection("entitlements").doc("vip-" + PLAYER).set({
      userId: "steam_" + PLAYER, steamId64: PLAYER, status: "grant_pending",
      deliveryAttempts: 2, lastDeliveryError: "Carbon offline",
    });
    const detail = await t.call(MODERATOR, "GET", "/cms/orders/order-123");
    assert.equal(detail.status, 200);
    assert.equal(detail.body.order.customer.displayName, "Alice");
    assert.equal(detail.body.order.payment.transactionId, "tx-1");
    assert.equal(detail.body.order.promoCode, "WINTER");
    assert.equal(detail.body.technicalLogs.length, 2);
    assert.equal((await t.call(PLAYER, "GET", "/cms/orders/order-123")).status, 403);
    const publicReply = await t.call(ADMIN, "POST", "/cms/orders/order-123/reply", { type: "public", message: "Ваш VIP скоро будет выдан." });
    assert.equal(publicReply.status, 201);
    const internal = await t.call(OWNER, "POST", "/cms/orders/order-123/reply", { type: "internal", message: "Проверить Carbon." });
    assert.equal(internal.status, 201);
    assert.equal((await t.call(MODERATOR, "POST", "/cms/orders/order-123/reply", { type: "internal", message: "No" })).status, 403);
    const updated = await t.call(ADMIN, "PATCH", "/cms/orders/order-123", { fulfillmentStatus: "issued_manual" });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.order.fulfillmentStatus, "issued_manual");
    assert.equal((await t.call(ADMIN, "PATCH", "/cms/orders/order-123", { status: "refunded" })).status, 200);
    assert.equal((await t.call(ADMIN, "PATCH", "/cms/orders/order-123", { status: "unknown" })).status, 400);
    await t.db.collection("orders").doc("pending-order").set({ status: "pending", createdAt: Timestamp.fromMillis(Date.now()) });
    assert.equal((await t.call(ADMIN, "PATCH", "/cms/orders/pending-order", { status: "refunded" })).status, 409);
    assert.equal((await t.call(MODERATOR, "PATCH", "/cms/orders/order-123", { status: "refunded" })).status, 403);
    const refreshed = await t.call(ADMIN, "GET", "/cms/orders/order-123");
    assert.equal(refreshed.body.messages.length, 2);
    assert.equal(refreshed.body.order.customerReplies.length, 1);
    const audit = await t.call(OWNER, "GET", "/cms/audit");
    assert.ok(audit.body.entries.some((entry) => entry.action === "order_public_reply"));
    assert.ok(audit.body.entries.some((entry) => entry.action === "order_internal_note"));
    assert.ok(audit.body.entries.some((entry) => entry.action === "order_update"));
  } finally { await t.close(); }
});

test("order retry only requeues paid pending VIP grants and is admin-only", async () => {
  const t = await setup();
  try {
    await t.db.collection("orders").doc("retry-1").set({ userId: "steam_" + PLAYER, status: "paid", vipStatus: "retry_pending" });
    await t.db.collection("entitlements").doc("vip-retry").set({
      userId: "steam_" + PLAYER, status: "grant_pending", processingToken: "lease", deliveryAttempts: 1,
    });
    assert.equal((await t.call(MODERATOR, "PATCH", "/cms/orders/retry-1", { retryDelivery: true })).status, 403);
    const result = await t.call(ADMIN, "PATCH", "/cms/orders/retry-1", { retryDelivery: true });
    assert.equal(result.status, 200);
    assert.equal(result.body.retryQueued, true);
    const entitlement = (await t.db.collection("entitlements").doc("vip-retry").get()).data();
    assert.equal(entitlement.processingToken, null);
    assert.equal(entitlement.actionType, "grant");
    assert.equal((await t.call(ADMIN, "PATCH", "/cms/orders/retry-1", { retryDelivery: true })).status, 200);
    await t.db.collection("orders").doc("not-paid").set({ userId: "steam_" + PLAYER, status: "pending" });
    assert.equal((await t.call(ADMIN, "PATCH", "/cms/orders/not-paid", { retryDelivery: true })).status, 409);
  } finally { await t.close(); }
});

test("moderator RBAC is limited to viewing and moderating regular users", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(MODERATOR, "GET", "/cms/me")).body.role, "moderator");
    assert.equal((await t.call(MODERATOR, "GET", "/cms/sites")).status, 200);
    const users = await t.call(MODERATOR, "GET", "/cms/users");
    assert.equal(users.status, 200);
    assert.deepEqual(users.body.users.map((user) => user.uid), ["steam_" + PLAYER]);
    assert.equal(users.body.users[0].lastIp, null);
    assert.equal(users.body.users[0].lastIpAt, null);
    const profile = await t.call(MODERATOR, "GET", "/cms/users/steam_" + PLAYER);
    assert.equal(profile.status, 200);
    assert.deepEqual(profile.body.orders, []);
    assert.deepEqual(profile.body.ips, []);
    assert.equal((await t.call(MODERATOR, "GET", "/cms/users/steam_" + ADMIN)).status, 403);
    const moderatorOverview = await t.call(MODERATOR, "GET", "/cms/overview");
    assert.equal(moderatorOverview.status, 200);
    assert.equal("privateMetrics" in moderatorOverview.body, false);
    assert.equal((await t.call(MODERATOR, "GET", "/cms/settings")).status, 403);
    assert.equal((await t.call(MODERATOR, "POST", "/cms/users/steam_" + PLAYER + "/role", { role: "admin" })).status, 403);
    assert.equal((await t.call(MODERATOR, "POST", "/cms/users/steam_" + PLAYER + "/ban", { reason: "Rule violation", days: 1 })).status, 200);
    assert.equal((await t.call(MODERATOR, "POST", "/cms/users/steam_" + ADMIN + "/ban", { reason: "Rule violation", days: 1 })).status, 403);
  } finally { await t.close(); }
});


test("private visitor IP logs and live sessions are owner/admin only; denied roles are audited", async () => {
  const t = await setup();
  try {
    await t.call(OWNER, "GET", "/cms/private-logs");
    const logs = t.db.collection("cmsSites").doc("rusty-lub-online").collection("privateAccessLogs");
    const now = Date.now();
    await logs.doc("visit-a").set({
      ip: "203.0.113.10", steamId64: PLAYER, nickname: "Alice", uid: "steam_" + PLAYER,
      sessionHash: "session-a", path: "/account", country: "FI", device: "Desktop", os: "Windows",
      browser: "Firefox", restrictedAttempt: true, statusCode: 403,
      createdAt: Timestamp.fromMillis(now - 1000), lastSeenAt: Timestamp.fromMillis(now - 1000),
    });
    await logs.doc("visit-b").set({
      ip: "203.0.113.10", steamId64: ADMIN, nickname: "Admin", uid: "steam_" + ADMIN,
      sessionHash: "session-b", path: "/admin-v2", country: "FI", device: "Desktop", os: "Windows",
      browser: "Firefox", restrictedAttempt: true, statusCode: 404,
      createdAt: Timestamp.fromMillis(now - 2000), lastSeenAt: Timestamp.fromMillis(now - 2000),
    });
    await logs.doc("visit-c").set({
      ip: "198.51.100.8", steamId64: null, nickname: "Гость",
      sessionHash: "session-c", path: "/", country: "GB", device: "Mobile", os: "iOS",
      browser: "Safari", restrictedAttempt: false, statusCode: 200,
      createdAt: Timestamp.fromMillis(now - 3000), lastSeenAt: Timestamp.fromMillis(now - 3000),
    });

    const ownerLogs = await t.call(OWNER, "GET", "/cms/private-logs?onlyMatches=true");
    assert.equal(ownerLogs.status, 200);
    assert.equal(ownerLogs.body.total, 2);
    assert.equal(ownerLogs.body.entries[0].ipMatchCount, 2);
    assert.deepEqual(ownerLogs.body.entries[0].matchingSteamIds.sort(), [ADMIN, PLAYER].sort());
    const adminOnline = await t.call(ADMIN, "GET", "/cms/private-logs/online");
    assert.equal(adminOnline.status, 200);
    assert.equal(adminOnline.body.total, 3);
    const restricted = await t.call(OWNER, "GET", "/cms/private-logs?restrictedOnly=true");
    assert.equal(restricted.body.total, 2);
    const forbidden = await t.call(OWNER, "GET", "/cms/private-logs?statusCode=403");
    assert.equal(forbidden.body.total, 1);
    assert.equal(forbidden.body.entries[0].statusCode, 403);
    const notFound = await t.call(OWNER, "GET", "/cms/private-logs?statusCode=404");
    assert.equal(notFound.body.total, 1);
    assert.equal(notFound.body.entries[0].statusCode, 404);

    assert.equal((await t.call(MODERATOR, "GET", "/cms/private-logs")).status, 403);
    assert.equal((await t.call(MODERATOR, "GET", "/cms/private-logs/online")).status, 403);
    assert.equal((await t.call(PLAYER, "GET", "/cms/private-logs")).status, 403);
    assert.equal((await t.call(null, "GET", "/cms/private-logs")).status, 403);
    const audit = await t.db.collection("adminAudit").get();
    assert.ok(audit.docs.filter((doc) => doc.data().action === "private_access_denied").length >= 4);
  } finally { await t.close(); }
});

test("IP block and unblock endpoints are owner/admin only and write audit events", async () => {
  const t = await setup();
  try {
    const ip = "203.0.113.77";
    assert.equal((await t.call(MODERATOR, "POST", "/cms/security/block-ip", { ip })).status, 403);
    assert.equal((await t.call(PLAYER, "POST", "/cms/security/block-ip", { ip })).status, 403);
    assert.equal((await t.call(OWNER, "POST", "/cms/security/block-ip", { ip, reason: "Abuse" })).status, 201);
    const blocked = await t.db.collection("securityBlockedIps").doc(ip).get();
    assert.equal(blocked.data().active, true);
    assert.equal((await t.call(ADMIN, "DELETE", "/cms/security/block-ip/" + encodeURIComponent(ip))).status, 200);
    assert.equal((await t.db.collection("securityBlockedIps").doc(ip).get()).exists, false);
    assert.equal((await t.call(OWNER, "POST", "/cms/security/block-ip", { ip: "not-an-ip" })).status, 400);
    const audit = await t.db.collection("adminAudit").get();
    assert.ok(audit.docs.some((doc) => doc.data().action === "security_block_ip"));
    assert.ok(audit.docs.some((doc) => doc.data().action === "security_unblock_ip"));
    assert.ok(audit.docs.some((doc) => doc.data().action === "private_access_denied"));
  } finally { await t.close(); }
});


test("activity rewards preserve minute remainder and award 100 points at a full hour",()=>{let pending=0,total=0;for(const delta of [900,900,900,900]){const r=calculateActivityReward(pending,delta,100,1);pending=r.unrewardedPlaytimeSec;total+=r.amount;}assert.equal(total,100);assert.equal(pending,0);const part=calculateActivityReward(0,3500,100,1),cross=calculateActivityReward(part.unrewardedPlaytimeSec,200,100,1);assert.equal(part.amount,0);assert.equal(part.unrewardedPlaytimeSec,3500);assert.equal(cross.amount,100);assert.equal(cross.unrewardedPlaytimeSec,100);});
test("duplicate zero-delta packets do not reward and a wiped counter restarts from current playtime",()=>{assert.equal(calculateActivityReward(0,3600,100,1).amount,100);assert.equal(calculateActivityReward(0,0,100,1).amount,0);assert.equal(getPlaytimeDelta(9000,1200),1200);assert.equal(getPlaytimeDelta(1200,1200),0);});
test("Supabase admin activity point operations use the dedicated Rust stats adapter", async () => {
  const calls = [];
  const supabaseRustStatsSessionRead = {
    resetActivityPoints: async (input) => { calls.push({ action: "reset", input }); return { players: 7 }; },
    adjustActivityPoints: async (input) => { calls.push({ action: "adjust", input }); return { activityPoints: 125 }; },
  };
  const t = await setup({
    supabaseRustStatsSessionRead,
    supabaseCmsRead: { getCmsSite: async (id) => ({ id, status: "active" }) },
  });
  try {
    const reset = await t.call(OWNER, "POST", "/cms/activity-points/season-reset", {}, "rusty-lub-online", "admin");
    assert.equal(reset.status, 200);
    assert.equal(reset.body.players, 7);
    const adjusted = await t.call(OWNER, "POST", "/cms/users/steam_" + PLAYER + "/activity-points", {
      amount: 25, reason: "Manual activity correction",
    }, "rusty-lub-online", "admin");
    assert.equal(adjusted.status, 200);
    assert.equal(adjusted.body.activityPoints, 125);
    assert.deepEqual(calls.map((entry) => entry.action), ["reset", "adjust"]);
  } finally {
    await t.close();
  }
});

test("season reset preserves lifetime playtime",async()=>{const t=await setup();try{await t.db.collection("rustStatsPlayers").doc(PLAYER).set({steamId64:PLAYER,activityPoints:350,playtimeSeconds:7200,unrewardedPlaytimeSec:900});const response=await t.call(OWNER,"POST","/cms/activity-points/season-reset",{},"rusty-lub-online");assert.equal(response.status,200);const d=(await t.db.collection("rustStatsPlayers").doc(PLAYER).get()).data();assert.equal(d.activityPoints,0);assert.equal(d.playtimeSeconds,7200);assert.equal(d.unrewardedPlaytimeSec,0);}finally{await t.close();}});

test("stats_batch transaction queues the earned points and carries leftover seconds forward",async()=>{const db=createFakeDb(),ref=db.collection("rustStatsPlayers").doc(PLAYER);let pending=0,total=0;for(const [event,delta] of [["batch-a",1800],["batch-b",1700],["batch-c",100]]){let reward;await db.runTransaction(async tx=>{const snap=await tx.get(ref);reward=queueActivityReward(tx,ref,snap.data()||{},delta,{baseRate:100,multiplier:1},event,PLAYER,FieldValue);});pending=reward.unrewardedPlaytimeSec;total=(await ref.get()).data().activityPoints;}assert.equal(total,100);assert.equal(pending,0);assert.equal((await ref.collection("pointsHistory").get()).size,1);});
test("public activity leaderboard returns only safe top-20 fields",()=>{const docs=Array.from({length:25},(_,i)=>({id:String(i),data:()=>({displayName:"Player "+i,activityPoints:1000-i,email:"private@example.test",ip:"203.0.113.1",steamId64:PLAYER})}));const rows=serializeActivityLeaderboard(docs,(name)=>name);assert.equal(rows.length,20);assert.deepEqual(Object.keys(rows[0]),["displayName","activityPoints"]);assert.equal(rows[0].activityPoints,1000);assert.equal(Object.hasOwn(rows[0],"email"),false);assert.equal(Object.hasOwn(rows[0],"ip"),false);assert.equal(Object.hasOwn(rows[0],"steamId64"),false);});

test("replayed stats_batch event id is ignored before a second activity reward",async()=>{const db=createFakeDb(),ref=db.collection("rustStatsPlayers").doc(PLAYER),eventRef=db.collection("rustStatsEvents").doc("same-stats-batch-event");const apply=async()=>db.runTransaction(async tx=>{const event=await tx.get(eventRef);if(event.exists)return;const player=await tx.get(ref);queueActivityReward(tx,ref,player.data()||{},3600,{baseRate:100,multiplier:1},eventRef.id,PLAYER,FieldValue);tx.set(eventRef,{type:"stats_batch"});});await apply();await apply();const player=(await ref.get()).data();assert.equal(player.activityPoints,100);assert.equal(player.unrewardedPlaytimeSec,0);assert.equal((await ref.collection("pointsHistory").get()).size,1);});

test("site registry supports domain editing, duplicate protection and disabling secondary sites", async () => {
  const t = await setup();
  try {
    const created = await t.call(OWNER, "POST", "/cms/sites", { domain: "editable-example.org", name: "Editable" });
    assert.equal(created.status, 201);
    const siteId = created.body.site.id;

    const renamed = await t.call(ADMIN, "PATCH", "/cms/sites/" + siteId, {
      domain: "renamed-example.org", name: "Renamed",
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.site.domain, "renamed-example.org");
    assert.equal(renamed.body.site.name, "Renamed");

    const second = await t.call(OWNER, "POST", "/cms/sites", { domain: "another-example.org", name: "Another" });
    assert.equal(second.status, 201);
    const duplicate = await t.call(ADMIN, "PATCH", "/cms/sites/" + second.body.site.id, { domain: "renamed-example.org" });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error, "site_domain_exists");

    const disabled = await t.call(ADMIN, "PATCH", "/cms/sites/" + siteId, { status: "inactive" });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.body.site.status, "inactive");
    assert.equal((await t.call(OWNER, "GET", "/cms/pages", undefined, siteId)).status, 404);

    await t.call(OWNER, "GET", "/cms/sites"); // Provision the lazy default site before testing its protection.
    const primary = await t.call(OWNER, "PATCH", "/cms/sites/rusty-lub-online", { status: "inactive" });
    assert.equal(primary.status, 409);
  } finally {
    await t.close();
  }
});

test("Supabase Rust moderation reads and punishment writes use the CMS adapter", async () => {
  const calls = [];
  const supabaseCmsRead = {
    getCmsSite: async (id) => ({ id, status: "active" }),
    listAdminAudit: async () => [],
    listPunishments: async () => [{ id: "punishment-1", at: "2026-12-17T00:00:00.000Z", type: "ban", steamId64: PLAYER, nickname: "Alice", reason: "Test", durationSeconds: 0, permanent: true, actor: "steam_" + OWNER }],
    listF7Reports: async () => [{ id: "f7-report-1", status: "new", targetSteamId: PLAYER }],
    recordPunishment: async (row) => { calls.push({ type: "punishment", row }); },
    recordAdminAudit: async (row) => { calls.push({ type: "audit", row }); },
  };
  const t = await setup({ supabaseCmsRead });
  try {
    const punishments = await t.call(OWNER, "GET", "/cms/rust/punishments", undefined, "rusty-lub-online", "admin");
    assert.equal(punishments.status, 200);
    assert.equal(punishments.body.entries[0].steamId64, PLAYER);
    const reports = await t.call(OWNER, "GET", "/cms/rust/f7-reports", undefined, "rusty-lub-online", "admin");
    assert.equal(reports.status, 200);
    assert.equal(reports.body.reports[0].id, "f7-report-1");
    const kicked = await t.call(OWNER, "POST", "/cms/rust/players/" + PLAYER + "/kick", {
      nickname: "Alice", reason: "Test moderation",
    }, "rusty-lub-online", "admin");
    assert.equal(kicked.status, 200);
    assert.equal(calls.find((entry) => entry.type === "punishment")?.row.type, "kick");
    assert.equal(calls.find((entry) => entry.type === "audit")?.row.action, "rust_player_kick");
  } finally {
    await t.close();
  }
});

test("CMS wipe writes and reads use dedicated Supabase Rust stats adapters", async () => {
  const calls = [];
  let createdWipeId = null;
  const supabaseRustStatsSessionRead = {
    listWipeRecords: async () => ({
      wipes: createdWipeId ? [{ wipeId: createdWipeId, kind: "global", label: "Supabase Wipe", startedAt: "2026-12-17T00:00:00.000Z", isCurrent: true }] : [],
      currentWipeId: createdWipeId,
    }),
  };
  const supabaseRustStatsSessionWrite = {
    ingestEvent: async (event) => { calls.push(event); createdWipeId = event.payload.wipeId; },
  };
  const t = await setup({
    supabaseRustStatsSessionRead, supabaseRustStatsSessionWrite,
    supabaseCmsRead: {
      getCmsSite: async (id) => ({ id, status: "active" }),
      recordAdminAudit: async () => {},
    },
  });
  try {
    const created = await t.call(OWNER, "POST", "/cms/wipes", { label: "Supabase Wipe", kind: "global" }, "rusty-lub-online", "admin");
    assert.equal(created.status, 201);
    assert.equal(created.body.wipe.wipeId, createdWipeId);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].eventType, "wipe_start");
    assert.equal(calls[0].payload.label, "Supabase Wipe");
    const listed = await t.call(OWNER, "GET", "/cms/wipes", undefined, "rusty-lub-online", "admin");
    assert.equal(listed.status, 200);
    assert.equal(listed.body.currentWipeId, createdWipeId);
    assert.equal(listed.body.wipes[0].wipeId, createdWipeId);
  } finally {
    await t.close();
  }
});

test("wipe history CRUD is owner-only and protects the current wipe while deleting player records", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(ADMIN, "GET", "/cms/wipes")).status, 403);
    assert.equal((await t.call(MODERATOR, "GET", "/cms/wipes")).status, 403);
    const created = await t.call(OWNER, "POST", "/cms/wipes", { label: "December Global", kind: "global" });
    assert.equal(created.status, 201);
    const currentId = created.body.wipe.wipeId;
    assert.equal(created.body.wipe.isCurrent, true);
    assert.equal((await t.call(OWNER, "DELETE", "/cms/wipes/" + currentId)).status, 409);
    const edited = await t.call(OWNER, "PATCH", "/cms/wipes/" + currentId, { label: "December Global Wipe", kind: "map" });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.wipe.label, "December Global Wipe");
    assert.equal(edited.body.wipe.kind, "map");
    assert.equal((await t.call(ADMIN, "PATCH", "/cms/wipes/" + currentId, { label: "Forbidden" })).status, 403);

    const previous = await t.call(OWNER, "POST", "/cms/wipes", { label: "January Map", kind: "map" });
    assert.equal(previous.status, 201);
    await t.db.collection("rustStatsWipes").doc(currentId).collection("players").doc(PLAYER).set({ kills: 12 });
    const removed = await t.call(OWNER, "DELETE", "/cms/wipes/" + currentId);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.playerRecordsDeleted, 1);
    assert.equal((await t.db.collection("rustStatsWipes").doc(currentId).get()).exists, false);
    assert.equal((await t.db.collection("rustStatsWipes").doc(currentId).collection("players").doc(PLAYER).get()).exists, false);
    assert.equal((await t.call(OWNER, "GET", "/cms/wipes")).body.wipes.some((row) => row.wipeId === previous.body.wipe.wipeId && row.isCurrent), true);
  } finally { await t.close(); }
});

test("blocked visitor IP is rejected by backend middleware with HTTP 403", async () => {
  const t = await setup();
  try {
    const ip = "203.0.113.91";
    await t.db.collection("securityBlockedIps").doc(ip).set({ ip, active: true });
    const tools = createPrivateAccessTools({
      db: t.db, FieldValue, Timestamp, secret: "private-access-test-secret",
      authenticatedSteamUid: async () => null,
    });
    const makeRequest = (address) => ({
      method: "GET", path: "/admin-v2/", originalUrl: "/admin-v2/", url: "/admin-v2/",
      headers: { "cf-connecting-ip": address, "cf-ray": "test-ray-FRA", "user-agent": "Mozilla/5.0" },
      body: {}, ip: address, socket: { remoteAddress: address },
    });
    const response = {
      headers: {}, statusCode: 200, body: null,
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
    let nextCalled = false;
    await tools.blockMiddleware(makeRequest(ip), response, () => { nextCalled = true; });
    assert.equal(response.statusCode, 403);
    assert.deepEqual(response.body, { error: "ip_blocked" });
    assert.equal(response.headers["Cache-Control"], "no-store");
    assert.equal(nextCalled, false);

    const allowedResponse = {
      statusCode: 200, status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
      setHeader() {},
    };
    let allowedNext = false;
    await tools.blockMiddleware(makeRequest("203.0.113.92"), allowedResponse, () => { allowedNext = true; });
    assert.equal(allowedNext, true);
    assert.equal(allowedResponse.statusCode, 200);
  } finally { await t.close(); }
});

test("Rust WebRCON monitor returns server metrics and hides player IPs from moderators", async () => {
  const t = await setup();
  try {
    const moderator = await t.call(MODERATOR, "GET", "/cms/rust/monitor");
    assert.equal(moderator.status, 200);
    assert.equal(moderator.body.server.fps, 120);
    assert.equal(moderator.body.server.players, 1);
    assert.equal(moderator.body.server.maxPlayers, 200);
    assert.equal(moderator.body.server.queued, 2);
    assert.equal(moderator.body.server.joining, 1);
    assert.equal(moderator.body.server.map, "Procedural Map");
    assert.equal(moderator.body.server.entityCount, 79575);
    assert.equal(moderator.body.players[0].steamId64, PLAYER);
    assert.equal(Object.hasOwn(moderator.body.players[0], "address"), false);
    assert.equal(moderator.body.capabilities.canViewIp, false);

    const admin = await t.call(OWNER, "GET", "/cms/rust/monitor");
    assert.equal(admin.status, 200);
    assert.equal(admin.body.players[0].address, "203.0.113.12");
    assert.equal(admin.body.capabilities.canViewIp, true);
    assert.deepEqual(t.calls.rconWeb.slice(0, 4), ["serverinfo", "playerlist", "serverinfo", "playerlist"]);
  } finally { await t.close(); }
});

test("Rust WebRCON moderation validates targets, escapes quotes and audits successful actions", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(PLAYER, "POST", "/cms/rust/players/" + PLAYER + "/kick", { reason: "Spam" })).status, 403);
    assert.equal((await t.call(OWNER, "POST", "/cms/rust/players/not-a-steamid/kick", { reason: "Spam" })).status, 400);

    const kicked = await t.call(MODERATOR, "POST", "/cms/rust/players/" + PLAYER + "/kick", { reason: 'Abuse "quote"' });
    assert.equal(kicked.status, 200);
    assert.equal(t.calls.rconWeb.at(-1), 'kick ' + PLAYER + ' "Abuse \\"quote\\""');

    const banned = await t.call(OWNER, "POST", "/cms/rust/players/" + PLAYER + "/ban", {
      nickname: 'Alice "A"', reason: 'Cheating "proof"', durationSeconds: 604800,
    });
    assert.equal(banned.status, 200);
    assert.equal(t.calls.rconWeb.at(-3), 'banid ' + PLAYER + ' "Alice \\"A\\"" "Cheating \\"proof\\"" 604800');
    assert.equal(t.calls.rconWeb.at(-2), "server.writecfg");
    assert.equal(t.calls.rconWeb.at(-1), 'kick ' + PLAYER + ' "Cheating \\"proof\\""');

    const permanent = await t.call(OWNER, "POST", "/cms/rust/players/" + PLAYER + "/ban", {
      nickname: "Alice", reason: "Permanent ban", durationSeconds: 0,
    });
    assert.equal(permanent.status, 200);
    assert.equal(t.calls.rconWeb.at(-3), 'banid ' + PLAYER + ' "Alice" "Permanent ban"');
    assert.equal(t.calls.rconWeb.at(-2), "server.writecfg");

    const audit = await t.db.collection("adminAudit").get();
    const actions = audit.docs.map((doc) => doc.data().action);
    assert.ok(actions.includes("rust_player_kick"));
    assert.ok(actions.filter((action) => action === "rust_player_ban").length >= 2);
    const punishments = await t.db.collection("punishments").get();
    assert.ok(punishments.size >= 3);
    assert.ok(punishments.docs.some((doc) => doc.data().type === "kick" && doc.data().steamId64 === PLAYER));
    const history = await t.call(OWNER, "GET", "/cms/rust/punishments");
    assert.equal(history.status, 200);
    assert.ok(history.body.entries.some((entry) => entry.kind === "kick" && entry.steamId64 === PLAYER));
  } finally { await t.close(); }
});

test("Rust server reports API requires a Bearer key and accepts snake_case report payloads", async () => {
  const token = "test-rust-server-report-api-key-0123456789";
  const t = await setup({ f7ServerToken: token });
  try {
    const payload = {
      reporter_name: "Reporter",
      reporter_steamid: PLAYER,
      target_name: "Suspect",
      target_steamid: ADMIN,
      reason: "Cheating",
      message: "Player is using suspicious aim.",
      timestamp: "2026-12-16T12:00:00.000Z",
    };
    const denied = await fetch(t.base + "/api/server/reports", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    assert.equal(denied.status, 401);
    const accepted = await fetch(t.base + "/api/server/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(payload),
    });
    assert.equal(accepted.status, 201);
    const reports = await t.db.collection("rustF7Reports").get();
    assert.equal(reports.size, 1);
    assert.equal(reports.docs[0].data().reporterSteamId, PLAYER);
    assert.equal(reports.docs[0].data().targetSteamId, ADMIN);
    assert.equal(reports.docs[0].data().subject, "Cheating");
  } finally { await t.close(); }
});

test("Rust live console is admin-only and sends commands through WebRCON", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(MODERATOR, "GET", "/cms/rust/console/events")).status, 403);
    const events = await t.call(OWNER, "GET", "/cms/rust/console/events");
    assert.equal(events.status, 200);
    assert.equal(t.eventStream.started, true);
    assert.equal(events.body.events[0].message, "test event");
    const command = await t.call(OWNER, "POST", "/cms/rust/console", { command: "status" });
    assert.equal(command.status, 200);
    assert.equal(command.body.output, "ok");
    assert.equal(t.calls.rconWeb.at(-1), "status");
    assert.equal((await t.call(OWNER, "POST", "/cms/rust/console", { command: "status\nquit" })).status, 400);
  } finally { await t.close(); }
});

test("Rust WebRCON mute supports configured duration templates and unmute", async () => {
  const t = await setup();
  try {
    const muted = await t.call(MODERATOR, "POST", "/cms/rust/players/" + PLAYER + "/mute", {
      reason: "Voice abuse", durationSeconds: 3600,
    });
    assert.equal(muted.status, 200);
    assert.equal(t.calls.rconWeb.at(-1), 'mute ' + PLAYER + ' "Voice abuse" 3600');

    const unmuted = await t.call(MODERATOR, "POST", "/cms/rust/players/" + PLAYER + "/unmute", {});
    assert.equal(unmuted.status, 200);
    assert.equal(t.calls.rconWeb.at(-1), "unmute " + PLAYER);

    const audit = await t.db.collection("adminAudit").get();
    const actions = audit.docs.map((doc) => doc.data().action);
    assert.ok(actions.includes("rust_player_mute"));
    assert.ok(actions.includes("rust_player_unmute"));
  } finally { await t.close(); }
});

test("when the Firestore quota is spent, list routes return empty data with quotaExceeded", async () => {
  const t = await setup();
  try {
    const originalCollection = t.db.collection;
    t.db.collection = (name) => {
      if (name === "users" || name === "promoCodes") {
        const failing = () => { throw Object.assign(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded"), { code: 8 }); };
        return { ...originalCollection(name), doc: () => ({ get: async () => failing(), set: async () => failing(), create: async () => failing(), update: async () => failing(), delete: async () => failing() }), orderBy: failing, where: failing, get: failing, limit: failing };
      }
      return originalCollection(name);
    };
    const users = await t.call(OWNER, "GET", "/cms/users");
    assert.equal(users.status, 200);
    assert.equal(users.body.users.some((row) => row.steamId64 === OWNER && row.role === "owner"), true);
    assert.equal(users.body.next, null);
    assert.equal(users.body.quotaExceeded, true);
    const write = await t.call(OWNER, "POST", "/cms/promos", { code: "QUOTA1", type: "percent", value: 5, maxUses: 1 });
    assert.equal(write.status, 503);
    assert.equal(write.body.quotaExceeded, true);
  } finally { await t.close(); }
});


test("Supabase Steam sessions load the admin overview without Firestore reads", async () => {
  const now = new Date().toISOString();
  let privateLogReads = 0;
  const supabaseAdminOverviewRead = {
    getCmsSite: async (siteId) => ({ id: siteId, status: "active" }),
    listCmsPages: async () => [
      { id: "home", status: "published" },
      { id: "rules", status: "draft" },
    ],
    getSiteContent: async () => ({ news: [{ id: "news-1" }, { id: "news-2" }] }),
    listAdminAudit: async () => [{
      id: "audit-1", actor: "steam_" + OWNER, role: "owner", action: "test_action",
      target: "test", details: {}, siteId: "rusty-lub-online", at: now,
    }],
    listOverviewOrders: async () => [
      { id: "paid-1", amount: 350, status: "paid", product: "VIP 10 days", createdAt: now, paidAt: now, siteId: "rusty-lub-online" },
      { id: "pending-1", amount: 200, status: "pending", product: "VIP 30 days", createdAt: now, vipStatus: "pending", siteId: "rusty-lub-online" },
    ],
    listPromoCodes: async () => [{ code: "WELCOME", usedCount: 2, maxUses: 10, active: true, expiresAt: null, siteId: "rusty-lub-online" }],
    listOverviewWipes: async () => [{ id: "wipe-1", createdAt: now, wipedAt: now, nextWipeAt: "2026-12-24T19:00:00.000Z", siteId: "rusty-lub-online" }],
    listOverviewEntitlements: async () => [{ id: "vip-1", status: "active", expiresAt: "2027-01-01T00:00:00.000Z", siteId: "rusty-lub-online" }],
    getCmsPrivateData: async () => ({ maintenanceMode: true }),
    listPrivateAccess: async () => {
      privateLogReads++;
      return [
        { id: "log-a", ip: "203.0.113.8", steamId64: OWNER, sessionHash: "session-a", path: "/admin-v2", lastSeenAt: now, createdAt: now, hits: 2, restrictedAttempt: true, statusCode: 403 },
        { id: "log-b", ip: "203.0.113.8", steamId64: PLAYER, sessionHash: "session-b", path: "/account", lastSeenAt: now, createdAt: now, hits: 1 },
        { id: "log-c", ip: null, steamId64: null, sessionHash: "session-c", path: "/", lastSeenAt: now, createdAt: now, hits: 1 },
      ];
    },
  };
  const supabaseAuth = {
    listAdminUsers: async () => [
      { uid: "steam_" + OWNER, steamId64: OWNER, displayName: "Owner", createdAt: now, banned: false },
      { uid: "steam_" + PLAYER, steamId64: PLAYER, displayName: "Player", createdAt: now, banned: true },
    ],
  };
  const t = await setup({ supabaseAuth, supabaseAdminOverviewRead });
  try {
    t.db.collection = () => { throw new Error("Firestore must not be accessed by Supabase overview"); };
    const owner = await t.call(OWNER, "GET", "/cms/overview", undefined, "rusty-lub-online", "owner");
    assert.equal(owner.status, 200);
    assert.equal(owner.body.counts.users, 2);
    assert.equal(owner.body.counts.banned, 1);
    assert.equal(owner.body.counts.pages, 2);
    assert.equal(owner.body.counts.drafts, 1);
    assert.equal(owner.body.counts.orders, 2);
    assert.equal(owner.body.counts.paid, 1);
    assert.equal(owner.body.counts.activeVip, 1);
    assert.equal(owner.body.finance.days30.revenue, 350);
    assert.equal(owner.body.recentUsers[0].steamId64, OWNER);
    assert.equal(owner.body.recentOrders[0].id, "paid-1");
    assert.equal(owner.body.newsCount, 2);
    assert.equal(owner.body.maintenanceMode, true);
    assert.equal(owner.body.services.database, "online");
    assert.equal(owner.body.services.supabase, "online");
    assert.equal(owner.body.services.firestore, "not_used");
    assert.deepEqual(owner.body.privateMetrics.live, { total: 3, steam: 2, guests: 1 });
    assert.equal(owner.body.privateMetrics.newIpMatches, 1);
    assert.equal(owner.body.privateMetrics.anomalies1h, 1);
    assert.equal(privateLogReads, 1);

    const moderator = await t.call(MODERATOR, "GET", "/cms/overview", undefined, "rusty-lub-online", "moderator");
    assert.equal(moderator.status, 200);
    assert.equal(Object.hasOwn(moderator.body, "privateMetrics"), false);
    assert.equal(privateLogReads, 1);
  } finally { await t.close(); }
});


test("F7 reports use the Supabase CMS adapter independently of the session provider", async () => {
  const calls = [];
  const supabaseCmsRead = {
    getCmsSite: async (id) => ({ id, status: "active" }),
    createF7Report: async (report) => {
      calls.push({ type: "create", report });
      return { id: "f7-supabase-1", status: "new", createdAt: "2026-12-17T00:00:00.000Z" };
    },
    listF7Reports: async () => [{
      id: "f7-supabase-1", status: "new", targetSteamId: PLAYER, reporterName: "Reporter",
      reporterSteamId: ADMIN, targetName: "Alice", subject: "Cheating", message: "Report details",
      reportType: "F7 / report", createdAt: "2026-12-17T00:00:00.000Z", handledBy: null,
    }],
    updateF7Report: async (id, status, handledBy) => {
      calls.push({ type: "update", id, status, handledBy });
      return { id, status, targetSteamId: PLAYER };
    },
    recordAdminAudit: async (entry) => { calls.push({ type: "audit", entry }); },
  };
  const token = "f7-server-token-for-supabase-test-123456";
  const t = await setup({ f7ServerToken: token, supabaseCmsRead });
  try {
    const reports = await t.call(OWNER, "GET", "/cms/rust/f7-reports", undefined, "rusty-lub-online");
    assert.equal(reports.status, 200);
    assert.equal(reports.body.reports[0].id, "f7-supabase-1");

    const updated = await t.call(OWNER, "PATCH", "/cms/rust/f7-reports/f7-supabase-1",
      { status: "resolved" }, "rusty-lub-online");
    assert.equal(updated.status, 200);
    assert.equal(updated.body.status, "resolved");
    assert.equal(calls.find((entry) => entry.type === "update")?.handledBy, "steam_" + OWNER);

    const response = await fetch(t.base + "/api/integrations/rust/f7-report", {
      method: "POST",
      headers: { "x-server-token": token, "Content-Type": "application/json" },
      body: JSON.stringify({
        reporterName: "Reporter", reporterSteamId: ADMIN, targetName: "Alice",
        targetSteamId: PLAYER, subject: "Cheating", message: "Report details",
      }),
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).id, "f7-supabase-1");
    assert.equal(calls.filter((entry) => entry.type === "create").length, 1);
  } finally {
    await t.close();
  }
});


test("notifies the customer when an administrator starts a support conversation", async () => {
  const notifications = [];
  const supabaseSupportChats = {
    createAdminConversation: async (args) => {
      assert.equal(args.userId, "customer-user-id");
      assert.equal(args.subject, "Важная информация");
      return { ok: true, conversationId: "chat-created", message: { id: "first-message-id" } };
    },
  };
  const supabaseNotifications = {
    notifySupportReply: async (...args) => { notifications.push(args); return { ok: true }; },
  };
  const t = await setup({ supabaseSupportChats, supabaseNotifications });
  try {
    const response = await t.call(ADMIN, "POST", "/cms/support/chats", {
      userId: "customer-user-id", subject: "Важная информация", message: "Есть ответ по вашему вопросу.",
    }, undefined, "admin");
    assert.equal(response.status, 201);
    assert.deepEqual(notifications, [["chat-created", "first-message-id"]]);
  } finally { await t.close(); }
});

test("a failed notification does not block creation of an admin support conversation", async () => {
  const supabaseSupportChats = {
    createAdminConversation: async () => ({ ok: true, conversationId: "chat-created", message: { id: "first-message-id" } }),
  };
  const supabaseNotifications = {
    notifySupportReply: async () => { throw new Error("temporary notification outage"); },
  };
  const t = await setup({ supabaseSupportChats, supabaseNotifications });
  try {
    const response = await t.call(ADMIN, "POST", "/cms/support/chats", {
      userId: "customer-user-id", subject: "Вопрос", message: "Ответ администрации.",
    }, undefined, "admin");
    assert.equal(response.status, 201);
    assert.equal(response.body.conversationId, "chat-created");
  } finally { await t.close(); }
});


test("broadcasts a page notification only when a CMS page is first published", async () => {
  const announcements = [];
  const supabaseNotifications = {
    createAnnouncement: async (item) => { announcements.push(item); return { ok: true }; },
  };
  const t = await setup({ supabaseNotifications });
  try {
    const created = await t.call(OWNER, "POST", "/cms/pages", {
      slug: "published-page", title: "Published page", status: "published",
    }, "rusty-lub-online");
    assert.equal(created.status, 201);
    assert.equal(announcements.length, 1);
    assert.equal(announcements[0].category, "update");
    assert.equal(announcements[0].href, "/published-page");
    assert.equal(announcements[0].dedupeKey, "cms-page-published:" + created.body.page.id);

    const draft = await t.call(OWNER, "POST", "/cms/pages", {
      slug: "draft-page", title: "Draft page", status: "draft",
    }, "rusty-lub-online");
    assert.equal(draft.status, 201);
    assert.equal(announcements.length, 1);

    const published = await t.call(OWNER, "PATCH", "/cms/pages/" + draft.body.page.id, {
      status: "published",
    }, "rusty-lub-online");
    assert.equal(published.status, 200);
    assert.equal(announcements.length, 2);
    assert.equal(announcements[1].href, "/draft-page");

    const edited = await t.call(OWNER, "PATCH", "/cms/pages/" + draft.body.page.id, {
      title: "Edited published page",
    }, "rusty-lub-online");
    assert.equal(edited.status, 200);
    assert.equal(announcements.length, 2);
  } finally { await t.close(); }
});

test("broadcasts only newly added CMS news items", async () => {
  const announcements = [];
  const supabaseNotifications = {
    createAnnouncement: async (item) => { announcements.push(item); return { ok: true }; },
  };
  const t = await setup({ supabaseNotifications });
  try {
    const first = { id: "news-1", titleRu: "Первая новость", titleEn: "First news", bodyRu: "Текст", bodyEn: "Text", date: "2026-12-18" };
    const second = { id: "news-2", titleRu: "Вторая новость", titleEn: "Second news", bodyRu: "Текст 2", bodyEn: "Text 2", date: "2026-12-18" };
    assert.equal((await t.call(OWNER, "PUT", "/cms/content", { news: [first] })).status, 200);
    assert.equal(announcements.length, 1);
    assert.equal(announcements[0].category, "news");
    assert.equal(announcements[0].href, "/#news");
    assert.equal(announcements[0].dedupeKey, "site-news:news-1");

    assert.equal((await t.call(OWNER, "PUT", "/cms/content", { news: [first] })).status, 200);
    assert.equal(announcements.length, 1);

    assert.equal((await t.call(OWNER, "PUT", "/cms/content", { news: [first, second] })).status, 200);
    assert.equal(announcements.length, 2);
    assert.equal(announcements[1].dedupeKey, "site-news:news-2");
  } finally { await t.close(); }
});


test("passes the exact newly created public order reply ID to notifications", async () => {
  const calls = [];
  const supabaseAdminOrders = {
    addMessage: async (args) => {
      assert.equal(args.orderId, "order-1");
      assert.equal(args.type, "public");
      return { ok: true, messageId: "exact-message-id" };
    },
  };
  const supabaseNotifications = {
    notifyPublicOrderReply: async (...args) => { calls.push(args); return { ok: true }; },
  };
  const t = await setup({ supabaseAdminOrders, supabaseNotifications });
  try {
    const response = await t.call(ADMIN, "POST", "/cms/orders/order-1/reply", {
      type: "public", message: "Ответ по заказу.",
    }, undefined, "admin");
    assert.equal(response.status, 201);
    assert.deepEqual(calls, [["order-1", "exact-message-id"]]);
  } finally { await t.close(); }
});

test("internal order notes never create customer notifications", async () => {
  const calls = [];
  const supabaseAdminOrders = {
    addMessage: async () => ({ ok: true, messageId: "internal-message-id" }),
  };
  const supabaseNotifications = {
    notifyPublicOrderReply: async (...args) => { calls.push(args); return { ok: true }; },
  };
  const t = await setup({ supabaseAdminOrders, supabaseNotifications });
  try {
    const response = await t.call(ADMIN, "POST", "/cms/orders/order-1/reply", {
      type: "internal", message: "Внутренняя заметка.",
    }, undefined, "admin");
    assert.equal(response.status, 201);
    assert.deepEqual(calls, []);
  } finally { await t.close(); }
});


test("the admin role cannot manage pages/sections, SEO and settings, backups, the Rust server section or RCON", async () => {
  const t = await setup();
  try {
    const site = "rusty-lub-online";
    const denied = [
      ["GET", "/cms/pages"], ["POST", "/cms/pages", { slug: "x", title: "X" }], ["GET", "/cms/content"], ["PUT", "/cms/content", {}],
      ["GET", "/cms/settings"], ["PATCH", "/cms/settings", { maintenanceMode: true }], ["POST", "/cms/settings/api-keys", { name: "k" }],
      ["POST", "/cms/backup/export", {}], ["POST", "/cms/backup/restore", {}],
      ["GET", "/cms/rust/monitor"], ["GET", "/cms/rust/f7-reports"], ["GET", "/cms/rust/console/events"], ["POST", "/cms/rust/console", { command: "status" }],
      ["POST", "/cms/rust/players/" + PLAYER + "/kick", {}],
    ];
    for (const [method, path, body] of denied) {
      const response = await t.call(ADMIN, method, path, body, site);
      assert.equal(response.status, 403, method + " " + path);
      assert.equal(response.body.error, "owner_only", method + " " + path);
    }
    const me = await t.call(ADMIN, "GET", "/cms/me");
    assert.deepEqual(me.body.restrictedAreas, ["pages", "seo", "server"]);
    // Everyday admin work stays available.
    assert.equal((await t.call(ADMIN, "GET", "/cms/overview", undefined, site)).status, 200);
    assert.equal((await t.call(ADMIN, "GET", "/cms/promos", undefined, site)).status, 200);
    // The owner keeps full access and sees no restrictions.
    assert.equal((await t.call(OWNER, "GET", "/cms/pages", undefined, site)).status, 200);
    assert.deepEqual((await t.call(OWNER, "GET", "/cms/me")).body.restrictedAreas, []);
    // Moderators are unaffected by the admin-specific restriction (their Rust moderation tools keep working).
    assert.deepEqual((await t.call(MODERATOR, "GET", "/cms/me")).body.restrictedAreas, []);
    assert.notEqual((await t.call(MODERATOR, "GET", "/cms/rust/f7-reports", undefined, site)).status, 403);
  } finally { await t.close(); }
});
