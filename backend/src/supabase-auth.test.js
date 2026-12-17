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
    if (options.method === "POST") return new Response(null, { status: 201 });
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

test("assigns a unique public ID to a Supabase user and returns the stored value", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (!options.method) return jsonResponse([{ public_id: null }]);
    if (options.method === "PATCH") {
      const body = JSON.parse(options.body);
      assert.match(body.public_id, /^[A-Za-z0-9]{32}$/);
      assert.equal((body.public_id.match(/\d/g) || []).length, 8);
      return jsonResponse([{ public_id: body.public_id }]);
    }
    throw new Error("Unexpected request");
  });
  const publicId = await adapter.ensurePublicId(userId);
  assert.equal(publicId.length, 32);
  assert.match(calls[0].url, /app_users\?/);
  assert.match(calls[1].url, /public_id=is\.null/);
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
      avatar_url: "https://cdn.example/avatar.png", role: "admin",
      created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-02T00:00:00.000Z", disabled_at: null,
    }]);
    if (parsed.pathname.endsWith("/user_access")) return jsonResponse([{
      user_id: userId, last_ip: "203.0.113.7", last_ip_at: "2026-12-03T00:00:00.000Z",
    }]);
    if (parsed.pathname.endsWith("/bans")) return jsonResponse([{
      user_id: userId, status: "active", reason: "Abuse", expires_at: null, created_at: "2026-12-04T00:00:00.000Z",
    }]);
    throw new Error("Unexpected request: " + parsed.pathname);
  }, { now: () => new Date("2026-12-17T00:00:00.000Z") });
  const [row] = await adapter.listAdminUsers();
  assert.equal(row.uid, "steam_" + steamId64);
  assert.equal(row.role, "admin");
  assert.equal(row.lastIp, "203.0.113.7");
  assert.equal(row.banned, true);
  assert.equal(row.ban.reason, "Abuse");
  assert.equal(calls.length, 3);
});
