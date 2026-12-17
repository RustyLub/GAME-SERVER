import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseAuthAdapter } from "./supabase-auth.js";

const userId = "3f5b3d8a-ef17-4a15-9d22-4a31d8a9e201";
const steamId64 = "76561199180387602";
const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json" },
});
const makeAdapter = (fetchImpl, extra = {}) => createSupabaseAuthAdapter({
  projectUrl: "https://project.supabase.co",
  publishableKey: "sb_publishable_test",
  secretKey: "sb_secret_test",
  fetchImpl,
  ...extra,
});

test("verifies a Supabase session and extracts the Steam identity from the linked provider", async () => {
  let requested;
  const adapter = makeAdapter(async (url, options) => {
    requested = { url, options };
    return jsonResponse({
      id: userId,
      app_metadata: { provider: "custom:steam" },
      user_metadata: { name: "Rusty Player", picture: "https://cdn.example/avatar.png" },
      identities: [{ provider: "custom:steam", identity_data: { sub: steamId64 } }],
    });
  });
  const identity = await adapter.verifyAccessToken("a".repeat(64));
  assert.equal(identity.id, userId);
  assert.equal(identity.steamId64, steamId64);
  assert.equal(identity.displayName, "Rusty Player");
  assert.equal(identity.avatarUrl, "https://cdn.example/avatar.png");
  assert.equal(requested.url, "https://project.supabase.co/auth/v1/user");
  assert.equal(requested.options.headers.apikey, "sb_publishable_test");
  assert.equal(requested.options.headers.Authorization, "Bearer " + "a".repeat(64));
});

test("rejects a valid Supabase user that is not authenticated through custom Steam", async () => {
  const adapter = makeAdapter(async () => jsonResponse({
    id: userId,
    app_metadata: { provider: "email" },
    identities: [{ provider: "email", identity_data: { sub: "someone@example.com" } }],
  }));
  await assert.rejects(adapter.verifyAccessToken("a".repeat(64)), /unauthorized/);
});

test("rejects malformed or duplicate Steam identities", async () => {
  const adapter = makeAdapter(async () => jsonResponse({
    id: userId,
    app_metadata: { provider: "custom:steam" },
    identities: [
      { provider: "custom:steam", identity_data: { sub: steamId64 } },
      { provider: "custom:steam", identity_data: { sub: steamId64 } },
    ],
  }));
  await assert.rejects(adapter.verifyAccessToken("a".repeat(64)), /unauthorized/);
});

test("creates a fresh app_users row and never sends profile role changes on update", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (options.method === "POST") return jsonResponse([{ id: userId, steam_id64: steamId64 }], 201);
    if (!options.method) return jsonResponse([{
      id: userId, steam_id64: steamId64, role: "user", disabled_at: null,
    }]);
    if (options.method === "PATCH") return new Response(null, { status: 204 });
    throw new Error("Unexpected request");
  }, { ownerSteamIds: [steamId64], now: () => new Date("2026-12-17T08:00:00.000Z") });

  const row = await adapter.ensureAppUser({
    id: userId, steamId64, displayName: "Rusty Player", avatarUrl: "https://cdn.example/avatar.png",
  });
  assert.equal(calls[0].options.method, "POST");
  const insert = JSON.parse(calls[0].options.body);
  assert.equal(insert.role, "owner");
  assert.equal(calls[1].options.method, undefined);
  assert.equal(calls[2].options.method, "PATCH");
  const patch = JSON.parse(calls[2].options.body);
  assert.equal("role" in patch, false);
  assert.equal(row.id, userId);
  assert.equal(row.isNewUser, true);
});


