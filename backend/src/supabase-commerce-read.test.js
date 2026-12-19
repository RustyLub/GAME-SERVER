import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseCommerceReadAdapter } from "./supabase-commerce-read.js";

const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
const userId = "11111111-1111-4111-8111-111111111111";
const steamId64 = "76561199180387602";
const makeAdapter = (fetchImpl) => createSupabaseCommerceReadAdapter({
  projectUrl: "https://project.supabase.co",
  secretKey: "sb_secret_test",
  fetchImpl,
});

test("maps Supabase orders to the account order contract", async () => {
  const adapter = makeAdapter(async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer sb_secret_test");
    assert.equal(new URL(url).pathname, "/rest/v1/orders");
    return json([{
      id: "order-1", status: "paid", product_type: "vip_queue_pass_10d", amount: "350", currency: "RUB",
      provider: "platega", provider_status: "CONFIRMED", redirect_url: null, payment_method: "2",
      expires_at: "2026-12-18T00:00:00Z", created_at: "2026-12-17T00:00:00Z",
      payload: { vipStatus: "active", vipPeriodEndsAt: "2026-12-27T00:00:00Z", promoCode: "WELCOME" },
    }]);
  });
  const orders = await adapter.listUserOrders(userId, { limit: 10 });
  assert.equal(orders[0].id, "order-1");
  assert.equal(orders[0].product, "vip_queue_pass_10d");
  assert.equal(orders[0].amount, 350);
  assert.equal(orders[0].vipStatus, "active");
  assert.equal(orders[0].vipExpiresAt, "2026-12-27T00:00:00.000Z");
  assert.equal(orders[0].promoCode, "WELCOME");
});

test("returns the highest active VIP entitlement with permanent access first", async () => {
  const adapter = makeAdapter(async (url) => {
    assert.equal(new URL(url).pathname, "/rest/v1/entitlements");
    return json([
      { id: "vip-temporary", status: "active", expires_at: "2027-01-01T00:00:00Z", payload: { permanent: false } },
      { id: "vip-permanent", status: "active", expires_at: null, payload: { permanent: true } },
    ]);
  });
  const entitlement = await adapter.getVipEntitlement(userId, steamId64);
  assert.equal(entitlement.id, "vip-permanent");
  assert.equal(entitlement.permanent, true);
  assert.equal(entitlement.expiresAt, null);
});

test("rejects invalid UUID and Steam identity before querying Supabase", async () => {
  let calls = 0;
  const adapter = makeAdapter(async () => { calls += 1; return json([]); });
  await assert.rejects(adapter.listUserOrders("steam_76561199180387602"), /invalid_supabase_user_id/);
  await assert.rejects(adapter.getVipEntitlement(userId, "not-a-steam-id"), /invalid_supabase_identity/);
  assert.equal(calls, 0);
});

test("fails closed when commerce data cannot be read", async () => {
  const adapter = makeAdapter(async () => new Response("failed", { status: 503 }));
  await assert.rejects(adapter.listUserOrders(userId), /supabase_commerce_read_failed/);
});

