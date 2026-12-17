import test from "node:test";
import assert from "node:assert/strict";
import { readPlayerStats } from "./my-stats.js";
import { cleanPlayerStats, SUM_KEYS, MAX_KEYS } from "./stat-keys.js";

const steamId = "76561198000000000";

// Minimal in-memory stand-in for the Firestore calls used by readPlayerStats.
function fakeDb(documents, wipeIds) {
  const snapshot = (path) => ({ exists: path in documents, data: () => documents[path] });
  const ref = (path) => ({
    get: async () => snapshot(path),
    collection: (name) => collection(path + "/" + name),
    path,
  });
  const collection = (path) => ({
    doc: (id) => ref(path + "/" + id),
    where: () => ({ orderBy: () => ({ limit: (count) => ({ get: async () => ({
      docs: wipeIds.slice(0, count).map((id) => ({ id, data: () => documents[path + "/" + id] })),
    }) }) }) }),
  });
  return { collection, getAll: async (...refs) => refs.map((item) => snapshot(item.path)) };
}

test("returns the all-time total and only the wipes the player took part in", async () => {
  const startedAt = { toDate: () => new Date("2026-12-07T19:00:00Z") };
  const db = fakeDb({
    ["rustStatsPlayers/" + steamId]: { kills: 7, deaths: 3, playtimeSeconds: 7200 },
    "rustStatsWipes/wipe-new": { kind: "global", startedAt },
    "rustStatsWipes/wipe-old": { kind: "map", startedAt },
    ["rustStatsWipes/wipe-new/players/" + steamId]: { kills: 2, deaths: 1, resourcesGathered: 500 },
  }, ["wipe-new", "wipe-old"]);
  const result = await readPlayerStats(db, steamId);
  assert.equal(result.alltime.kills, 7);
  assert.equal(result.alltime.playtimeSeconds, 7200);
  assert.equal(result.alltime.resourcesGathered, 0);
  assert.equal(result.wipes.length, 1);
  assert.equal(result.wipes[0].wipeId, "wipe-new");
  assert.equal(result.wipes[0].kind, "global");
  assert.equal(result.wipes[0].kills, 2);
  assert.equal(result.wipes[0].headshots, 0);
});

test("keeps only known positive counters from the plugin", () => {
  assert.deepEqual(
    cleanPlayerStats({ add: { kills: 2, wood: -5, hack: 9, stones: 1.5 }, max: { longestKill: 46, kills: 1 } }),
    { add: { kills: 2 }, max: { longestKill: 46 } },
  );
});

test("accepts every declared Rusty.Lub player-stat counter", () => {
  const add = Object.fromEntries(SUM_KEYS.map((key) => [key, 1]));
  const max = Object.fromEntries(MAX_KEYS.map((key) => [key, 10]));
  const cleaned = cleanPlayerStats({ add, max });
  assert.deepEqual(Object.keys(cleaned.add).sort(), [...SUM_KEYS].sort());
  assert.deepEqual(Object.keys(cleaned.max).sort(), [...MAX_KEYS].sort());
});

test("a player with no records gets zero-filled current and all-time statistics", async () => {
  const result = await readPlayerStats(fakeDb({}, []), steamId);
  assert.equal(result.steamId64, steamId);
  assert.equal(result.lastSeenAt, null);
  assert.equal(result.current.wipeId, null);
  assert.equal(result.current.kills, 0);
  assert.equal(result.current.playtimeSeconds, 0);
  assert.equal(result.alltime.kills, 0);
  assert.equal(result.alltime.playtimeSeconds, 0);
  assert.deepEqual(result.wipes, []);
});

test("a player who has not played the latest wipe receives zero current-wipe stats", async () => {
  const startedAt = { toDate: () => new Date("2026-12-17T00:00:00Z") };
  const result = await readPlayerStats(fakeDb({
    "rustStatsWipes/wipe-new": { kind: "global", startedAt },
    "rustStatsWipes/wipe-old": { kind: "map", startedAt },
    ["rustStatsWipes/wipe-old/players/" + steamId]: { kills: 4 },
  }, ["wipe-new", "wipe-old"]), steamId);
  assert.equal(result.current.wipeId, "wipe-new");
  assert.equal(result.current.kills, 0);
  assert.equal(result.wipes.length, 1);
  assert.equal(result.wipes[0].wipeId, "wipe-old");
});