test("records and returns profile views with the visitor identity", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (options.method === "POST") return new Response(null, { status: 201 });
    return jsonResponse([{
      id: 12,
      viewed_at: "2026-12-17T10:00:00.000Z",
      viewer: { public_id: "RL-000002", display_name: "Viewer", avatar_url: "https://cdn.example/viewer.png" },
    }]);
  });
  assert.equal(await adapter.recordProfileView(userId, "4f5b3d8a-ef17-4a15-9d22-4a31d8a9e202"), true);
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    profile_user_id: userId,
    viewer_user_id: "4f5b3d8a-ef17-4a15-9d22-4a31d8a9e202",
  });
  assert.deepEqual(await adapter.getProfileViews(userId), [{
    id: "12",
    viewedAt: "2026-12-17T10:00:00.000Z",
    viewerPublicId: "RL-000002",
    viewerDisplayName: "Viewer",
    viewerAvatarUrl: "https://cdn.example/viewer.png",
  }]);
  assert.match(calls[1].url, /profile_views\?/);
  assert.match(calls[1].url, /profile_user_id=eq\./);
});

test("does not record a player's own profile view", async () => {
  const adapter = makeAdapter(async () => { throw new Error("unexpected_request"); });
  assert.equal(await adapter.recordProfileView(userId, userId), false);
});

test("records a privacy-preserving registration IP bucket and flags repeated account creation", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/rpc/record_registration_ip")) return jsonResponse(3);
    if (new URL(String(url)).pathname.endsWith("/app_users") && !options.method) {
      return jsonResponse([{ profile: { locale: "ru" } }]);
    }
    if (options.method === "PATCH") return new Response(null, { status: 204 });
    throw new Error("Unexpected request");
  }, {
    registrationIpHashSecret: "test-registration-ip-secret-32-chars",
    now: () => new Date("2026-12-17T00:00:00.000Z"),
  });
  const result = await adapter.recordRegistrationIp(userId, "203.0.113.9");
  assert.deepEqual(result, { accountCount: 3, possibleMultiAccount: true });
  assert.equal(calls.length, 3);
  assert.match(calls[0].url, /rpc\/record_registration_ip$/);
  const rpc = JSON.parse(calls[0].options.body);
  assert.equal(rpc.p_user_id, userId);
  assert.equal(rpc.p_window_ms, 180 * 24 * 60 * 60 * 1000);
  assert.match(rpc.p_bucket_key, /^[a-f0-9]{64}$/);
  assert.equal(rpc.p_bucket_key.includes("203.0.113.9"), false);
  const profilePatch = JSON.parse(calls[2].options.body);
  assert.equal(profilePatch.profile.locale, "ru");
  assert.equal(profilePatch.profile.registrationIpAccountCount, 3);
  assert.equal(profilePatch.profile.possibleMultiAccount, true);
});

test("resolves a Supabase ban by SteamID without treating an unregistered SteamID as banned", async () => {
  let banLookup = false;
  const adapter = makeAdapter(async (url) => {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/app_users")) {
      return parsed.searchParams.get("steam_id64") === "eq." + steamId64
        ? jsonResponse([{ id: userId }]) : jsonResponse([]);
    }
    if (parsed.pathname.endsWith("/bans")) {
      banLookup = true;
      return jsonResponse([{ user_id: userId, status: "active", expires_at: null }]);
    }
    throw new Error("Unexpected request: " + parsed.pathname);
  });
  assert.equal(await adapter.hasActiveBanBySteamId("76561198000000001"), null);
  assert.equal(banLookup, false);
  assert.equal(await adapter.hasActiveBanBySteamId(steamId64), true);
  assert.equal(banLookup, true);
});

test("rejects a SteamID mapping that belongs to another Supabase UUID", async () => {
  const adapter = makeAdapter(async (_url, options) => {
    if (options.method === "POST") return new Response(null, { status: 201 });
    return jsonResponse([{ id: "4f5b3d8a-ef17-4a15-9d22-4a31d8a9e202", steam_id64: steamId64, role: "user" }]);
  });
  await assert.rejects(adapter.ensureAppUser({ id: userId, steamId64 }), /supabase_identity_mapping_conflict/);
});