test("reads and writes promo codes through the Supabase promo_codes table", async () => {
  const calls = [];
  const promoRow = {
    id: "WELCOME10",
    code_normalized: "WELCOME10",
    status: "active",
    expires_at: "2027-01-01T00:00:00Z",
    created_at: "2026-12-17T00:00:00Z",
    payload: { type: "percent", value: 10, maxUses: 100, usedCount: 2, active: true, siteId: "rusty-lub-online", note: "Launch" },
  };
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const path = new URL(url).pathname;
    if (path.endsWith("/rpc/admin_delete_promo_code")) return json({ ok: true });
    if (path.endsWith("/rpc/admin_update_promo_code")) {
      const body = JSON.parse(options.body);
      return json({ promo: { ...body.p_payload, code: body.p_new_code, usedCount: 2 } });
    }
    if (options.method === "DELETE") return new Response(null, { status: 204 });
    if (options.method === "POST") {
      const row = JSON.parse(options.body);
      return json([{ ...row, payload: row.payload }]);
    }
    return json([promoRow]);
  });

  const promo = await adapter.getPromoCode("welcome10");
  assert.equal(promo.code, "WELCOME10");
  assert.equal(promo.active, true);
  assert.equal(promo.value, 10);
  assert.equal(promo.usedCount, 2);

  const listed = await adapter.listPromoCodes("rusty-lub-online");
  assert.equal(listed.length, 1);
  assert.equal(listed[0].code, "WELCOME10");

  await adapter.savePromoCode("NEWCODE", {
    type: "fixed", value: 50, maxUses: 10, usedCount: 0, active: true,
    siteId: "rusty-lub-online", createdAt: "2026-12-17T00:00:00.000Z",
  }, { createOnly: true });
  const insertCall = calls.find((call) => call.options.method === "POST");
  assert.equal(new URL(insertCall.url).pathname, "/rest/v1/promo_codes");
  assert.equal(JSON.parse(insertCall.options.body).code_normalized, "NEWCODE");

  const updated = await adapter.updatePromoCode("WELCOME10", "WELCOME10", {
    type: "percent", value: 15, maxUses: 100, usedCount: 0, active: true,
    siteId: "rusty-lub-online", expiresAt: "2027-01-01T00:00:00Z",
  });
  assert.equal(updated.usedCount, 2);
  assert.equal(new URL(calls.at(-1).url).pathname, "/rest/v1/rpc/admin_update_promo_code");

  await adapter.deletePromoCode("NEWCODE");
  assert.equal(calls.at(-1).options.method, "POST");
  assert.equal(new URL(calls.at(-1).url).pathname, "/rest/v1/rpc/admin_delete_promo_code");
});

test("writes and reads admin audit and punishment records in Supabase", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const path = new URL(url).pathname;
    if (options.method === "POST" || options.method === "DELETE") return new Response(null, { status: 201 });
    if (path.endsWith("/admin_audit")) return json([
      { id: 11, actor_uid: "steam_76561199180387602", action: "page_update", target: "home", created_at: "2026-12-17T00:00:00Z", payload: { role: "owner", siteId: "rusty-lub-online", details: { fields: ["title"] } } },
      { id: 12, actor_uid: "steam_76561199180387602", action: "user_activity:steam_login", target: "steam_76561199180387602", created_at: "2026-12-17T00:01:00Z", payload: {} },
    ]);
    if (path.endsWith("/punishments")) return json([
      { id: "punish-1", legacy_user_uid: "steam_76561199180387602", steam_id64: "76561198000000000", status: "ban", created_at: "2026-12-17T00:02:00Z", payload: { siteId: "rusty-lub-online", nickname: "Player", reason: "Cheating", durationSeconds: 3600, permanent: false } },
    ]);
    return json([]);
  });

  await adapter.recordAdminAudit({
    actorUid: "steam_76561199180387602", role: "owner", action: "page_update",
    target: "home", details: { fields: ["title"] }, siteId: "rusty-lub-online",
  });
  const audit = await adapter.listAdminAudit({ siteId: "rusty-lub-online" });
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, "page_update");
  assert.equal(audit[0].role, "owner");

  await adapter.recordPunishment({
    id: "punish-1", actor: "steam_76561199180387602", siteId: "rusty-lub-online",
    steamId64: "76561198000000000", nickname: "Player", type: "ban",
    reason: "Cheating", durationSeconds: 3600, permanent: false,
  });
  const punishments = await adapter.listPunishments("rusty-lub-online");
  assert.equal(punishments[0].id, "punish-1");
  assert.equal(punishments[0].steamId64, "76561198000000000");
  assert.equal(punishments[0].type, "ban");
  assert.equal(calls.filter((call) => call.options.method === "POST").length, 2);
});

test("reads and upserts site content in Supabase", async () => {
  const calls = [];
  const content = { home: { titleRu: "МИР RUST. ТВОЯ ИСТОРИЯ." }, banner: { enabled: false }, news: [] };
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (options.method === "POST") return new Response(null, { status: 201 });
    return json([{ id: "main", updated_at: "2026-12-17T00:00:00Z", payload: content }]);
  });
  const loaded = await adapter.getSiteContent();
  assert.equal(loaded.home.titleRu, content.home.titleRu);
  const saved = await adapter.saveSiteContent(content);
  assert.equal(saved.home.titleRu, content.home.titleRu);
  const write = calls.find((call) => call.options.method === "POST");
  assert.equal(new URL(write.url).pathname, "/rest/v1/site_content");
  assert.equal(JSON.parse(write.options.body).id, "main");
});

