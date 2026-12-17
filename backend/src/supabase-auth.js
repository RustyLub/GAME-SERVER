import { URLSearchParams } from "node:url";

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
    await request("app_users?on_conflict=id", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify(initial),
    });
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
    return { ...row, ...profileUpdate };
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

  return { verifyAccessToken, ensureAppUser, getAppUserProfile, updateAppUserProfile, hasActiveBan };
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
