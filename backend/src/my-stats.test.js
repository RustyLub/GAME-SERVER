import test from "node:test";
import assert from "node:assert/strict";
import { readPlayerStats } from "./my-stats.js";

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
    orderBy: () => ({ limit: (count) => ({ get: async () => ({
      docs: wipeIds.slice(0, count).map((id) => ({ id, data: () => documents[path + "/" + id] })),
    }) }) }),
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
  assert.deepEqual(result.alltime, { kills: 7, deaths: 3, playtimeSeconds: 7200, resourcesGathered: 0 });
  assert.deepEqual(result.wipes, [{ wipeId: "wipe-new", kind: "global", startedAt: "2026-12-07T19:00:00.000Z", kills: 2, deaths: 1, playtimeSeconds: 0, resourcesGathered: 500 }]);
});

test("a player with no records gets an empty result", async () => {
  const result = await readPlayerStats(fakeDb({}, []), steamId);
  assert.equal(result.alltime, null);
  assert.deepEqual(result.wipes, []);
});
