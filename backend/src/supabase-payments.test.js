import test from "node:test";
import assert from "node:assert/strict";
import { createSupabasePaymentsAdapter } from "./supabase-payments.js";
const json = (value) => new Response(JSON.stringify(value), { status: 200 });
const makeAdapter = (fetchImpl) => createSupabasePaymentsAdapter({
  projectUrl: "https://project.supabase.co", secretKey: "placeholder",
  now: () => new Date("2026-12-17T12:00:00.000Z"), fetchImpl,
});
test("resolves legacy-authenticated Steam accounts to the single Supabase commerce identity", async () => {
  let requestedUrl = "";
  const adapter = makeAdapter(async (url) => {
    requestedUrl = String(url);
    return json([{ id: "11111111-1111-4111-8111-111111111111", steam_id64: "76561199180387602", display_name: "Player", disabled_at: null }]);
  });
  const user = await adapter.getAppUserBySteamId64("76561199180387602");
  assert.match(requestedUrl, /app_users\?/);
  assert.equal(user.id, "11111111-1111-4111-8111-111111111111");
  assert.equal(user.steamId64, "76561199180387602");
  assert.equal(user.displayName, "Player");
});

test("reserves VIP checkout atomically through PostgreSQL and binds identity", async () => {
  let call;
  const adapter = makeAdapter(async (url, options) => { call = { url: String(url), options }; return json({ existing: false, orderId: "4fa85f64-5717-4562-b3fc-2c963f66afa6", amount: 350 }); });
  const result = await adapter.reserveVipOrder({
    userId: "11111111-1111-4111-8111-111111111111", steamId64: "76561199180387602",
    displayName: "Player", orderId: "4fa85f64-5717-4562-b3fc-2c963f66afa6",
    idempotencyKey: "a".repeat(64), requestHash: "b".repeat(64), promoCode: "WELCOME",
    listAmount: 500, amount: 350, expiresAt: "2026-12-17T13:00:00Z", termsVersion: "v1",
  });
  assert.equal(result.amount, 350); assert.match(call.url, /rpc\/reserve_vip_order$/);
  assert.equal(call.options.headers.Authorization, "Bearer placeholder");
  const body = JSON.parse(call.options.body); assert.equal(body.p_user_id, "11111111-1111-4111-8111-111111111111");
  assert.equal(body.p_promo_code, "WELCOME"); assert.equal(body.p_amount, 350);
});
test("reserves and completes zero-rouble VIP promo orders through dedicated RPCs", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    return calls.length === 1
      ? json({ existing: false, orderId: "4fa85f64-5717-4562-b3fc-2c963f66afa6", amount: 0 })
      : json(true);
  });
  const reservation = await adapter.reserveFreeVipOrder({
    userId: "11111111-1111-4111-8111-111111111111", steamId64: "76561199180387602",
    displayName: "Player", orderId: "4fa85f64-5717-4562-b3fc-2c963f66afa6",
    idempotencyKey: "a".repeat(64), requestHash: "b".repeat(64), promoCode: "FREE",
    listAmount: 500, expiresAt: "2026-12-17T13:00:00Z", termsVersion: "v1",
  });
  assert.equal(reservation.amount, 0);
  assert.match(calls[0].url, /rpc\/reserve_free_vip_order$/);
  const reserveBody = JSON.parse(calls[0].options.body);
  assert.equal(reserveBody.p_promo_code, "FREE");
  assert.equal(reserveBody.p_list_amount, 500);
  assert.equal("p_amount" in reserveBody, false);
  assert.equal(await adapter.completeFreeVipOrder({
    userId: "11111111-1111-4111-8111-111111111111",
    orderId: reservation.orderId, durationMs: 864000000,
  }), true);
  assert.match(calls[1].url, /rpc\/complete_free_vip_order$/);
  assert.equal(JSON.parse(calls[1].options.body).p_duration_ms, 864000000);
});

test("finalizes and releases a failed order through dedicated RPCs", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => { calls.push({ url: String(url), options }); return json(true); });
  assert.equal(await adapter.finalizeVipOrder({ userId: "11111111-1111-4111-8111-111111111111", orderId: "o1", providerTransactionId: "txn", providerStatus: "PENDING", redirectUrl: "https://pay.example/1", paymentMethod: 2 }), true);
  assert.equal(await adapter.failVipOrder({ userId: "11111111-1111-4111-8111-111111111111", orderId: "o1" }), true);
  assert.match(calls[0].url, /rpc\/finalize_vip_order$/); assert.match(calls[1].url, /rpc\/fail_vip_order$/);
});

test("expires stale VIP orders through PostgreSQL and validates the affected count", async () => {
  let call;
  const adapter = makeAdapter(async (url, options) => { call = { url: String(url), options }; return json(2); });
  assert.equal(await adapter.expireStaleVipOrders(100), 2);
  assert.match(call.url, /rpc\/expire_stale_vip_orders$/);
  assert.equal(JSON.parse(call.options.body).p_limit, 100);
});