test("reads and upserts the CMS site registry in Supabase", async () => {
  const calls = [];
  const row = {
    id: "rusty-lub-online", domain: "rusty-lub.online", status: "active",
    created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
    payload: { name: "Rusty.Lub" },
  };
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (options.method === "POST") return json([{ ...row, payload: JSON.parse(options.body).payload }]);
    return json([row]);
  });
  const site = await adapter.getCmsSite("rusty-lub-online");
  assert.equal(site.name, "Rusty.Lub");
  assert.equal(site.domain, "rusty-lub.online");
  const byDomain = await adapter.findCmsSiteByDomain("www.rusty-lub.online");
  assert.equal(byDomain.id, "rusty-lub-online");
  const sites = await adapter.listCmsSites();
  assert.equal(sites.length, 1);
  await adapter.saveCmsSite("rusty-lub-online", {
    domain: "rusty-lub.online", name: "Rusty.Lub", status: "active",
  });
  assert.equal(new URL(calls.at(-1).url).pathname, "/rest/v1/cms_sites");
  assert.equal(JSON.parse(calls.at(-1).options.body).id, "rusty-lub-online");
});

test("reads, versions, updates and deletes CMS pages and settings in Supabase", async () => {
  const calls = [];
  const pageRow = {
    site_id: "rusty-lub-online", page_id: "home", slug: "/", status: "published",
    created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
    payload: { title: "Главная", order: 0, sections: [] },
  };
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const path = new URL(url).pathname;
    if (options.method === "DELETE") return new Response(null, { status: 204 });
    if (options.method === "POST") return json([{ ...pageRow, ...JSON.parse(options.body), payload: JSON.parse(options.body).payload || pageRow.payload }]);
    if (path.endsWith("/cms_site_pages")) return json([pageRow]);
    if (path.endsWith("/cms_page_versions")) return json([{ version_id: "version-1", created_at: "2026-12-17T00:00:00Z", payload: { label: "Snapshot", page: { title: "Главная" }, createdBy: "steam_owner" } }]);
    if (path.endsWith("/cms_private_data")) return json([{ payload: { maintenanceMode: false }, updated_at: "2026-12-17T00:00:00Z" }]);
    return json([]);
  });
  const pages = await adapter.listCmsPages("rusty-lub-online");
  assert.equal(pages[0].id, "home");
  assert.equal((await adapter.getCmsPage("rusty-lub-online", "home")).title, "Главная");
  await adapter.saveCmsPage("rusty-lub-online", "home", { slug: "/", title: "Главная", status: "published" });
  const versionId = await adapter.createCmsPageVersion("rusty-lub-online", "home", { label: "Snapshot", page: { title: "Главная" } });
  assert.ok(versionId);
  assert.equal((await adapter.listCmsPageVersions("rusty-lub-online", "home"))[0].label, "Snapshot");
  assert.equal((await adapter.getCmsPageVersion("rusty-lub-online", "home", "version-1")).label, "Snapshot");
  await adapter.deleteCmsPage("rusty-lub-online", "home");
  assert.equal(calls.filter((call) => call.options.method === "DELETE").length, 2);
  assert.equal((await adapter.getCmsPrivateData("rusty-lub-online", "settings")).maintenanceMode, false);
  await adapter.saveCmsPrivateData("rusty-lub-online", "settings", { maintenanceMode: true });
  assert.equal(new URL(calls.at(-1).url).pathname, "/rest/v1/cms_private_data");
});

test("creates, lists and updates F7 reports in Supabase", async () => {
  const calls = [];
  const reportRow = {
    id: "12345678-1234-4234-8234-123456789012", status: "new",
    steam_id64: "76561198000000000", created_at: "2026-12-17T00:00:00Z",
    handled_by: null,
    payload: {
      reporterName: "Reporter", reporterSteamId: "76561198000000001",
      targetName: "Target", targetSteamId: "76561198000000000",
      subject: "Cheating", message: "Report details", reportType: "F7 / report",
    },
  };
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (options.method === "POST") return new Response(null, { status: 201 });
    if (options.method === "PATCH") return new Response(null, { status: 204 });
    return json([reportRow]);
  });
  const created = await adapter.createF7Report({
    reporterName: "Reporter", reporterSteamId: "76561198000000001",
    targetName: "Target", targetSteamId: "76561198000000000",
    subject: "Cheating", message: "Report details", reportType: "F7 / report",
  });
  assert.ok(created.id);
  const reports = await adapter.listF7Reports();
  assert.equal(reports[0].targetSteamId, "76561198000000000");
  assert.equal(reports[0].message, "Report details");
  const updated = await adapter.updateF7Report(reportRow.id, "resolved", "steam_76561199180387602");
  assert.equal(updated.status, "resolved");
  assert.equal(calls.some((call) => call.options.method === "POST" && new URL(call.url).pathname.endsWith("/rust_f7_reports")), true);
  assert.equal(calls.some((call) => call.options.method === "PATCH"), true);
});

