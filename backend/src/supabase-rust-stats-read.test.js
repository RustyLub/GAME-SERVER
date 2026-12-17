import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseRustStatsReadAdapter } from "./supabase-rust-stats-read.js";

const json = (value) => new Response(JSON.stringify(value), {
  status: 200,
  headers: { "Content-Type": "application/json" },
});
const adapterFor = (fetchImpl) => createSupabaseRustStatsReadAdapter({
  projectUrl: "https://project.supabase.co",
  secretKey: "sb_secret_test",
  fetchImpl,
});

test("reads a player's all-time, current-wipe and per-wipe stats from JSONB", async () => {
  const calls = [];
  const adapter = adapterFor(async (url, options) => {
    calls.push({ url: String(url), options });
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/rust_stats_lifetime")) return json([{
      steam_id64: "76561199180387602",
      last_seen_at: "2026-12-17T00:00:00Z",
      stats: { kills: 12, deaths: 3, playtimeSeconds: 7200 },
    }]);
    if (parsed.pathname.endsWith("/rust_stats_meta")) return json([{ payload: { currentWipeId: "wipe-current" } }]);
    if (parsed.pathname.endsWith("/rust_stats_wipes")) return json([
      { id: "wipe-current", kind: "global", started_at: "2026-12-10T00:00:00Z", metadata: { label: "Global" } },
      { id: "wipe-old", kind: "map", started_at: "2026-11-26T00:00:00Z", metadata: { label: "Old" } },
    ]);
    if (parsed.pathname.endsWith("/rust_stats_players")) return json([
      { wipe_id: "wipe-current", stats: { kills: 4, deaths: 1 } },
      { wipe_id: "wipe-old", stats: { kills: 8, deaths: 2 } },
    ]);
    throw new Error("unexpected request");
  });
  const result = await adapter.readPlayerStats("76561199180387602");
  assert.equal(result.lastSeenAt, "2026-12-17T00:00:00.000Z");
  assert.equal(result.current.wipeId, "wipe-current");
  assert.equal(result.current.kind, "global");
  assert.equal(result.current.kills, 4);
  assert.equal(result.alltime.kills, 12);
  assert.equal(result.wipes.length, 2);
  assert.equal(result.wipes[1].wipeId, "wipe-old");
  assert.equal(calls.every(({ options }) => options.headers.Authorization === "Bearer sb_secret_test"), true);
});

test("returns zero-filled stats for a player not yet tracked by Carbon", async () => {
  const adapter = adapterFor(async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/rust_stats_lifetime")) return json([]);
    if (parsed.pathname.endsWith("/rust_stats_meta")) return json([]);
    if (parsed.pathname.endsWith("/rust_stats_wipes")) return json([]);
    throw new Error("unexpected request");
  });
  const result = await adapter.readPlayerStats("76561199180387602");
  assert.equal(result.alltime.kills, 0);
  assert.equal(result.current.wipeId, null);
  assert.equal(result.wipes.length, 0);
});

test("calculates activity ranks and returns leaderboard rows", async () => {
  const adapter = adapterFor(async (url) => {
    const parsed = new URL(url);
    if (parsed.searchParams.get("steam_id64") === "eq.76561199180387602") {
      return json([{ activity_points: 500, unrewarded_playtime_sec: 1200 }]);
    }
    return json([
      { steam_id64: "76561198000000001", display_name: "First", activity_points: 900 },
      { steam_id64: "76561199180387602", display_name: "Owner", activity_points: 500 },
    ]);
  });
  const result = await adapter.getActivityPoints("76561199180387602");
  assert.equal(result.activityPoints, 500);
  assert.equal(result.unrewardedPlaytimeSec, 1200);
  assert.equal(result.seasonRank, 2);
  assert.equal(result.leaderboard[0].displayName, "First");
});

test("fails closed when the Supabase read API is unavailable", async () => {
  const adapter = adapterFor(async () => new Response("unavailable", { status: 503 }));
  await assert.rejects(adapter.readPlayerStats("76561199180387602"), /supabase_rust_stats_read_failed/);
});

test("uses the exact SQL rank function instead of a truncated PostgREST page", async () => {
  let sent;
  const adapter = adapterFor(async (url, options) => {
    sent = { url: String(url), options };
    return json({ total: 12000, ranks: { kills: 2, resourcesGathered: 4, playtimeSeconds: 8 } });
  });
  const result = await adapter.readPlayerRank("76561199180387602", "wipe-current");
  assert.deepEqual(result, {
    total: 12000,
    ranks: { kills: 2, resourcesGathered: 4, playtimeSeconds: 8 },
  });
  assert.equal(new URL(sent.url).pathname, "/rest/v1/rpc/get_rust_stats_rank");
  assert.deepEqual(JSON.parse(sent.options.body), {
    p_steam_id64: "76561199180387602",
    p_wipe_id: "wipe-current",
  });
});
