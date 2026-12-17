import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseRustStatsAdapter } from "./supabase-rust-stats.js";

const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { "Content-Type": "application/json" },
});
const makeAdapter = (fetchImpl) => createSupabaseRustStatsAdapter({
  projectUrl: "https://project.supabase.co",
  secretKey: "sb_secret_test",
  fetchImpl,
});

test("sends Carbon events to the transactional Supabase RPC using the server secret", async () => {
  let request;
  const adapter = makeAdapter(async (url, options) => {
    request = { url: String(url), options };
    return jsonResponse({ ok: true, duplicate: false, wipeId: "wipe-2026-12" });
  });
  const payload = { players: [{ playerId: "76561199180387602", add: { kills: 2 }, max: {} }] };
  const result = await adapter.ingestEvent({
    eventKey: "a".repeat(64),
    eventType: "stats_batch",
    payload,
    pointsSettings: { enabled: true, baseRate: 100, multiplier: 1.5 },
  });
  assert.equal(result.wipeId, "wipe-2026-12");
  assert.equal(request.url, "https://project.supabase.co/rest/v1/rpc/ingest_rust_stats_event");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.apikey, "sb_secret_test");
  assert.equal(request.options.headers.Authorization, "Bearer sb_secret_test");
  assert.deepEqual(JSON.parse(request.options.body), {
    p_event_key: "a".repeat(64),
    p_event_type: "stats_batch",
    p_payload: payload,
    p_points_settings: { enabled: true, baseRate: 100, multiplier: 1.5 },
  });
});

test("sends a prepared wipe event through the transactional Supabase RPC", async () => {
  let sent;
  const adapter = makeAdapter(async (url, options) => {
    sent = { url: String(url), options };
    return jsonResponse({ ok: true, duplicate: false, prepared: true, wipeId: "wipe-20261217" });
  });
  const payload = {
    wipeId: "wipe-20261217",
    wipeKind: "map",
    startsAt: "2026-12-17T16:00:00Z",
    label: "2026-12-17 19:00 MSK",
  };
  const result = await adapter.ingestEvent({
    eventKey: "e".repeat(64),
    eventType: "wipe_prepare",
    payload,
  });
  assert.equal(result.prepared, true);
  assert.equal(new URL(sent.url).pathname, "/rest/v1/rpc/ingest_rust_stats_event");
  assert.deepEqual(JSON.parse(sent.options.body), {
    p_event_key: "e".repeat(64),
    p_event_type: "wipe_prepare",
    p_payload: payload,
    p_points_settings: {},
  });
});

test("rejects invalid event identifiers and event types before making a request", async () => {
  let calls = 0;
  const adapter = makeAdapter(async () => { calls += 1; return jsonResponse({ ok: true }); });
  await assert.rejects(adapter.ingestEvent({ eventKey: "bad", eventType: "stats_batch", payload: {} }), /invalid_rust_stats_event/);
  await assert.rejects(adapter.ingestEvent({ eventKey: "a".repeat(64), eventType: "unknown", payload: {} }), /invalid_rust_stats_event/);
  assert.equal(calls, 0);
});

test("fails closed when the Supabase RPC rejects an event", async () => {
  const adapter = makeAdapter(async () => jsonResponse({ message: "database error" }, 400));
  await assert.rejects(adapter.ingestEvent({
    eventKey: "b".repeat(64), eventType: "player_death", payload: {},
  }), /supabase_rust_stats_write_failed/);
});

test("does not expose network or database response details to the caller", async () => {
  const network = makeAdapter(async () => { throw new Error("secret network details"); });
  await assert.rejects(network.ingestEvent({
    eventKey: "c".repeat(64), eventType: "player_death", payload: {},
  }), /^Error: supabase_rust_stats_unavailable$/);
  const database = makeAdapter(async () => jsonResponse({ error: "internal SQL detail" }, 500));
  await assert.rejects(database.ingestEvent({
    eventKey: "d".repeat(64), eventType: "player_death", payload: {},
  }), /^Error: supabase_rust_stats_write_failed$/);
});