test("stores private access logs, IP blocks and user IP history in Supabase", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const parsed = new URL(url);
    if (options.method === "POST") return new Response(null, { status: 201 });
    if (parsed.pathname.endsWith("/cms_private_access_logs")) return json([{
      site_id: "rusty-lub-online", log_id: "log-1", hits: 3,
      created_at: "2026-12-17T00:00:00Z", expires_at: "2027-01-16T00:00:00Z",
      payload: { ip: "203.0.113.7", path: "/admin-v2", lastSeenAt: "2026-12-17T00:01:00Z" },
    }]);
    if (parsed.pathname.endsWith("/security_blocked_ips")) return json([{
      ip_key: "203.0.113.7", payload: { active: true },
    }]);
    if (parsed.pathname.endsWith("/user_private_security")) return json([{
      payload: { knownIps: [{ ip: "203.0.113.7", count: 2 }] },
    }]);
    return json([]);
  });
  const existing = await adapter.getPrivateAccess("rusty-lub-online", "log-1");
  assert.equal(existing.hits, 3);
  assert.equal(existing.path, "/admin-v2");
  const saved = await adapter.upsertPrivateAccess("rusty-lub-online", "log-1", {
    ip: "203.0.113.7", path: "/admin-v2", lastSeenAt: "2026-12-17T00:02:00Z",
  });
  assert.equal(saved.hits, 4);
  assert.equal((await adapter.listPrivateAccess("rusty-lub-online"))[0].id, "log-1");
  assert.equal(await adapter.isIpBlocked("203.0.113.7"), true);
  await adapter.setIpBlocked("203.0.113.7", false, "steam_owner");
  assert.deepEqual((await adapter.getUserPrivateSecurity("steam_76561198000000000")).knownIps, [{ ip: "203.0.113.7", count: 2 }]);
  await adapter.saveUserPrivateSecurity("steam_76561198000000000", { knownIps: [] });
  assert.equal(calls.filter((call) => call.options.method === "POST").length, 3);
});

test("purges expired private access logs in Supabase by site", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (options.method === "DELETE") return new Response(null, { status: 204 });
    return json([
      { site_id: "rusty-lub-online", log_id: "old-a" },
      { site_id: "rusty-lub-online", log_id: "old-b" },
      { site_id: "other-site", log_id: "old-c" },
    ]);
  });
  const count = await adapter.purgeExpiredPrivateAccess({ cutoff: "2026-11-17T00:00:00.000Z", limit: 400 });
  assert.equal(count, 3);
  const deletes = calls.filter((call) => call.options.method === "DELETE");
  assert.equal(deletes.length, 2);
  assert.match(deletes[0].url, /site_id=eq.rusty-lub-online/);
  assert.match(deletes[0].url, /log_id=in/);
});