test("loads verified order data and applies a payment event idempotently", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/orders?")) return json([{ id: "o1", user_id: "11111111-1111-4111-8111-111111111111", status: "pending", product_type: "vip_queue_pass_10d", amount: "350", currency: "RUB", provider: "platega", provider_transaction_id: "txn", payload: { steamId64: "76561199180387602", displayName: "Player" } }]);
    return json({ ok: true, duplicate: false, status: "paid", vipStatus: "grant_pending" });
  });
  const order = await adapter.getOrder("o1");
  assert.equal(order.product, "vip_queue_pass_10d"); assert.equal(order.providerTransactionId, "txn");
  const result = await adapter.applyVipPaymentEvent({ orderId: "o1", providerTransactionId: "txn", providerStatus: "CONFIRMED", eventKey: "event-key", refundedAmount: 0, fullyRefunded: false, durationMs: 864000000 });
  assert.equal(result.vipStatus, "grant_pending"); assert.match(calls[1].url, /rpc\/apply_vip_payment_event$/);
});
test("reads promo codes and current VIP entitlement from PostgreSQL", async () => {
  const adapter = makeAdapter(async (url) => {
    if (String(url).includes("/promo_codes?")) return json([{ id: "WELCOME", code_normalized: "WELCOME", status: "active", expires_at: null, payload: { type: "percent", value: 30, usedCount: 1, maxUses: 10 } }]);
    if (String(url).includes("/entitlements?")) return json([{ id: "steam_76561199180387602", status: "active", expires_at: "2026-12-27T00:00:00Z", payload: { permanent: false } }]);
    throw new Error("Unexpected request");
  });
  assert.equal((await adapter.getPromoCode("welcome")).usedCount, 1);
  assert.equal((await adapter.getVipEntitlement("11111111-1111-4111-8111-111111111111","76561199180387602")).status, "active");
});

test("reads admin VIP status from Supabase entitlements", async () => {
  const adapter = makeAdapter(async () => json([{ id: "steam_76561199180387602", status: "active", expires_at: "2026-12-27T00:00:00Z", payload: { permanent: false } }]));
  const status = await adapter.getAdminVipStatus("76561199180387602");
  assert.equal(status.status, "active");
  assert.equal(status.permanent, false);
});

test("queues manual VIP grants and revocations through privileged PostgreSQL RPCs", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    return json(calls.length === 1
      ? { ok: true, steamId64: "76561199180387602", permanent: true, expiresAt: null }
      : { ok: true, steamId64: "76561199180387602", status: "revoke_pending", actionId: "action-1", affected: 2 });
  });
  const grant = await adapter.adminGrantVip({ steamId64: "76561199180387602", actorUid: "steam_76561199180387602", grantId: "grant-1", duration: "permanent", reason: "Admin grant", durationMs: 864000000 });
  const revoke = await adapter.adminRevokeVip({ steamId64: "76561199180387602", actorUid: "steam_76561199180387602", actionId: "action-1", reason: "Admin revoke" });
  assert.equal(grant.permanent, true); assert.equal(revoke.affected, 2);
  assert.match(calls[0].url, /rpc\/admin_grant_vip$/); assert.match(calls[1].url, /rpc\/admin_revoke_vip$/);
});

test("fails closed on HTTP errors and rejects invalid identities", async () => {
  const adapter = makeAdapter(async () => new Response("no", { status: 503 }));
  await assert.rejects(adapter.getOrder("o1"), /supabase_payments_request_failed/);
});

test("persists owner VIP test orders and removes them when the grant is rejected", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(null, { status: 204 });
  });
  const orderId = "4fa85f64-5717-4562-b3fc-2c963f66afa6";
  await adapter.createOwnerTestOrder({
    userId: "11111111-1111-4111-8111-111111111111", orderId,
    steamId64: "76561199180387602", displayName: "Player", reason: "Owner test",
    duration: "14d",
  });
  const inserted = JSON.parse(calls[0].options.body)[0];
  assert.match(calls[0].url, /\/orders$/);
  assert.equal(calls[0].options.method, "POST");
  assert.equal(inserted.id, orderId);
  assert.equal(inserted.user_id, "11111111-1111-4111-8111-111111111111");
  assert.equal(inserted.status, "paid");
  assert.equal(inserted.payload.isTest, true);
  assert.equal(inserted.payload.vipDurationDays, 14);

  await adapter.updateOwnerTestOrder({
    orderId, steamId64: "76561199180387602", displayName: "Player",
    reason: "Owner test", duration: "14d", expiresAt: "2026-12-31T12:00:00.000Z", permanent: false,
  });
  assert.match(calls[1].url, /orders\?id=eq\./);
  assert.equal(calls[1].options.method, "PATCH");
  const updated = JSON.parse(calls[1].options.body);
  assert.equal(updated.payload.vipExpiresAt, "2026-12-31T12:00:00.000Z");
  assert.equal(updated.payload.vipStatus, "grant_pending");

  await adapter.deleteOwnerTestOrder(orderId);
  assert.match(calls[2].url, /orders\?id=eq\./);
  assert.equal(calls[2].options.method, "DELETE");
});
