import { MAX_KEYS, SUM_KEYS } from "./stat-keys.js";

const STAT_FIELDS = [...SUM_KEYS, ...MAX_KEYS];

function totals(value) {
  const stats = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(STAT_FIELDS.map((key) => [key, Math.max(0, Number(stats[key]) || 0)]));
}

function iso(value) {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function createSupabaseRustStatsReadAdapter({ projectUrl, secretKey, fetchImpl = fetch }) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !secretKey) {
    throw new Error("Supabase Rust stats read adapter is not configured");
  }

  async function request(path, options = {}) {
    let response;
    try {
      response = await fetchImpl(baseUrl + "/rest/v1/" + path, {
        ...options,
        headers: {
          apikey: secretKey,
          Authorization: "Bearer " + secretKey,
          Accept: "application/json",
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {}),
        },
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
    } catch {
      throw new Error("supabase_rust_stats_unavailable");
    }
    if (!response.ok) throw new Error("supabase_rust_stats_read_failed");
    const body = await response.text();
    return body ? JSON.parse(body) : [];
  }

  async function readPlayerStats(steamId64, { wipeLimit = 24 } = {}) {
    const id = encodeURIComponent(steamId64);
    const [lifetimeRows, metaRows, wipeRows] = await Promise.all([
      request("rust_stats_lifetime?select=steam_id64,display_name,last_seen_at,stats,activity_points,unrewarded_playtime_sec&steam_id64=eq." + id + "&limit=1"),
      request("rust_stats_meta?select=payload&id=eq.current&limit=1"),
      request("rust_stats_wipes?select=id,kind,started_at,metadata&order=started_at.desc&limit=" + Math.max(1, Math.min(31, Number(wipeLimit) || 24))),
    ]);
    const lifetime = lifetimeRows[0] || {};
    const wipes = Array.isArray(wipeRows) ? wipeRows : [];
    const currentWipeId = metaRows[0]?.payload?.currentWipeId || wipes[0]?.id || null;
    const playerWipeIds = wipes.map((wipe) => wipe.id).filter((value) => typeof value === "string");
    const wipePlayers = playerWipeIds.length
      ? await request("rust_stats_players?select=wipe_id,stats&steam_id64=eq." + id + "&wipe_id=in.(" +
          playerWipeIds.map((value) => encodeURIComponent(value)).join(",") + ")")
      : [];
    const playerByWipe = new Map((wipePlayers || []).map((row) => [row.wipe_id, row]));
    const currentInfo = wipes.find((wipe) => wipe.id === currentWipeId) || null;
    const currentStats = playerByWipe.get(currentWipeId)?.stats || {};
    return {
      steamId64,
      lastSeenAt: iso(lifetime.last_seen_at),
      current: {
        wipeId: currentWipeId,
        kind: currentInfo?.kind || "map",
        startedAt: iso(currentInfo?.started_at),
        ...totals(currentStats),
      },
      alltime: totals(lifetime.stats),
      wipes: wipes.flatMap((wipe) => {
        const row = playerByWipe.get(wipe.id);
        if (!row) return [];
        return [{
          wipeId: wipe.id,
          kind: wipe.kind || "map",
          startedAt: iso(wipe.started_at),
          ...totals(row.stats),
        }];
      }),
    };
  }

  async function readPlayerRank(steamId64, wipeId) {
    const rows = await request("rpc/get_rust_stats_rank", {
      method: "POST",
      body: JSON.stringify({ p_steam_id64: steamId64, p_wipe_id: wipeId }),
    });
    const result = Array.isArray(rows) ? rows[0] : rows;
    return {
      total: Math.max(0, Number(result?.total) || 0),
      ranks: result?.ranks && typeof result.ranks === "object" ? result.ranks : {},
    };
  }

  async function listWipes({ limit = 30 } = {}) {
    const [metaRows, rows] = await Promise.all([
      request("rust_stats_meta?select=payload&id=eq.current&limit=1"),
      request("rust_stats_wipes?select=id,kind,started_at,metadata&order=started_at.desc&limit=" + Math.max(1, Math.min(31, Number(limit) + 1))),
    ]);
    const currentWipeId = metaRows[0]?.payload?.currentWipeId || null;
    return {
      wipes: (rows || []).filter((row) => row.id !== currentWipeId).slice(0, limit).map((row) => ({
        wipeId: row.id,
        kind: row.kind || "map",
        label: String(row.metadata?.label || row.id).slice(0, 64),
        startedAt: iso(row.started_at),
      })),
    };
  }

  async function getActivityPoints(steamId64, { limit = 20 } = {}) {
    const [ownRows, topRows] = await Promise.all([
      request("rust_stats_lifetime?select=activity_points,unrewarded_playtime_sec&steam_id64=eq." + encodeURIComponent(steamId64) + "&limit=1"),
      request("rust_stats_lifetime?select=steam_id64,display_name,activity_points&order=activity_points.desc&limit=" + Math.max(1, Math.min(100, Number(limit) || 20))),
    ]);
    const own = ownRows[0] || {};
    const rank = (topRows || []).findIndex((row) => row.steam_id64 === steamId64);
    return {
      activityPoints: Math.max(0, Number(own.activity_points) || 0),
      unrewardedPlaytimeSec: Math.max(0, Number(own.unrewarded_playtime_sec) || 0),
      seasonRank: rank < 0 ? null : rank + 1,
      leaderboard: (topRows || []).map((row) => ({
        steamId64: row.steam_id64,
        displayName: row.display_name || ("Игрок " + String(row.steam_id64).slice(-4)),
        activityPoints: Math.max(0, Number(row.activity_points) || 0),
      })),
    };
  }

  async function listLeaderboard({ limit = 20 } = {}) {
    const rows = await request("rust_stats_lifetime?select=steam_id64,display_name,activity_points&order=activity_points.desc&limit=" + Math.max(1, Math.min(100, Number(limit) || 20)));
    return (rows || []).map((row) => ({
      steamId64: row.steam_id64,
      displayName: row.display_name || ("Игрок " + String(row.steam_id64).slice(-4)),
      activityPoints: Math.max(0, Number(row.activity_points) || 0),
    }));
  }

  return { readPlayerStats, readPlayerRank, listWipes, getActivityPoints, listLeaderboard };
}

export const supabaseRustStatsReadInternals = { totals, iso };