test("checks active bans in the new database by Supabase UUID", async () => {
  let requestedUrl = "";
  const adapter = makeAdapter(async (url) => {
    requestedUrl = String(url);
    return jsonResponse([{ user_id: userId, status: "active", expires_at: null }]);
  });
  assert.equal(await adapter.hasActiveBan(userId), true);
  assert.match(requestedUrl, /bans\?/);
  assert.match(requestedUrl, /user_id=eq\./);
  assert.match(requestedUrl, /status=eq\.active/);
});

test("fails closed when the Supabase Auth API is unavailable", async () => {
  const adapter = makeAdapter(async () => { throw new Error("network down"); });
  await assert.rejects(adapter.verifyAccessToken("a".repeat(64)), /supabase_auth_unavailable/);
});


test("routes only tokens issued by this Supabase project's Auth endpoint to Supabase verification", async () => {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = "e30." + encode({ iss: "https://project.supabase.co/auth/v1", sub: userId }) + ".signature";
  const otherProjectToken = "e30." + encode({ iss: "https://other.supabase.co/auth/v1", sub: userId }) + ".signature";
  const { isSupabaseAccessToken } = await import("./supabase-auth.js");
  assert.equal(isSupabaseAccessToken(token, "https://project.supabase.co"), true);
  assert.equal(isSupabaseAccessToken(otherProjectToken, "https://project.supabase.co"), false);
  assert.equal(isSupabaseAccessToken("not-a-jwt", "https://project.supabase.co"), false);
});


test("reads and updates social profile fields without replacing unrelated profile data", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (!options.method) return jsonResponse([{ profile: { locale: "ru", twitchUrl: "" } }]);
    if (options.method === "PATCH") return new Response(null, { status: 204 });
    throw new Error("Unexpected request");
  });
  const profile = await adapter.getAppUserProfile(userId);
  assert.equal(profile.locale, "ru");
  const updated = await adapter.updateAppUserProfile(userId, { twitchUrl: "https://www.twitch.tv/rustylub" });
  assert.equal(updated.locale, "ru");
  assert.equal(updated.twitchUrl, "https://www.twitch.tv/rustylub");
  assert.equal(calls.length, 3);
  assert.equal(calls[2].options.method, "PATCH");
  const body = JSON.parse(calls[2].options.body);
  assert.equal(body.profile.locale, "ru");
  assert.equal(body.profile.twitchUrl, "https://www.twitch.tv/rustylub");
});

test("assigns a permanent sequential public ID from the database sequence", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/app_users") && !options.method) return jsonResponse([{ public_id: null }]);
    if (parsed.pathname.endsWith("/rpc/next_app_user_public_id")) return jsonResponse("RL-000004");
    if (parsed.pathname.endsWith("/app_users") && options.method === "PATCH") {
      const body = JSON.parse(options.body);
      assert.equal(body.public_id, "RL-000004");
      return jsonResponse([{ public_id: body.public_id }]);
    }
    throw new Error("Unexpected request: " + parsed.pathname);
  });
  const publicId = await adapter.ensurePublicId(userId);
  assert.equal(publicId, "RL-000004");
  assert.match(calls[0].url, /app_users\?/);
  assert.match(calls[1].url, /rpc\/next_app_user_public_id$/);
  assert.match(calls[2].url, /public_id=is\.null/);
});


test("returns only public profile fields and active VIP status by public ID", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url) => {
    calls.push(String(url));
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/app_users")) return jsonResponse([{
      id: userId, steam_id64: "76561198000000000", public_id: "RL-000004", display_name: "Rusty Player",
      avatar_url: "https://cdn.example/avatar.png", created_at: "2026-12-01T00:00:00.000Z",
    }]);
    if (parsed.pathname.endsWith("/entitlements")) return jsonResponse([{
      status: "active", expires_at: "2026-12-27T00:00:00.000Z", payload: { permanent: false },
      updated_at: "2026-12-17T00:00:00.000Z",
    }]);
    throw new Error("Unexpected request: " + parsed.pathname);
  }, { now: () => new Date("2026-12-17T00:00:00.000Z") });
  const profile = await adapter.getPublicPlayerProfile("RL-000004");
  assert.deepEqual(profile, {
    userId, steamId64: "76561198000000000", publicId: "RL-000004", displayName: "Rusty Player",
    avatarUrl: "https://cdn.example/avatar.png", createdAt: "2026-12-01T00:00:00.000Z",
    profileVisibility: "public", discordUsername: null,
    vip: { active: true, permanent: false, expiresAt: "2026-12-27T00:00:00.000Z" },
  });
  assert.equal(await adapter.getPublicPlayerProfile("not-an-id"), null);
  assert.equal(calls.length, 2);
});

