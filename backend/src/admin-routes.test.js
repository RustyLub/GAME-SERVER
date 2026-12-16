import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import express from "express";
import { registerAdminRoutes } from "./admin-routes.js";
import { ensurePublicId, getActiveBan, recordAccess } from "./user-registry.js";
import { isPublicId } from "./admin-tools.js";
import { createFakeDb, FieldValue, Timestamp } from "./fake-firestore.js";

const OWNER = "76561199180387602";
const ADMIN = "76561198000000001";
const PLAYER = "76561198000000002";
const OTHER_ADMIN = "76561198000000003";

async function setup() {
  const db = createFakeDb();
  const calls = { updateUser: [], revoke: [], rcon: [] };
  const auth = {
    updateUser: async (uid, data) => { calls.updateUser.push([uid, data]); },
    revokeRefreshTokens: async (uid) => { calls.revoke.push(uid); },
  };
  const now = Date.now();
  const seed = async (steamId, extra = {}, offset = 0) => db.collection("users").doc("steam_" + steamId).set({
    steamId64: steamId, displayName: "Player " + steamId.slice(-2), createdAt: Timestamp.fromMillis(now - offset), ...extra,
  });
  await seed(OWNER, { displayName: "Boss" }, 1000);
  await seed(ADMIN, { role: "admin", displayName: "Moder" }, 2000);
  await seed(OTHER_ADMIN, { role: "admin", displayName: "Moder2" }, 2500);
  await seed(PLAYER, { displayName: "Alice" }, 3000);

  const app = express();
  app.use(express.json());
  registerAdminRoutes({
    app, db, auth, FieldValue, Timestamp,
    authenticatedSteamUid: async (req) => { const uid = req.headers["x-uid"]; if (!uid) throw new Error("unauthorized"); return String(uid); },
    requestFrontendOrigin: () => "https://rusty-lub.online",
    ownerIds: new Set([OWNER]),
    sendRconCommand: async (command) => { calls.rcon.push(command); },
    status: { vipCheckout: false },
    ensurePublicId: (uid) => ensurePublicId(db, FieldValue, uid),
  });
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const call = async (as, method, path, body, siteId) => {
    const response = await fetch(base + path, {
      method, headers: { ...(as ? { "x-uid": "steam_" + as } : {}), ...(siteId ? { "X-Site-Id": siteId } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };
  return { db, calls, call, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("access: anonymous 401, player 403, admin and owner allowed", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(null, "GET", "/cms/overview")).status, 401);
    assert.equal((await t.call(PLAYER, "GET", "/cms/overview")).status, 403);
    assert.equal((await t.call(ADMIN, "GET", "/cms/overview")).status, 200);
    const me = await t.call(OWNER, "GET", "/cms/me");
    assert.equal(me.body.role, "owner");
    assert.ok(isPublicId(me.body.publicId));
    assert.equal((await t.call(ADMIN, "GET", "/cms/audit")).status, 403);
    assert.equal((await t.call(OWNER, "GET", "/cms/audit")).status, 200);
  } finally { await t.close(); }
});

test("overview counts users and bans", async () => {
  const t = await setup();
  try {
    const result = await t.call(OWNER, "GET", "/cms/overview");
    assert.equal(result.body.counts.users, 4);
    assert.equal(result.body.counts.banned, 0);
    assert.equal(result.body.recentUsers.length, 4);
    assert.equal(result.body.recentUsers[0].steamId64, OWNER);
    assert.deepEqual(result.body.recentOrders, []);
  } finally { await t.close(); }
});

test("user list, search by name, SteamID and public ID", async () => {
  const t = await setup();
  try {
    const all = await t.call(OWNER, "GET", "/cms/users");
    assert.equal(all.body.users.length, 4);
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
    assert.equal((await t.call(OWNER, "GET", "/cms/overview")).body.counts.banned, 1);
    const unban = await t.call(ADMIN, "POST", "/cms/users/steam_" + PLAYER + "/unban", { gameBan: true });
    assert.equal(unban.status, 200);
    assert.equal(await getActiveBan(t.db, "steam_" + PLAYER), null);
    assert.deepEqual(t.calls.updateUser.at(-1), ["steam_" + PLAYER, { disabled: false }]);
    assert.equal(t.calls.rcon[1], "unban " + PLAYER);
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
    assert.equal((await t.call(ADMIN, "PATCH", "/cms/promos/nope", { active: false })).status, 404);
    await t.db.collection("promoCodes").doc("WINTER").update({ usedCount: 1 });
    assert.equal((await t.call(ADMIN, "DELETE", "/cms/promos/WINTER")).body.error, "promo_was_used");
    assert.equal((await t.call(ADMIN, "DELETE", "/cms/promos/" + random.body.promo.code)).status, 200);
    assert.equal((await t.call(PLAYER, "POST", "/cms/promos", { type: "percent", value: 5, maxUses: 1 })).status, 403);
  } finally { await t.close(); }
});

test("site content is sanitized, saved and read back", async () => {
  const t = await setup();
  try {
    const saved = await t.call(ADMIN, "PUT", "/cms/content", {
      banner: { enabled: true, ru: "Вайп завтра", url: "javascript:alert(1)" },
      home: { titleRu: "Привет" },
      news: [{ titleRu: "Новость", bodyRu: "Текст", date: "2026-12-16" }],
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.content.banner.url, "");
    const read = await t.call(ADMIN, "GET", "/cms/content");
    assert.equal(read.body.content.banner.ru, "Вайп завтра");
    assert.equal(read.body.content.news.length, 1);
    assert.equal((await t.call(PLAYER, "PUT", "/cms/content", {})).status, 403);
  } finally { await t.close(); }
});

test("every change is written to the audit log", async () => {
  const t = await setup();
  try {
    await t.call(ADMIN, "POST", "/cms/users/steam_" + PLAYER + "/ban", { reason: "Cheats" });
    await t.call(ADMIN, "POST", "/cms/promos", { code: "AUD", type: "percent", value: 10, maxUses: 1 });
    await t.call(ADMIN, "PUT", "/cms/content", {});
    const audit = await t.call(OWNER, "GET", "/cms/audit");
    assert.deepEqual(audit.body.entries.map((entry) => entry.action).sort(), ["ban", "content_update", "promo_create"]);
  } finally { await t.close(); }
});


test("site-isolated page builder: seed, CRUD, sections, versions and rollback", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call(ADMIN, "GET", "/cms/pages")).status, 400);
    const seeded = await t.call(ADMIN, "GET", "/cms/pages", undefined, "rusty-lub-online");
    assert.equal(seeded.status, 200);
    assert.equal(seeded.body.pages.length, 5);
    assert.deepEqual(seeded.body.pages.map((page) => page.slug), ["/", "server", "rules", "wipe", "news"]);
    assert.ok(seeded.body.pages.every((page) => page.status === "draft"));

    const created = await t.call(ADMIN, "POST", "/cms/pages", {
      slug: "about", title: "О проекте", status: "draft", seo: { title: "About", description: "About Rusty.Lub" },
      sections: [{ id: "intro", type: "hero", title: "О сервере", visible: true, content: { text: "Vanilla Rust" } }],
    }, "rusty-lub-online");
    assert.equal(created.status, 201);
    const pageId = created.body.page.id;
    assert.equal(created.body.page.sections[0].type, "hero");

    const patched = await t.call(ADMIN, "PATCH", "/cms/pages/" + pageId, {
      title: "О проекте Rusty.Lub", status: "published",
      sections: [
        { id: "intro", type: "hero", title: "Hero", visible: true, content: { text: "Updated" } },
        { id: "copy", type: "text", title: "Описание", visible: false, content: { text: "Скрытый текст" } },
      ],
    }, "rusty-lub-online");
    assert.equal(patched.status, 200);
    assert.equal(patched.body.page.status, "published");
    assert.deepEqual(patched.body.page.sections.map((section) => section.order), [0, 1]);

    const version = await t.call(ADMIN, "POST", "/cms/pages/" + pageId + "/versions", { label: "До правок" }, "rusty-lub-online");
    assert.equal(version.status, 201);
    const versionList = await t.call(ADMIN, "GET", "/cms/pages/" + pageId + "/versions", undefined, "rusty-lub-online");
    assert.equal(versionList.body.versions.length, 1);

    await t.call(ADMIN, "PATCH", "/cms/pages/" + pageId, { title: "Изменённое название", status: "draft" }, "rusty-lub-online");
    const rollback = await t.call(ADMIN, "POST", "/cms/pages/" + pageId + "/rollback/" + version.body.versionId, {}, "rusty-lub-online");
    assert.equal(rollback.status, 200);
    assert.equal(rollback.body.page.title, "О проекте Rusty.Lub");
    assert.equal(rollback.body.page.status, "published");

    assert.equal((await t.call(ADMIN, "POST", "/cms/pages", { slug: "bad", title: "Bad", sections: [{ type: "script", content: {} }] }, "rusty-lub-online")).status, 400);
    assert.equal((await t.call(ADMIN, "POST", "/cms/pages", { slug: "about", title: "Duplicate" }, "rusty-lub-online")).status, 409);

    const secondSite = await t.call(ADMIN, "POST", "/cms/sites", { domain: "example.org", name: "Example" });
    assert.equal(secondSite.status, 201);
    const otherSiteId = secondSite.body.site.id;
    assert.equal((await t.call(ADMIN, "GET", "/cms/pages", undefined, otherSiteId)).body.pages.length, 0);
    const otherPage = await t.call(ADMIN, "POST", "/cms/pages", { slug: "home", title: "Other home" }, otherSiteId);
    assert.equal(otherPage.status, 201);
    assert.equal((await t.call(ADMIN, "GET", "/cms/pages/" + pageId, undefined, otherSiteId)).status, 404);
    assert.equal((await t.call(ADMIN, "GET", "/cms/pages", undefined, "rusty-lub-online")).body.pages.length, 6);

    assert.equal((await t.call(ADMIN, "DELETE", "/cms/pages/" + pageId, undefined, "rusty-lub-online")).status, 200);
    assert.equal((await t.call(ADMIN, "GET", "/cms/pages/" + pageId, undefined, "rusty-lub-online")).status, 404);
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
    assert.equal((await t.call(ADMIN, "GET", "/cms/pages", undefined, "missing-site")).status, 404);
  } finally { await t.close(); }
});