test("loads site-scoped overview orders, entitlements and wipes from Supabase", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/orders")) return json([
      { id: "order-default", status: "paid", product_type: "vip_10d", amount: "350", created_at: "2026-12-17T10:00:00Z", payload: { siteId: "rusty-lub-online", paidAt: "2026-12-17T10:01:00Z", product: "VIP 10 days", vipStatus: "active" } },
      { id: "order-other", status: "paid", product_type: "vip_10d", amount: "900", created_at: "2026-12-17T10:00:00Z", payload: { siteId: "other-site" } },
      { id: "order-legacy", status: "paid", product_type: "vip_10d", amount: "100", created_at: "2026-12-16T10:00:00Z", payload: {} },
    ]);
    if (parsed.pathname.endsWith("/entitlements")) return json([
      { id: "ent-default", status: "active", expires_at: "2026-12-27T00:00:00Z", payload: { siteId: "rusty-lub-online" } },
      { id: "ent-other", status: "active", expires_at: "2026-12-27T00:00:00Z", payload: { siteId: "other-site" } },
    ]);
    if (parsed.pathname.endsWith("/rust_stats_wipes")) return json([
      { id: "tracking-20261217", kind: "tracking", started_at: "2026-12-17T06:00:00Z", created_at: "2026-12-17T06:00:00Z", metadata: { label: "Tracking", nextWipeAt: "2026-12-24T19:00:00Z" } },
      { id: "map-wipe", kind: "map", started_at: "2026-12-10T19:00:00Z", created_at: "2026-12-10T19:00:00Z", metadata: { nextWipeAt: "2026-12-24T19:00:00Z" } },
      { id: "other-wipe", kind: "map", started_at: "2026-12-16T06:00:00Z", created_at: "2026-12-16T06:00:00Z", metadata: { siteId: "other-site" } },
    ]);
    return json([]);
  });
  const orders = await adapter.listOverviewOrders("rusty-lub-online");
  assert.equal(orders.length, 2);
  assert.equal(orders[0].product, "VIP 10 days");
  assert.equal(orders[0].paidAt, "2026-12-17T10:01:00.000Z");
  assert.equal(orders[1].id, "order-legacy");
  const entitlements = await adapter.listOverviewEntitlements("rusty-lub-online");
  assert.deepEqual(entitlements.map((row) => row.id), ["ent-default"]);
  const wipes = await adapter.listOverviewWipes("rusty-lub-online");
  assert.equal(wipes.length, 1);
  assert.equal(wipes[0].nextWipeAt, "2026-12-24T19:00:00.000Z");
  assert.equal(calls.length, 3);
});

test("builds a live activity snapshot and degrades per source instead of failing", async () => {
  const seen = [];
  const adapter = makeAdapter(async (url) => {
    const { pathname, searchParams } = new URL(url);
    seen.push(pathname.split("/").pop());
    if (pathname.endsWith("/rust_f7_reports")) return new Response("boom", { status: 500 });
    if (pathname.endsWith("/orders")) {
      if (searchParams.get("status")) return json([{ id: "o2" }]);
      return json([{ id: "o1", status: "paid", product_type: "vip", amount: "350", currency: "RUB", created_at: "2026-12-19T06:00:00Z", payload: { product: "VIP 10д" } }]);
    }
    if (pathname.endsWith("/support_conversations")) {
      if (searchParams.get("status")) return json([{ id: "c1", conversation_type: "user" }, { id: "c2", conversation_type: "order" }, { id: "c3", conversation_type: "user" }]);
      return json([{ id: "c1", conversation_type: "user", subject: "Помогите", status: "open", created_at: "2026-12-19T05:00:00Z", last_message_at: "2026-12-19T05:10:00Z" }]);
    }
    if (pathname.endsWith("/support_messages")) return json([{ id: "m1", conversation_id: "c1", message: "  Привет\n  мир ", created_at: "2026-12-19T05:10:00Z" }]);
    if (pathname.endsWith("/cms_site_pages")) return json([{ page_id: "p1", slug: "rules", status: "published", updated_at: "2026-12-19T04:00:00Z", payload: { title: "Правила" } }]);
    if (pathname.endsWith("/app_users")) return json([{ id: "u1", display_name: "Rust Fan", steam_id64: steamId64, created_at: "2026-12-19T03:00:00Z" }]);
    return json([]);
  });
  const snapshot = await adapter.getLiveSnapshot("rusty-lub-online");
  assert.deepEqual(snapshot.degraded, ["reports"]);
  assert.equal(snapshot.counters.supportOpenUser, 2);
  assert.equal(snapshot.counters.supportOpenOrder, 1);
  assert.equal(snapshot.counters.ordersPending, 1);
  assert.equal(snapshot.counters.pagesPublished, 1);
  assert.equal(snapshot.orders[0].product, "VIP 10д");
  assert.equal(snapshot.orders[0].amount, 350);
  assert.equal(snapshot.messages[0].preview, "Привет мир");
  assert.equal(snapshot.pages[0].title, "Правила");
  assert.equal(snapshot.users[0].name, "Rust Fan");
  assert.ok(seen.length >= 10);
});