test("returns only identity fields for a private public profile and skips VIP lookup", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url) => {
    calls.push(String(url));
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/app_users")) return jsonResponse([{
      id: userId, steam_id64: steamId64, public_id: "RL-000005", display_name: "Private Player",
      avatar_url: "https://cdn.example/avatar.png", created_at: "2026-12-01T00:00:00.000Z",
      profile: { publicProfileVisibility: "private", discordUsername: "private.discord" },
    }]);
    throw new Error("Private profiles must not query entitlements");
  });
  const profile = await adapter.getPublicPlayerProfile("RL-000005");
  assert.equal(profile.profileVisibility, "private");
  assert.equal(profile.discordUsername, "private.discord");
  assert.deepEqual(profile.vip, { active: false, permanent: false, expiresAt: null });
  assert.equal(calls.length, 1);
});

test("records the last 20 distinct IPs and skips repeated access within 30 minutes", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (!options.method) return jsonResponse([{ ip_history: [{ ip: "203.0.113.8", firstAt: 1000, lastAt: 1000, count: 2 }] }]);
    if (options.method === "POST") return new Response(null, { status: 204 });
    throw new Error("Unexpected request");
  }, { now: () => new Date(2000) });
  await adapter.recordAccess(userId, "203.0.113.8");
  assert.equal(calls.length, 1);
  await adapter.recordAccess(userId, "198.51.100.4");
  assert.equal(calls.length, 3);
  const saved = JSON.parse(calls[2].options.body);
  assert.equal(saved.user_id, userId);
  assert.equal(saved.last_ip, "198.51.100.4");
  assert.equal(saved.ip_history[0].ip, "198.51.100.4");
  assert.equal(saved.ip_history[1].ip, "203.0.113.8");
  assert.equal(saved.ip_history[1].count, 2);
});


test("lists Supabase users with access and active-ban enrichment for admin views", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/app_users")) return jsonResponse([{
      id: userId, steam_id64: steamId64, public_id: "ABC123", display_name: "Rusty Player",
      avatar_url: "https://cdn.example/avatar.png", role: "admin", profile: { registrationIpAccountCount: 3 },
      created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-02T00:00:00.000Z", disabled_at: null,
    }]);
    if (parsed.pathname.endsWith("/user_access")) return jsonResponse([{
      user_id: userId, last_ip: "203.0.113.7", last_ip_at: "2026-12-03T00:00:00.000Z",
    }]);
    if (parsed.pathname.endsWith("/bans")) return jsonResponse([{
      user_id: userId, status: "active", reason: "Abuse", expires_at: null, created_at: "2026-12-04T00:00:00.000Z",
    }]);
    if (parsed.pathname.endsWith("/entitlements")) return jsonResponse([{
      user_id: userId, entitlement_type: "vip", status: "grant_pending",
      expires_at: "2026-12-27T00:00:00.000Z", processing_until: "2026-12-17T00:01:00.000Z",
      payload: { lastDeliveryError: "temporary delivery failure" }, updated_at: "2026-12-17T00:00:00.000Z",
    }]);
    throw new Error("Unexpected request: " + parsed.pathname);
  }, { now: () => new Date("2026-12-17T00:00:00.000Z") });
  const [row] = await adapter.listAdminUsers();
  assert.equal(row.uid, "steam_" + steamId64);
  assert.equal(row.role, "admin");
  assert.equal(row.lastIp, "203.0.113.7");
  assert.equal(row.banned, true);
  assert.equal(row.ban.reason, "Abuse");
  assert.equal(row.multiAccount, 2);
  assert.equal(row.vipStatus, "grant_pending");
  assert.equal(row.vipExpiresAt, "2026-12-27T00:00:00.000Z");
  assert.equal(row.vipPermanent, false);
  assert.equal(row.vipProcessingUntil, "2026-12-17T00:01:00.000Z");
  assert.equal(row.vipDeliveryError, "temporary delivery failure");
  assert.equal(calls.length, 4);
});


