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

  await adapter.deletePromoCode("NEWCODE");
  assert.equal(calls.at(-1).options.method, "DELETE");
});
