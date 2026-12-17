import { URLSearchParams } from "node:url";
import { createHmac } from "node:crypto";
import net from "node:net";


const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validSteamId64(value) {
  if (typeof value !== "string" || !/^7\d{16}$/.test(value)) return false;
  const id = BigInt(value);
  return id >= 76561197960265728n && id <= 76561202255233023n;
}

function normalizeProfile(user, identity) {
  const metadata = user.user_metadata || {};
  const identityData = identity.identity_data || {};
  const displayName = [metadata.name, metadata.display_name, identityData.name, identityData.display_name]
    .find((value) => typeof value === "string" && value.trim());
  const avatarUrl = [metadata.picture, metadata.avatar_url, identityData.picture, identityData.avatar_url]
    .find((value) => typeof value === "string" && /^https:\/\//.test(value));
  return {
    id: user.id,
    steamId64: identityData.sub,
    displayName: displayName ? displayName.trim().slice(0, 64) : null,
    avatarUrl: avatarUrl || null,
  };
}

export function createSupabaseAuthAdapter({
  projectUrl,
  publishableKey,
  secretKey,
  ownerSteamIds = [],
  registrationIpHashSecret = "",
  fetchImpl = fetch,
  now = () => new Date(),
}) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !publishableKey) {
    throw new Error("Supabase Auth adapter is not configured");
  }
  const owners = new Set(ownerSteamIds);
  const serviceKey = secretKey || "";

  async function request(path, options = {}) {
    if (!serviceKey) throw new Error("Supabase server database access is not configured");
    const response = await fetchImpl(baseUrl + "/rest/v1/" + path, {
      ...options,
      headers: {
        apikey: serviceKey,
        Authorization: "Bearer " + serviceKey,
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    const body = await response.text();
    if (!response.ok) {
      const error = new Error("Supabase database request failed (" + response.status + ")");
      error.status = response.status;
      throw error;
    }
    return body ? JSON.parse(body) : [];
  }

  async function verifyAccessToken(token) {
    if (typeof token !== "string" || token.length < 20 || token.length > 8192) {
      throw new Error("unauthorized");
    }
    let response;
    try {
      response = await fetchImpl(baseUrl + "/auth/v1/user", {
        headers: {
          apikey: publishableKey,
          Authorization: "Bearer " + token,
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new Error("supabase_auth_unavailable");
    }
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? "unauthorized" : "supabase_auth_unavailable");
    let user;
    try { user = await response.json(); } catch { throw new Error("unauthorized"); }
    if (!user || !UUID_PATTERN.test(user.id || "") || user.app_metadata?.provider !== "custom:steam" ||
        !Array.isArray(user.identities)) {
      throw new Error("unauthorized");
    }
    const identities = user.identities.filter((identity) => identity?.provider === "custom:steam");
    if (identities.length !== 1 || !validSteamId64(identities[0]?.identity_data?.sub)) {
      throw new Error("unauthorized");
    }
    return normalizeProfile(user, identities[0]);
  }

  async function ensureAppUser(identity) {
    if (!identity || !UUID_PATTERN.test(identity.id || "") || !validSteamId64(identity.steamId64)) {
      throw new Error("invalid_supabase_identity");
    }
    const initial = {
      id: identity.id,
      steam_id64: identity.steamId64,
      role: owners.has(identity.steamId64) ? "owner" : "user",
      ...(identity.displayName ? { display_name: identity.displayName } : {}),
      ...(identity.avatarUrl ? { avatar_url: identity.avatarUrl } : {}),
    };
    const insertedRows = await request("app_users?on_conflict=id", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify(initial),
    });
    const isNewUser = Array.isArray(insertedRows) && insertedRows.some((item) => item?.id === identity.id);
    const query = new URLSearchParams({
      select: "id,steam_id64,role,disabled_at",
      id: "eq." + identity.id,
      limit: "1",
    });
    const rows = await request("app_users?" + query.toString());
    const row = rows[0];
    if (!row || row.id !== identity.id || row.steam_id64 !== identity.steamId64) {
      throw new Error("supabase_identity_mapping_conflict");
    }
    if (row.disabled_at) throw new Error("disabled");
    const profileUpdate = {
      ...(identity.displayName ? { display_name: identity.displayName } : {}),
      ...(identity.avatarUrl ? { avatar_url: identity.avatarUrl } : {}),
      updated_at: now().toISOString(),
    };
    if (Object.keys(profileUpdate).length > 1) {
      const updateQuery = new URLSearchParams({ id: "eq." + identity.id });
      await request("app_users?" + updateQuery.toString(), {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(profileUpdate),
      });
    }
    return { ...row, ...profileUpdate, isNewUser };
  }

  async function getAppUserProfile(userId) {
    if (!UUID_PATTERN.test(userId || "")) throw new Error("invalid_supabase_user_id");
    const query = new URLSearchParams({ select: "profile", id: "eq." + userId, limit: "1" });
    const rows = await request("app_users?" + query.toString());
    if (!rows[0]) throw new Error("supabase_user_not_found");
    return rows[0].profile && typeof rows[0].profile === "object" && !Array.isArray(rows[0].profile)
      ? rows[0].profile : {};
  }

  async function updateAppUserProfile(userId, patch) {
    if (!UUID_PATTERN.test(userId || "") || !patch || typeof patch !== "object" || Array.isArray(patch)) {
      throw new Error("invalid_supabase_profile");
    }
    const current = await getAppUserProfile(userId);
    const profile = { ...current, ...patch };
    const query = new URLSearchParams({ id: "eq." + userId });
    await request("app_users?" + query.toString(), {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ profile, updated_at: now().toISOString() }),
    });
    return profile;
  }

  async function ensurePublicId(userId) {
    if (!UUID_PATTERN.test(userId || "")) throw new Error("invalid_supabase_user_id");
    const query = new URLSearchParams({ select: "public_id", id: "eq." + userId, limit: "1" });
    const rows = await request("app_users?" + query.toString());
    if (!rows[0]) throw new Error("supabase_user_not_found");
    if (/^RL-\d{6,}$/.test(rows[0].public_id || "")) return rows[0].public_id;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const candidate = await request("rpc/next_app_user_public_id", {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (typeof candidate !== "string" || !/^RL-\d{6,}$/.test(candidate)) {
        throw new Error("supabase_public_id_sequence_invalid");
      }
      const updateQuery = new URLSearchParams({ id: "eq." + userId, public_id: "is.null" });
      const updated = await request("app_users?" + updateQuery.toString(), {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ public_id: candidate, updated_at: now().toISOString() }),
      });
      if (updated[0] && /^RL-\d{6,}$/.test(updated[0].public_id || "")) return updated[0].public_id;
      const refreshed = await request("app_users?" + query.toString());
      if (/^RL-\d{6,}$/.test(refreshed[0]?.public_id || "")) return refreshed[0].public_id;
    }
    throw new Error("supabase_public_id_assignment_failed");
  }

  async function getPublicPlayerProfile(publicId) {
    if (typeof publicId !== "string" || !/^RL-\d{6,}$/.test(publicId)) return null;
    const userQuery = new URLSearchParams({
      select: "id,steam_id64,public_id,display_name,avatar_url,created_at,profile",
      public_id: "eq." + publicId,
      disabled_at: "is.null",
      limit: "1",
    });
    const users = await request("app_users?" + userQuery.toString());
    const row = users[0];
    if (!row) return null;
    const socialProfile = row.profile && typeof row.profile === "object" && !Array.isArray(row.profile) ? row.profile : {};
    const profileVisibility = socialProfile.publicProfileVisibility === "private" ? "private" : "public";
    const entitlements = profileVisibility === "public" ? await request("entitlements?" + new URLSearchParams({
      select: "status,expires_at,payload,updated_at",
      user_id: "eq." + row.id,
      entitlement_type: "eq.vip",
      order: "updated_at.desc",
      limit: "20",
    }).toString()) : [];
    const nowMs = now().getTime();
    const activeVip = entitlements.find((item) => {
      const payload = item.payload && typeof item.payload === "object" ? item.payload : {};
      return item.status === "active" && (payload.permanent === true || !item.expires_at || Date.parse(item.expires_at) > nowMs);
    });
    const vipPayload = activeVip?.payload && typeof activeVip.payload === "object" ? activeVip.payload : {};
    return {
      userId: row.id,
      steamId64: row.steam_id64,
      publicId: row.public_id,
      displayName: row.display_name || "Игрок Rusty.Lub",
      avatarUrl: row.avatar_url || null,
      createdAt: row.created_at || null,
      profileVisibility,
      discordUsername: typeof socialProfile.discordUsername === "string" ? socialProfile.discordUsername : null,
      vip: {
        active: profileVisibility === "public" && Boolean(activeVip),
        permanent: profileVisibility === "public" && Boolean(activeVip && (vipPayload.permanent === true || !activeVip.expires_at)),
        expiresAt: profileVisibility === "public" ? activeVip?.expires_at || null : null,
      },
    };
  }

  async function recordProfileView(profileUserId, viewerUserId) {
    if (!UUID_PATTERN.test(profileUserId || "") || !UUID_PATTERN.test(viewerUserId || "") || profileUserId === viewerUserId) return false;
    await request("profile_views", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ profile_user_id: profileUserId, viewer_user_id: viewerUserId }),
    });
    return true;
  }

  async function getProfileViews(profileUserId) {
    if (!UUID_PATTERN.test(profileUserId || "")) throw new Error("invalid_supabase_user_id");
    const query = new URLSearchParams({
      select: "id,viewed_at,viewer:app_users!profile_views_viewer_user_id_fkey(public_id,display_name,avatar_url)",
      profile_user_id: "eq." + profileUserId,
      order: "viewed_at.desc",
      limit: "100",
    });
    const rows = await request("profile_views?" + query.toString());
    return rows.map((row) => ({
      id: String(row.id),
      viewedAt: row.viewed_at,
      viewerPublicId: row.viewer?.public_id || null,
      viewerDisplayName: row.viewer?.display_name || "Игрок Rusty.Lub",
      viewerAvatarUrl: row.viewer?.avatar_url || null,
    }));
  }

  async function recordAccess(userId, ip) {
    if (!UUID_PATTERN.test(userId || "")) throw new Error("invalid_supabase_user_id");
    if (typeof ip !== "string" || !ip.trim()) return;
    const normalizedIp = ip.trim().replace(/^::ffff:/, "");
    const query = new URLSearchParams({ select: "ip_history", user_id: "eq." + userId, limit: "1" });
    const rows = await request("user_access?" + query.toString());
    const history = Array.isArray(rows[0]?.ip_history) ? rows[0].ip_history : [];
    const timestamp = now();
    const nowMs = timestamp.getTime();
    const existing = history.find((entry) => entry?.ip === normalizedIp);
    if (existing && nowMs - Number(existing.lastAt) < 30 * 60 * 1000) return;
    const nextHistory = [
      { ip: normalizedIp, firstAt: existing?.firstAt || nowMs, lastAt: nowMs, count: (Number(existing?.count) || 0) + 1 },
      ...history.filter((entry) => entry?.ip !== normalizedIp),
    ].slice(0, 20);
    await request("user_access?on_conflict=user_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        user_id: userId,
        last_ip: normalizedIp,
        last_ip_at: timestamp.toISOString(),
        ip_history: nextHistory,
        updated_at: timestamp.toISOString(),
      }),
    });
  }

  async function recordRegistrationIp(userId, ip) {
    if (!UUID_PATTERN.test(userId || "")) throw new Error("invalid_supabase_user_id");
    const normalizedIp = typeof ip === "string" ? ip.trim().replace(/^::ffff:/i, "") : "";
    if (!registrationIpHashSecret || registrationIpHashSecret.length < 32 || net.isIP(normalizedIp) === 0) {
      return { accountCount: null, possibleMultiAccount: false };
    }
    const bucketKey = createHmac("sha256", registrationIpHashSecret).update(normalizedIp).digest("hex");
    const result = await request("rpc/record_registration_ip", {
      method: "POST",
      body: JSON.stringify({
        p_bucket_key: bucketKey,
        p_user_id: userId,
        p_window_ms: 180 * 24 * 60 * 60 * 1000,
        p_now: now().toISOString(),
      }),
    });
    const accountCount = Number(result);
    if (!Number.isInteger(accountCount) || accountCount < 1) throw new Error("invalid_registration_ip_result");
    await updateAppUserProfile(userId, {
      registrationIpAccountCount: accountCount,
      possibleMultiAccount: accountCount >= 3,
    });
    return { accountCount, possibleMultiAccount: accountCount >= 3 };
  }

  async function listAdminUsers() {
    const users = await request("app_users?" + new URLSearchParams({
      select: "id,steam_id64,public_id,display_name,avatar_url,role,profile,created_at,updated_at,disabled_at",
      order: "created_at.desc",
      limit: "5000",
    }).toString());
    if (!users.length) return [];
    const ids = users.map((row) => row.id).filter((id) => UUID_PATTERN.test(id));
    if (!ids.length) return [];
    const inFilter = "in.(" + ids.join(",") + ")";
    const [accessRows, banRows, entitlementRows] = await Promise.all([
      request("user_access?" + new URLSearchParams({ select: "user_id,last_ip,last_ip_at,ip_history", user_id: inFilter }).toString()),
      request("bans?" + new URLSearchParams({ select: "user_id,status,reason,expires_at,created_at", user_id: inFilter }).toString()),
      request("entitlements?" + new URLSearchParams({ select: "user_id,entitlement_type,status,expires_at,processing_until,payload,updated_at", user_id: inFilter, entitlement_type: "eq.vip", limit: "5000" }).toString()),
    ]);
    const accessById = new Map(accessRows.map((row) => [row.user_id, row]));
    const banById = new Map(banRows.map((row) => [row.user_id, row]));
    const vipById = new Map();
    const priority = { active: 5, grant_pending: 4, revoke_pending: 3, expired: 2, revoked: 1 };
    const nowMs = now().getTime();
    for (const entitlement of entitlementRows) {
      const payload = entitlement.payload && typeof entitlement.payload === "object" ? entitlement.payload : {};
      const currentVip = vipById.get(entitlement.user_id);
      const permanent = payload.permanent === true;
      const expiry = permanent ? Number.MAX_SAFE_INTEGER : (Date.parse(entitlement.expires_at || "") || 0);
      const currentExpiry = currentVip?.permanent ? Number.MAX_SAFE_INTEGER : (Date.parse(currentVip?.expiresAt || "") || 0);
      const nextPriority = priority[entitlement.status] || 0;
      if (!currentVip || nextPriority > currentVip.priority || (nextPriority === currentVip.priority && expiry > currentExpiry)) {
        const updatedAtMs = Date.parse(entitlement.updated_at || "") || 0;
        vipById.set(entitlement.user_id, {
          status: entitlement.status === "active" && !permanent && !(Date.parse(entitlement.expires_at || "") > nowMs)
            ? "expired" : (entitlement.status || "unknown"),
          priority: entitlement.status === "active" && !permanent && !(Date.parse(entitlement.expires_at || "") > nowMs)
            ? (priority.expired || 2) : nextPriority,
          expiresAt: entitlement.expires_at || null,
          permanent,
          processingUntil: entitlement.processing_until ||
            (entitlement.status === "grant_pending" && updatedAtMs
              ? new Date(updatedAtMs + 60_000).toISOString() : null),
          deliveryError: typeof payload.lastDeliveryError === "string" ? payload.lastDeliveryError : null,
          active: entitlement.status === "active" && (permanent || Date.parse(entitlement.expires_at || "") > nowMs),
        });
      }
    }
    return users.filter((row) => validSteamId64(row.steam_id64)).map((row) => {
      const access = accessById.get(row.id) || {};
      const ban = banById.get(row.id) || null;
      const vip = vipById.get(row.id) || null;
      const banActive = ban?.status === "active" && (!ban.expires_at || Date.parse(ban.expires_at) > nowMs);
      return {
        uid: "steam_" + row.steam_id64,
        publicId: row.public_id || null,
        steamId64: row.steam_id64,
        displayName: row.display_name || ("Игрок " + row.steam_id64.slice(-4)),
        avatarUrl: row.avatar_url || null,
        profileUrl: "https://steamcommunity.com/profiles/" + row.steam_id64,
        role: owners.has(row.steam_id64) ? "owner" : (["admin", "moderator"].includes(row.role) ? row.role : "user"),
        roleStored: typeof row.role === "string" && row.role.length > 0,
        discord: null,
        multiAccount: Math.max(0, (Number(row.profile?.registrationIpAccountCount) || 0) - 1),
        createdAt: row.created_at || null,
        updatedAt: row.updated_at || null,
        lastIp: access.last_ip || null,
        lastIpAt: access.last_ip_at || null,
        vipStatus: vip?.status || null,
        vipExpiresAt: vip?.expiresAt || null,
        vipPermanent: vip?.permanent === true,
        vipProcessingUntil: vip?.processingUntil || null,
        vipDeliveryError: vip?.deliveryError || null,
        vipActive: vip?.active === true,
        banned: banActive || Boolean(row.disabled_at),
        ban: banActive ? { reason: ban.reason || null, expiresAt: ban.expires_at || null, at: ban.created_at || null } : null,
      };
    });
  }

  async function getAdminUserDetails(steamId64) {
    if (!validSteamId64(steamId64)) throw new Error("invalid_steam_id");
    const userQuery = new URLSearchParams({
      select: "id,steam_id64,public_id,display_name,avatar_url,role,profile,created_at,updated_at,disabled_at",
      steam_id64: "eq." + steamId64,
      limit: "1",
    });
    const users = await request("app_users?" + userQuery.toString());
    const row = users[0];
    if (!row) return null;
    const [accessRows, banRows, statsRows, orderRows, entitlementRows] = await Promise.all([
      request("user_access?" + new URLSearchParams({ select: "last_ip,last_ip_at,ip_history", user_id: "eq." + row.id, limit: "1" }).toString()),
      request("bans?" + new URLSearchParams({ select: "status,reason,expires_at,created_at", user_id: "eq." + row.id, limit: "1" }).toString()),
      request("rust_stats_lifetime?" + new URLSearchParams({ select: "stats,activity_points,unrewarded_playtime_sec,last_seen_at", steam_id64: "eq." + steamId64, limit: "1" }).toString()),
      request("orders?" + new URLSearchParams({ select: "id,amount,status,created_at,payload", user_id: "eq." + row.id, order: "created_at.desc", limit: "10" }).toString()),
      request("entitlements?" + new URLSearchParams({ select: "id,status,expires_at,granted_at,revoked_at,payload", user_id: "eq." + row.id, order: "updated_at.desc", limit: "20" }).toString()),
    ]);
    const access = accessRows[0] || {};
    const ban = banRows[0] || null;
    const nowMs = now().getTime();
    const banActive = ban?.status === "active" && (!ban.expires_at || Date.parse(ban.expires_at) > nowMs);
    const stats = statsRows[0] || {};
    const statsData = stats.stats && typeof stats.stats === "object" ? stats.stats : {};
    const vipRow = entitlementRows.find((item) => item.status === "active") || entitlementRows[0] || null;
    const vipPayload = vipRow?.payload && typeof vipRow.payload === "object" ? vipRow.payload : {};
    const vipExpiry = vipRow?.expires_at ? Date.parse(vipRow.expires_at) : null;
    const vip = vipRow ? {
      entitlementId: vipRow.id,
      status: vipRow.status || "unknown",
      permanent: vipPayload.permanent === true || !vipRow.expires_at,
      expiresAt: vipRow.expires_at || null,
      remainingMs: !vipRow.expires_at ? null : Math.max(0, vipExpiry - nowMs),
      active: vipRow.status === "active" && (!vipRow.expires_at || vipExpiry > nowMs),
      canRevoke: ["active", "grant_pending", "revoke_pending"].includes(vipRow.status),
      deliveryAttempts: Number(vipPayload.deliveryAttempts) || 0,
      lastDeliveryError: vipPayload.lastDeliveryError || null,
    } : null;
    const ips = Array.isArray(access.ip_history) ? access.ip_history.map((item) => ({
      ip: item.ip,
      firstAt: item.firstAt ? new Date(Number(item.firstAt)).toISOString() : null,
      lastAt: item.lastAt ? new Date(Number(item.lastAt)).toISOString() : null,
      count: Number(item.count) || 0,
    })) : [];
    return {
      user: {
        uid: "steam_" + steamId64, publicId: row.public_id || null, steamId64,
        displayName: row.display_name || ("Игрок " + steamId64.slice(-4)), avatarUrl: row.avatar_url || null,
        profileUrl: "https://steamcommunity.com/profiles/" + steamId64,
        role: owners.has(steamId64) ? "owner" : (["admin", "moderator"].includes(row.role) ? row.role : "user"),
        discord: row.profile?.discordUsername || null, multiAccount: Math.max(0, (Number(row.profile?.registrationIpAccountCount) || 0) - 1),
        createdAt: row.created_at || null, updatedAt: row.updated_at || null,
        lastIp: access.last_ip || null, lastIpAt: access.last_ip_at || null,
        banned: banActive || Boolean(row.disabled_at),
        ban: banActive ? { reason: ban.reason || null, expiresAt: ban.expires_at || null, at: ban.created_at || null } : null,
        activityPoints: Math.max(0, Number(stats.activity_points) || 0),
        playtimeSeconds: Math.max(0, Number(statsData.playtimeSeconds ?? statsData.playtime_seconds) || 0),
        unrewardedPlaytimeSec: Math.max(0, Number(stats.unrewarded_playtime_sec) || 0),
        vip,
      },
      ips,
      orders: orderRows.map((order) => ({
        id: order.id, amount: Number.isFinite(Number(order.amount)) ? Number(order.amount) : null,
        status: order.status || "unknown", promoCode: order.payload?.promoCode || null,
        createdAt: order.created_at || null, vipStatus: order.payload?.vipStatus || null,
        expiresAt: order.payload?.vipExpiresAt || null, vipExpiresAt: order.payload?.vipExpiresAt || null,
        vipActive: order.payload?.vipStatus === "active" && (!order.payload?.vipExpiresAt || Date.parse(order.payload.vipExpiresAt) > nowMs),
        vipRemainingMs: order.payload?.vipExpiresAt ? Math.max(0, Date.parse(order.payload.vipExpiresAt) - nowMs) : null,
      })),
    };
  }

  async function updateAppUserRole(steamId64, role, actorUid, actorRole) {
    if (!validSteamId64(steamId64) || !["admin", "moderator", "user"].includes(role) ||
        !["owner", "admin"].includes(actorRole) || typeof actorUid !== "string") {
      throw new Error("invalid_supabase_role_update");
    }
    const result = await request("rpc/admin_update_app_user_role", {
      method: "POST",
      body: JSON.stringify({
        p_steam_id64: steamId64,
        p_role: role,
        p_actor_uid: actorUid,
        p_actor_role: actorRole,
      }),
    });
    if (result?.ok !== true) throw new Error(result?.error || "supabase_role_update_failed");
    return { previousRole: result.previousRole || "user", role: result.role || role };
  }

  async function setAdminBan(steamId64, reason, days, actorUid, actorRole) {
    if (!validSteamId64(steamId64) || typeof reason !== "string" || reason.trim().length < 3 ||
        !Number.isInteger(days) || days < 0 || days > 3650 ||
        !["owner", "admin", "moderator"].includes(actorRole) || typeof actorUid !== "string") {
      throw new Error("invalid_supabase_ban");
    }
    const result = await request("rpc/admin_set_app_user_ban", {
      method: "POST",
      body: JSON.stringify({
        p_steam_id64: steamId64,
        p_reason: reason.trim(),
        p_days: days,
        p_actor_uid: actorUid,
        p_actor_role: actorRole,
      }),
    });
    if (result?.ok !== true) throw new Error(result?.error || "supabase_ban_failed");
    return { expiresAt: result.expiresAt || null };
  }

  async function revokeAdminBan(steamId64, actorUid, actorRole) {
    if (!validSteamId64(steamId64) || !["owner", "admin", "moderator"].includes(actorRole) ||
        typeof actorUid !== "string") throw new Error("invalid_steam_id");
    const result = await request("rpc/admin_revoke_app_user_ban", {
      method: "POST",
      body: JSON.stringify({
        p_steam_id64: steamId64,
        p_actor_uid: actorUid,
        p_actor_role: actorRole,
      }),
    });
    if (result?.ok !== true) throw new Error(result?.error || "supabase_unban_failed");
    return { changed: result.changed === true };
  }

  async function unlinkDiscordAccount(steamId64) {
    if (!validSteamId64(steamId64)) throw new Error("invalid_steam_id");
    const rows = await request("app_users?" + new URLSearchParams({
      select: "id,profile",
      steam_id64: "eq." + steamId64,
      limit: "1",
    }).toString());
    const row = rows?.[0];
    if (!row) return { ok: true, discordId: null };
    const profile = row.profile && typeof row.profile === "object" ? { ...row.profile } : {};
    const discordId = typeof profile.discordId === "string" ? profile.discordId : null;
    if (discordId) {
      await request("discord_links?" + new URLSearchParams({
        legacy_user_uid: "eq.steam_" + steamId64,
        discord_id: "eq." + discordId,
      }).toString(), { method: "DELETE", headers: { Prefer: "return=minimal" } });
    }
    for (const key of ["discordId", "discordUsername", "discordAvatarUrl", "discordLinkedAt", "discordGuildId", "discordGuildJoinStatus", "discordGuildJoinedAt"]) {
      delete profile[key];
    }
    await request("app_users?id=eq." + encodeURIComponent(row.id), {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ profile, updated_at: new Date().toISOString() }),
    });
    return { ok: true, discordId };
  }

  async function linkDiscordAccount(steamId64, discordId, username, avatarUrl, guildJoinStatus, guildId = null) {
    if (!validSteamId64(steamId64) || !/^\d{17,20}$/.test(String(discordId)) ||
        typeof username !== "string" || !username.trim() || username.length > 80 ||
        !["joined", "failed", "not_configured"].includes(guildJoinStatus) ||
        (avatarUrl !== null && avatarUrl !== undefined &&
          (typeof avatarUrl !== "string" || !/^https:\/\/cdn\.discordapp\.com\/avatars\/[0-9]{17,20}\/[A-Za-z0-9_-]+\.png\?size=128$/.test(avatarUrl)))) {
      throw new Error("invalid_discord_link");
    }
    const result = await request("rpc/link_discord_account", {
      method: "POST",
      body: JSON.stringify({
        p_steam_id64: steamId64,
        p_discord_id: String(discordId),
        p_username: username.trim().slice(0, 80),
        p_avatar_url: avatarUrl || null,
        p_guild_join_status: guildJoinStatus,
        p_guild_id: guildId || null,
      }),
    });
    if (result?.ok !== true) throw new Error(result?.error || "discord_link_failed");
    return result;
  }

  async function hasActiveBanBySteamId(steamId64) {
    if (!validSteamId64(steamId64)) throw new Error("invalid_steam_id");
    const rows = await request("app_users?" + new URLSearchParams({
      select: "id",
      steam_id64: "eq." + steamId64,
      limit: "1",
    }).toString());
    if (!rows[0]) return null;
    return hasActiveBan(rows[0].id);
  }

  async function hasActiveBan(userId) {
    if (!UUID_PATTERN.test(userId || "")) throw new Error("invalid_supabase_user_id");
    const query = new URLSearchParams({
      select: "user_id,status,expires_at,reason",
      user_id: "eq." + userId,
      status: "eq.active",
      or: "(expires_at.is.null,expires_at.gt." + now().toISOString() + ")",
      limit: "1",
    });
    const rows = await request("bans?" + query.toString());
    return rows.length > 0;
  }

  async function updateSteamProfile(identity, profile) {
    if (!identity || !UUID_PATTERN.test(identity.id || "") || !validSteamId64(identity.steamId64) ||
        !profile || typeof profile !== "object" || Array.isArray(profile)) {
      throw new Error("invalid_supabase_steam_profile");
    }
    const update = {};
    if (typeof profile.displayName === "string" && profile.displayName.trim()) {
      update.display_name = profile.displayName.trim().slice(0, 64);
    }
    if (typeof profile.avatarUrl === "string" && /^https:\/\//.test(profile.avatarUrl)) {
      update.avatar_url = profile.avatarUrl;
    }
    if (!Object.keys(update).length) return false;
    const query = new URLSearchParams({
      select: "id,steam_id64",
      id: "eq." + identity.id,
      steam_id64: "eq." + identity.steamId64,
    });
    const rows = await request("app_users?" + query.toString(), {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ ...update, updated_at: now().toISOString() }),
    });
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0].id !== identity.id ||
        rows[0].steam_id64 !== identity.steamId64) {
      throw new Error("supabase_steam_profile_update_failed");
    }
    return true;
  }

  return { verifyAccessToken, ensureAppUser, ensurePublicId, getPublicPlayerProfile, recordProfileView, getProfileViews, recordAccess, recordRegistrationIp, getAppUserProfile, updateAppUserProfile, updateSteamProfile, listAdminUsers, getAdminUserDetails, updateAppUserRole, setAdminBan, revokeAdminBan, hasActiveBan, hasActiveBanBySteamId, linkDiscordAccount, unlinkDiscordAccount };
}

export function isSupabaseAccessToken(token, projectUrl) {
  if (typeof token !== "string" || typeof projectUrl !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const expectedIssuer = projectUrl.replace(/\/$/, "") + "/auth/v1";
    return payload?.iss === expectedIssuer && typeof payload.sub === "string";
  } catch {
    return false;
  }
}

export const supabaseAuthInternals = { validSteamId64, normalizeProfile, isSupabaseAccessToken };
