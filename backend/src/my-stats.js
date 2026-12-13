// One player's own numbers: the all-time total plus a row for every wipe they played.
const FIELDS = ["kills", "deaths", "playtimeSeconds", "resourcesGathered"];

function totals(data) {
  return Object.fromEntries(FIELDS.map((field) => [field, Number(data?.[field] || 0)]));
}

export async function readPlayerStats(db, steamId64, { wipeLimit = 24 } = {}) {
  const wipesRef = db.collection("rustStatsWipes");
  const [lifetime, wipes] = await Promise.all([
    db.collection("rustStatsPlayers").doc(steamId64).get(),
    wipesRef.orderBy("startedAt", "desc").limit(wipeLimit).get(),
  ]);
  const rows = wipes.docs.length
    ? await db.getAll(...wipes.docs.map((wipe) => wipesRef.doc(wipe.id).collection("players").doc(steamId64)))
    : [];
  return {
    steamId64,
    alltime: lifetime.exists ? totals(lifetime.data()) : null,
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
