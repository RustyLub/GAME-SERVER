import { MAX_KEYS, SUM_KEYS } from "./stat-keys.js";
import crypto from "node:crypto";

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

  async function requestPaged(path, { pageSize = 1000, maxRows = 20000 } = {}) {
    const result = [];
    for (let offset = 0; offset < maxRows; offset += pageSize) {
      const page = await request(path, { headers: { Range: offset + "-" + (offset + pageSize - 1) } });
      if (!Array.isArray(page)) throw new Error("supabase_rust_stats_read_failed");
      result.push(...page);
      if (page.length < pageSize) break;
    }
    return result;
  }

  async function readPlayerStats(steamId64, { wipeLimit = 24 } = {}) {
    const id = encodeURIComponent(steamId64);
    const visibleAt = encodeURIComponent(new Date().toISOString());
    const [lifetimeRows, metaRows, wipeRows] = await Promise.all([
      request("rust_stats_lifetime?select=steam_id64,display_name,last_seen_at,stats,activity_points,unrewarded_playtime_sec&steam_id64=eq." + id + "&limit=1"),
      request("rust_stats_meta?select=payload&id=eq.current&limit=1"),
      request("rust_stats_wipes?select=id,kind,started_at,metadata&started_at=lte." + visibleAt + "&order=started_at.desc&limit=" + Math.max(1, Math.min(31, Number(wipeLimit) || 24))),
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
    const visibleAt = encodeURIComponent(new Date().toISOString());
    const [metaRows, rows] = await Promise.all([
      request("rust_stats_meta?select=payload&id=eq.current&limit=1"),
      request("rust_stats_wipes?select=id,kind,started_at,metadata&started_at=lte." + visibleAt + "&order=started_at.desc&limit=" + Math.max(1, Math.min(31, Number(limit) + 1))),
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

  async function getWipeMeta() {
    const rows = await request("rust_stats_meta?select=payload&id=eq.current&limit=1");
    return rows?.[0]?.payload && typeof rows[0].payload === "object" ? rows[0].payload : {};
  }

  async function listWipeRecords({ limit = 100 } = {}) {
    const visibleAt = encodeURIComponent(new Date().toISOString());
    const [meta, rows] = await Promise.all([
      getWipeMeta(),
      request("rust_stats_wipes?select=id,kind,started_at,metadata&started_at=lte." + visibleAt + "&order=started_at.desc&limit=" + Math.max(1, Math.min(200, Number(limit) || 100))),
    ]);
    const currentWipeId = meta.currentWipeId || null;
    return {
      currentWipeId,
      wipes: (rows || []).map((row) => ({
        wipeId: row.id,
        kind: row.kind || "map",
        label: String(row.metadata?.label || row.id).slice(0, 120),
        startedAt: iso(row.started_at),
        isCurrent: row.id === currentWipeId,
      })),
    };
  }

  async function updateWipe(wipeId, updates = {}) {
    const rows = await request("rust_stats_wipes?select=id,kind,started_at,metadata&id=eq." + encodeURIComponent(wipeId) + "&limit=1");
    const row = rows?.[0];
    if (!row) return null;
    const metadata = { ...(row.metadata || {}) };
    if (updates.label !== undefined) metadata.label = String(updates.label).slice(0, 120);
    const body = { metadata };
    if (updates.kind !== undefined) body.kind = updates.kind;
    await request("rust_stats_wipes?id=eq." + encodeURIComponent(wipeId), {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(body),
    });
    return { wipeId: row.id, kind: body.kind || row.kind, label: metadata.label || row.id, startedAt: iso(row.started_at) };
  }

  async function deleteWipe(wipeId) {
    const players = await requestPaged("rust_stats_players?select=steam_id64&wipe_id=eq." + encodeURIComponent(wipeId), { pageSize: 1000, maxRows: 20000 });
    await request("rust_stats_players?wipe_id=eq." + encodeURIComponent(wipeId), {
      method: "DELETE", headers: { Prefer: "return=minimal" },
    });
    await request("rust_stats_wipes?id=eq." + encodeURIComponent(wipeId), {
      method: "DELETE", headers: { Prefer: "return=minimal" },
    });
    return { playerRecordsDeleted: players.length };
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

  async function adjustActivityPoints({ steamId64, amount, reason, actorUid, siteId = null }) {
    if (typeof steamId64 !== "string" || !/^7656119[0-9]{10}$/.test(steamId64) ||
        !Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > 1000000 ||
        typeof reason !== "string" || reason.trim().length < 3 ||
        typeof actorUid !== "string" || !/^steam_[0-9]{17}$/.test(actorUid)) {
      throw new Error("invalid_activity_points_adjustment");
    }
    const result = await request("rpc/admin_adjust_activity_points", {
      method: "POST",
      body: JSON.stringify({
        p_steam_id64: steamId64,
        p_amount: amount,
        p_reason: reason.trim(),
        p_actor_uid: actorUid,
        p_site_id: siteId,
      }),
    });
    if (result?.ok !== true) throw new Error(result?.error || "activity_points_adjustment_failed");
    return { activityPoints: Math.max(0, Number(result.activityPoints) || 0) };
  }

  async function resetActivityPoints({ actorUid, siteId = null }) {
    if (typeof actorUid !== "string" || !/^steam_[0-9]{17}$/.test(actorUid)) {
      throw new Error("invalid_activity_points_actor");
    }
    const result = await request("rpc/admin_reset_activity_points", {
      method: "POST",
      body: JSON.stringify({ p_actor_uid: actorUid, p_site_id: siteId }),
    });
    if (result?.ok !== true) throw new Error(result?.error || "activity_points_reset_failed");
    return {
      players: Math.max(0, Number(result.players) || 0),
      wipeRows: Math.max(0, Number(result.wipeRows) || 0),
    };
  }

  async function getPublicStatsConsent(steamId64) {
    const rows = await request("public_stats_consents?select=enabled,payload&legacy_user_uid=eq." +
      encodeURIComponent("steam_" + steamId64) + "&limit=1");
    const payload = rows[0]?.payload && typeof rows[0].payload === "object" ? rows[0].payload : {};
    return {
      enabled: rows[0]?.enabled === true,
      dataCategories: Array.isArray(payload.dataCategories) ? payload.dataCategories : [],
      documentVersion: payload.documentVersion || null,
      publicId: payload.publicId || null,
    };
  }

  async function savePublicStatsConsent(consent, action) {
    const legacyUid = "steam_" + consent.steamId64;
    const now = new Date().toISOString();
    const payload = {
      userId: consent.userId || null,
      steamId64: consent.steamId64,
      dataCategories: consent.dataCategories,
      documentVersion: consent.documentVersion,
      documentHash: consent.documentHash,
      conditions: consent.conditions,
      publicId: consent.publicId,
      ...(consent.enabled ? { grantedAt: now, revokedAt: null } : { revokedAt: now }),
      updatedAt: now,
      source: "account-public-stats-control",
    };
    await request("public_stats_consents?on_conflict=legacy_user_uid", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ legacy_user_uid: legacyUid, enabled: consent.enabled, payload, updated_at: now }),
    });
    await request("public_stats_consent_events", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: crypto.randomUUID(),
        legacy_user_uid: legacyUid,
        payload: { action, steamId64: consent.steamId64, dataCategories: consent.dataCategories,
          documentVersion: consent.documentVersion, documentHash: consent.documentHash,
          conditions: consent.conditions, source: "account-public-stats-control" },
      }),
    });
  }

  async function getPublicPlayerStats({ scope = "current", wipeId = null, sort = "kills", limit = 50 } = {}) {
    const metaRows = scope === "alltime" ? [] : await request("rust_stats_meta?select=payload&id=eq.current&limit=1");
    const selectedWipeId = scope === "alltime" ? null : (wipeId || metaRows[0]?.payload?.currentWipeId || null);
    const empty = { scope, wipeId: selectedWipeId, consentRequired: true, consentVersion: "public-stats-2026-12-15-v4", players: [] };
    if (scope !== "alltime" && !selectedWipeId) return empty;
    const consentRows = await requestPaged("public_stats_consents?select=legacy_user_uid,payload&enabled=eq.true&order=legacy_user_uid.asc");
    const consentById = new Map();
    for (const row of consentRows || []) {
      const steamId64 = row.payload?.steamId64 ||
        (/^steam_(7656119[0-9]{10})$/.exec(row.legacy_user_uid || "") || [])[1];
      const categories = row.payload?.dataCategories;
      if (steamId64 && Array.isArray(categories) && categories.length) consentById.set(steamId64, new Set(categories));
    }
    const ids = [...consentById.keys()];
    if (!ids.length) return empty;
    const table = scope === "alltime" ? "rust_stats_lifetime" : "rust_stats_players";
    const rowGroups = [];
    for (let offset = 0; offset < ids.length; offset += 200) {
      const chunk = ids.slice(offset, offset + 200);
      const query = table + "?select=steam_id64,display_name,stats" +
        (scope === "alltime" ? "" : "&wipe_id=eq." + encodeURIComponent(selectedWipeId)) +
        "&steam_id64=in.(" + chunk.map((id) => encodeURIComponent(id)).join(",") + ")&limit=1000";
      rowGroups.push(request(query));
    }
    const rows = (await Promise.all(rowGroups)).flat();
    const players = (rows || []).flatMap((row) => {
      const categories = consentById.get(row.steam_id64);
      if (!categories) return [];
      const data = row.stats && typeof row.stats === "object" ? row.stats : {};
      const kills = Number(data.kills || 0);
      const deaths = Number(data.deaths || 0);
      const name = String(row.display_name || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0,64);
      return [{
        ...(categories.has("steamProfileLink") ? { steamId64: row.steam_id64 } : {}),
        displayName: categories.has("displayName") ? (name || "Unknown player") : "__anonymous__",
        kills: categories.has("kills") ? kills : null,
        deaths: categories.has("deaths") ? deaths : null,
        kd: categories.has("kd") ? (deaths > 0 ? Number((kills / deaths).toFixed(2)) : kills) : null,
        playtimeSeconds: categories.has("playtimeSeconds") ? Number(data.playtimeSeconds || 0) : null,
        resourcesGathered: categories.has("resourcesGathered") ? Number(data.resourcesGathered || 0) : null,
        pvpKills: categories.has("pvpKills") ? Number(data.pvpKills || 0) : null,
      }];
    });
    players.sort((a,b) => Number(b[sort] || 0) - Number(a[sort] || 0) || a.displayName.localeCompare(b.displayName));
    return { ...empty, players: players.slice(0, Math.max(1, Math.min(100, Number(limit) || 50))) };
  }

  return { readPlayerStats, readPlayerRank, listWipes, getWipeMeta, listWipeRecords, updateWipe, deleteWipe, getActivityPoints, listLeaderboard, adjustActivityPoints, resetActivityPoints, getPublicStatsConsent, savePublicStatsConsent, getPublicPlayerStats };
}

export const supabaseRustStatsReadInternals = { totals, iso };
