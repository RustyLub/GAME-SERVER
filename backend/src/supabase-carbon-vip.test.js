import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseCarbonVipBridge } from "./supabase-carbon-vip.js";
const json = (value) => new Response(JSON.stringify(value), { status: 200 });
const makeBridge = (fetchImpl, options = {}) => createSupabaseCarbonVipBridge({ projectUrl: "https://project.supabase.co", secretKey: "sb_secret_test", now: () => new Date("2026-12-17T12:00:00.000Z"), fetchImpl, ...options });
test("claims Carbon jobs through the atomic PostgreSQL RPC", async () => {
  const calls = [];
  const bridge = makeBridge(async (url, options) => { calls.push({ url: String(url), options }); return json([{ id: "steam_76561198000000000", type: "grant", leaseToken: "4fa85f64-5717-4562-b3fc-2c963f66afa6" }]); });
  const jobs = await bridge.claimJobs(20);
  assert.equal(jobs.length, 1); assert.match(calls[0].url, /rpc\/carbon_claim_jobs$/);
  assert.equal(calls[0].options.headers.Authorization, "Bearer sb_secret_test");
  assert.deepEqual(JSON.parse(calls[0].options.body), { p_limit: 20, p_lease_ms: 60000, p_duration_ms: 864000000, p_now: "2026-12-17T12:00:00.000Z" });
});
test("records heartbeat and checks online state using PostgreSQL", async () => {
  const calls = []; const bridge = makeBridge(async (url, options) => { calls.push({ url: String(url), options }); return json(true); });
  await bridge.recordHeartbeat(); assert.equal(await bridge.isOnline(), true);
  assert.match(calls[0].url, /rpc\/carbon_record_heartbeat$/); assert.match(calls[1].url, /rpc\/carbon_is_online$/);
});
test("acknowledges Carbon jobs with lease token and bounded error message", async () => {
  let body; const bridge = makeBridge(async (_url, options) => { body = JSON.parse(options.body); return json({ ok: true, status: "retry_pending" }); });
  const result = await bridge.acknowledgeJob({ id: "steam_76561198000000000", type: "expire", leaseToken: "4fa85f64-5717-4562-b3fc-2c963f66afa6", success: false, message: "x".repeat(700) });
  assert.deepEqual(result, { ok: true, status: "retry_pending" }); assert.equal(body.p_message.length, 500);
});
test("lists active VIPs and reads notification metadata", async () => {
  const bridge = makeBridge(async (url) => {
    if (String(url).endsWith("/rpc/carbon_list_active")) return json([{ steamId64: "76561198000000000", permanent: true }]);
    if (String(url).endsWith("/rpc/carbon_get_entitlement")) return json({ id: "steam_76561198000000000", status: "active", steamId64: "76561198000000000", payload: { actionId: "grant-1", actionType: "grant" } });
    if (String(url).endsWith("/rpc/carbon_mark_discord_notified")) return json(true);
    throw new Error("Unexpected RPC " + url);
  });
  assert.equal((await bridge.listActive())[0].permanent, true);
  assert.equal((await bridge.getEntitlement("steam_76561198000000000")).actionId, "grant-1");
  assert.equal(await bridge.markDiscordNotified("steam_76561198000000000", "grant-1"), true);
});
test("fails closed on invalid configuration and RPC errors", async () => {
  assert.throws(() => createSupabaseCarbonVipBridge({ projectUrl: "", secretKey: "" }), /not configured/);
  const bridge = makeBridge(async () => new Response("failed", { status: 503 }));
  await assert.rejects(bridge.claimJobs(), /supabase_carbon_vip_rpc_failed/);
});