test("loads Supabase admin user detail with stats, IP history, orders and VIP entitlement", async () => {
  const adapter = makeAdapter(async (url) => {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/app_users")) return jsonResponse([{
      id: userId, steam_id64: steamId64, public_id: "ABCD1234", display_name: "Rusty Player",
      role: "moderator", profile: {}, created_at: "2026-12-01T00:00:00.000Z", disabled_at: null,
    }]);
    if (parsed.pathname.endsWith("/user_access")) return jsonResponse([{
      last_ip: "203.0.113.5", last_ip_at: "2026-12-16T00:00:00.000Z",
      ip_history: [{ ip: "203.0.113.5", firstAt: 1765843200000, lastAt: 1765929600000, count: 2 }],
    }]);
    if (parsed.pathname.endsWith("/bans")) return jsonResponse([]);
    if (parsed.pathname.endsWith("/rust_stats_lifetime")) return jsonResponse([{
      stats: { playtimeSeconds: 3600 }, activity_points: 25, unrewarded_playtime_sec: 60,
    }]);
    if (parsed.pathname.endsWith("/orders")) return jsonResponse([{ id: "order-1", amount: "100", status: "paid", created_at: "2026-12-10T00:00:00.000Z", payload: {} }]);
    if (parsed.pathname.endsWith("/entitlements")) return jsonResponse([{ id: "vip-1", status: "active", expires_at: null, payload: { permanent: true } }]);
    throw new Error("Unexpected request: " + parsed.pathname);
  });
  const detail = await adapter.getAdminUserDetails(steamId64);
  assert.equal(detail.user.role, "moderator");
  assert.equal(detail.user.activityPoints, 25);
  assert.equal(detail.user.playtimeSeconds, 3600);
  assert.equal(detail.user.banned, false);
  assert.equal(detail.ips[0].ip, "203.0.113.5");
  assert.equal(detail.orders[0].id, "order-1");
  assert.equal(detail.user.vip.permanent, true);
});

test("updates a Supabase user role through one atomic RPC", async () => {
  let call;
  const adapter = makeAdapter(async (url, options) => {
    call = { url: String(url), options };
    return jsonResponse({ ok: true, previousRole: "user", role: "moderator" });
  });
  const result = await adapter.updateAppUserRole(steamId64, "moderator", "steam_76561198000000001", "owner");
  assert.deepEqual(result, { previousRole: "user", role: "moderator" });
  assert.equal(new URL(call.url).pathname, "/rest/v1/rpc/admin_update_app_user_role");
  assert.deepEqual(JSON.parse(call.options.body), {
    p_steam_id64: steamId64, p_role: "moderator",
    p_actor_uid: "steam_76561198000000001", p_actor_role: "owner",
  });
});

test("rejects a forbidden role change returned by the atomic RPC", async () => {
  const adapter = makeAdapter(async () => jsonResponse({ ok: false, error: "owner_only" }));
  await assert.rejects(adapter.updateAppUserRole(steamId64, "admin", "steam_76561198000000001", "admin"), /owner_only/);
});

test("creates a Supabase ban and audit entry through one atomic RPC", async () => {
  let call;
  const adapter = makeAdapter(async (url, options) => {
    call = { url: String(url), options };
    return jsonResponse({ ok: true, expiresAt: "2026-12-24T00:00:00.000Z" });
  });
  const result = await adapter.setAdminBan(steamId64, "Cheating", 7, "steam_76561198000000001", "admin");
  assert.equal(result.expiresAt, "2026-12-24T00:00:00.000Z");
  assert.equal(new URL(call.url).pathname, "/rest/v1/rpc/admin_set_app_user_ban");
  assert.deepEqual(JSON.parse(call.options.body), {
    p_steam_id64: steamId64, p_reason: "Cheating", p_days: 7,
    p_actor_uid: "steam_76561198000000001", p_actor_role: "admin",
  });
});

