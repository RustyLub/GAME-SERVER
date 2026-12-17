// One player's own numbers: the all-time total plus a row for every wipe they played.
import { MAX_KEYS, SUM_KEYS } from "./stat-keys.js";
import { Timestamp } from "firebase-admin/firestore";

const FIELDS = [...SUM_KEYS, ...MAX_KEYS];

function totals(data) {
  return Object.fromEntries(FIELDS.map((field) => [field, Number(data?.[field] || 0)]));
}

// Zero-filled stats served when Firestore cannot be read (quota exhausted).
export function emptyPlayerStats(steamId64) {
  return { steamId64, lastSeenAt: null, current: { wipeId: null, kind: "map", startedAt: null, ...totals(null) }, alltime: totals(null), wipes: [], degraded: true };
}

export async function readPlayerStats(db, steamId64, { wipeLimit = 24 } = {}) {
  const wipesRef = db.collection("rustStatsWipes");
  const [lifetime, wipes] = await Promise.all([
    db.collection("rustStatsPlayers").doc(steamId64).get(),
    wipesRef.where("startedAt", "<=", Timestamp.now()).orderBy("startedAt", "desc").limit(wipeLimit).get(),
  ]);
  const rows = wipes.docs.length
    ? await db.getAll(...wipes.docs.map((wipe) => wipesRef.doc(wipe.id).collection("players").doc(steamId64)))
    : [];
  const currentInfo = wipes.docs[0]?.data() || {};
  const current = {
    wipeId: wipes.docs[0]?.id || null,
    kind: currentInfo.kind || "map",
    startedAt: currentInfo.startedAt?.toDate?.().toISOString() || null,
    ...totals(rows[0]?.exists ? rows[0].data() : null),
  };
  return {
    steamId64,
    lastSeenAt: lifetime.data()?.lastSeenAt?.toDate?.().toISOString() || null,
    current,
    alltime: totals(lifetime.exists ? lifetime.data() : null),
    wipes: wipes.docs.flatMap((wipe, index) => {
      if (!rows[index]?.exists) return [];
      const info = wipe.data();
      return [{
        wipeId: wipe.id,
        kind: info.kind || "map",
        startedAt: info.startedAt?.toDate?.().toISOString() || null,
        ...totals(rows[index].data()),
      }];
    }),
  };
}

// Place among everyone who played the wipe. Count queries avoid reading the whole list.
export async function readPlayerRank(db, steamId64, wipeId) {
  const players = db.collection("rustStatsWipes").doc(wipeId).collection("players");
  const own = await players.doc(steamId64).get();
  if (!own.exists) return { total: 0, ranks: {} };
  const count = async (query) => (await query.count().get()).data().count;
  const keys = ["kills", "resourcesGathered", "playtimeSeconds"];
  const [total, ...above] = await Promise.all([
    count(players),
    ...keys.map((key) => count(players.where(key, ">", Number(own.data()[key] || 0)))),
  ]);
  return { total, ranks: Object.fromEntries(keys.map((key, index) => [key, above[index] + 1])) };
}