test("revokes a Supabase ban through one atomic RPC", async () => {
  let call;
  const adapter = makeAdapter(async (url, options) => {
    call = { url: String(url), options };
    return jsonResponse({ ok: true, changed: true });
  });
  const result = await adapter.revokeAdminBan(steamId64, "steam_76561198000000001", "owner");
  assert.deepEqual(result, { changed: true });
  assert.equal(new URL(call.url).pathname, "/rest/v1/rpc/admin_revoke_app_user_ban");
  assert.deepEqual(JSON.parse(call.options.body), {
    p_steam_id64: steamId64,
    p_actor_uid: "steam_76561198000000001",
    p_actor_role: "owner",
  });
});

test("links a Discord account through the atomic Supabase RPC", async () => {
  const discordId = "1".repeat(18);
  const guildId = "2".repeat(18);
  const avatarUrl = "https://cdn.discordapp.com/avatars/" + discordId + "/avatar_hash.png?size=128";
  let request;
  const adapter = makeAdapter(async (url, options) => {
    request = { url: String(url), options };
    return jsonResponse({ ok: true, discordId });
  });
  const result = await adapter.linkDiscordAccount(
    steamId64, discordId, "Rusty Player", avatarUrl, "joined", guildId,
  );
  assert.equal(result.ok, true);
  assert.equal(new URL(request.url).pathname, "/rest/v1/rpc/link_discord_account");
  assert.equal(request.options.method, "POST");
  assert.deepEqual(JSON.parse(request.options.body), {
    p_steam_id64: steamId64,
    p_discord_id: discordId,
    p_username: "Rusty Player",
    p_avatar_url: avatarUrl,
    p_guild_join_status: "joined",
    p_guild_id: guildId,
  });
});

test("rejects a Discord identity already linked to another Steam account", async () => {
  const discordId = ["123456789012345", "678"].join("");
  const adapter = makeAdapter(async () => jsonResponse({ ok: false, error: "discord_already_linked" }));
  await assert.rejects(adapter.linkDiscordAccount(
    steamId64, discordId, "Rusty Player", null, "not_configured",
  ), /discord_already_linked/);
});

test("validates Discord link data before calling Supabase", async () => {
  let calls = 0;
  const adapter = makeAdapter(async () => { calls += 1; return jsonResponse({ ok: true }); });
  await assert.rejects(adapter.linkDiscordAccount(
    steamId64, "bad", "Rusty Player", null, "joined",
  ), /invalid_discord_link/);
  assert.equal(calls, 0);
});

test("unlinks Discord from Supabase without replacing unrelated profile fields", async () => {
  const calls = [];
  const discordId = ["123456789012345", "678"].join("");
  const adapter = makeAdapter(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (options.method === "DELETE" || options.method === "PATCH") return new Response(null, { status: 204 });
    return jsonResponse([{
      id: userId,
      profile: {
        locale: "ru", discordId: discordId, discordUsername: "Rusty",
        discordAvatarUrl: null, discordGuildJoinStatus: "joined",
      },
    }]);
  });
  const result = await adapter.unlinkDiscordAccount(steamId64);
  assert.equal(result.ok, true);
  assert.equal(result.discordId, discordId);
  assert.equal(calls[0].options.method, undefined);
  assert.equal(calls[1].options.method, "DELETE");
  assert.match(calls[1].url, /discord_links\?/);
  assert.equal(calls[2].options.method, "PATCH");
  const body = JSON.parse(calls[2].options.body);
  assert.equal(body.profile.locale, "ru");
  assert.equal("discordId" in body.profile, false);
  assert.equal("discordUsername" in body.profile, false);
});
