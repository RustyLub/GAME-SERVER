import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { once } from "node:events";
import { registerSteamOAuthBridge, steamOAuthInternals } from "./steam-oauth-bridge.js";

const STEAM_ID = "76561198000000000";
const CLIENT_ID = "rustylub-supabase-test";
const CLIENT_SECRET = "test-client-secret";
const REDIRECT_URI = "https://project.supabase.co/auth/v1/callback";
const BACKEND_URL = "https://auth.example.com";

function createStorage() {
  const transactions = new Map();
  const nonces = new Set();
  const codes = new Map();
  const tokens = new Map();
  return {
    transactions, nonces, codes, tokens,
    async insertTransaction(row) { transactions.set(row.state_hash, row); },
    async consumeTransaction(hash, now) {
      const row = transactions.get(hash);
      if (!row || Date.parse(row.expires_at) <= Date.parse(now)) return [];
      transactions.delete(hash);
      return [row];
    },
    async insertNonce(hash) {
      if (nonces.has(hash)) {
        const error = new Error("duplicate nonce");
        error.status = 409;
        throw error;
      }
      nonces.add(hash);
    },
    async insertCode(row) { codes.set(row.code_hash, row); },
    async consumeCode(hash, redirectUri, now) {
      const row = codes.get(hash);
      if (!row || row.redirect_uri !== redirectUri || Date.parse(row.expires_at) <= Date.parse(now)) return [];
      codes.delete(hash);
      return [row];
    },
    async insertAccessToken(row) { tokens.set(row.token_hash, row); },
    async getAccessToken(hash, now) {
      const row = tokens.get(hash);
      return row && Date.parse(row.expires_at) > Date.parse(now) ? [{ steam_id64: row.steam_id64 }] : [];
    },
  };
}

async function startBridge(storage, overrides = {}) {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json());
  registerSteamOAuthBridge(app, {
    storage,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    backendPublicUrl: BACKEND_URL,
    verifySteamAssertion: async (_params, state, options) => {
      assert.equal(typeof state, "string");
      await options.consumeNonce("2026-12-17T00:00:00Zunique-steam-nonce");
      return STEAM_ID;
    },
    hasActiveBan: async () => false,
    getSteamProfile: async () => ({ displayName: "Rusty Player", avatarUrl: "https://avatars.steamstatic.com/example.jpg" }),
    randomBytes: (() => {
      let counter = 0;
      return (size) => Buffer.alloc(size, ++counter);
    })(),
    ...overrides,
  });
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  return {
    base,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

test("Steam OAuth authorize enforces the shared attempt limit", async () => {
  const storage = createStorage();
  const server = await startBridge(storage, { authorizeRateLimit: async () => false });
  try {
    const response = await fetch(server.base + "/auth/steam/oauth/authorize", { redirect: "manual" });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "600");
    assert.deepEqual(await response.json(), { error: "too_many_login_attempts" });
    assert.equal(storage.transactions.size, 0);
  } finally {
    await server.close();
  }
});

test("Steam OAuth authorize fails closed when the shared attempt limiter is unavailable", async () => {
  const storage = createStorage();
  const server = await startBridge(storage, {
    authorizeRateLimit: async () => { throw new Error("rate_limit_unavailable"); },
  });
  try {
    const response = await fetch(server.base + "/auth/steam/oauth/authorize", { redirect: "manual" });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "temporarily_unavailable" });
    assert.equal(storage.transactions.size, 0);
  } finally {
    await server.close();
  }
});

test("Steam OAuth bridge completes authorization, PKCE exchange and userinfo", async () => {
  const storage = createStorage();
  const server = await startBridge(storage);
  const verifier = "verifier-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDE";
  const challenge = steamOAuthInternals.pkceChallenge(verifier);
  try {
    const authorize = await fetch(server.base + "/auth/steam/oauth/authorize?" + new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      state: "supabase-state-123",
      code_challenge: challenge,
      code_challenge_method: "S256",
    }), { redirect: "manual" });
    assert.equal(authorize.status, 302);
    const steamUrl = new URL(authorize.headers.get("location"));
    assert.equal(steamUrl.origin + steamUrl.pathname, "https://steamcommunity.com/openid/login");
    const bridgeState = steamUrl.searchParams.get("openid.return_to").split("state=")[1];
    assert.ok(bridgeState);
    assert.equal(storage.transactions.size, 1);

    const callback = await fetch(server.base + "/auth/steam/oauth/callback?" + new URLSearchParams({
      state: bridgeState,
      "openid.ns": "http://specs.openid.net/auth/2.0",
      "openid.mode": "id_res",
    }), { redirect: "manual" });
    assert.equal(callback.status, 303);
    const supabaseCallback = new URL(callback.headers.get("location"));
    assert.equal(supabaseCallback.origin + supabaseCallback.pathname, REDIRECT_URI);
    assert.equal(supabaseCallback.searchParams.get("state"), "supabase-state-123");
    const code = supabaseCallback.searchParams.get("code");
    assert.ok(code);
    assert.equal(storage.codes.size, 1);

    const tokenResponse = await fetch(server.base + "/auth/steam/oauth/token", {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(CLIENT_ID + ":" + CLIENT_SECRET).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: verifier,
      }),
    });
    assert.equal(tokenResponse.status, 200);
    const token = await tokenResponse.json();
    assert.equal(token.token_type, "Bearer");
    assert.equal(token.expires_in, 300);
    assert.ok(token.access_token);
    assert.equal(storage.codes.size, 0);

    const userinfo = await fetch(server.base + "/auth/steam/oauth/userinfo", {
      headers: { Authorization: "Bearer " + token.access_token },
    });
    assert.equal(userinfo.status, 200);
    assert.deepEqual(await userinfo.json(), {
      sub: STEAM_ID,
      name: "Rusty Player",
      picture: "https://avatars.steamstatic.com/example.jpg",
    });
  } finally {
    await server.close();
  }
});

test("Steam OAuth bridge rejects wrong PKCE verifier and consumes the code once", async () => {
  const storage = createStorage();
  const server = await startBridge(storage);
  const verifier = "verifier-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDE";
  try {
    const authorize = await fetch(server.base + "/auth/steam/oauth/authorize?" + new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      state: "state-two",
      code_challenge: steamOAuthInternals.pkceChallenge(verifier),
      code_challenge_method: "S256",
    }), { redirect: "manual" });
    const steamUrl = new URL(authorize.headers.get("location"));
    const bridgeState = new URL(steamUrl.searchParams.get("openid.return_to")).searchParams.get("state");
    const callback = await fetch(server.base + "/auth/steam/oauth/callback?" + new URLSearchParams({ state: bridgeState }), { redirect: "manual" });
    const code = new URL(callback.headers.get("location")).searchParams.get("code");

    const exchange = (codeVerifier) => fetch(server.base + "/auth/steam/oauth/token", {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(CLIENT_ID + ":" + CLIENT_SECRET).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, code_verifier: codeVerifier }),
    });
    const rejected = await exchange(verifier + "wrong");
    assert.equal(rejected.status, 400);
    const replay = await exchange(verifier);
    assert.equal(replay.status, 400);
  } finally {
    await server.close();
  }
});

test("Steam OAuth bridge rejects unregistered callback URLs and invalid client credentials", async () => {
  const storage = createStorage();
  const server = await startBridge(storage);
  try {
    const invalid = await fetch(server.base + "/auth/steam/oauth/authorize?" + new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: "https://attacker.example/callback",
      response_type: "code",
      state: "state-three",
      code_challenge: "A".repeat(43),
      code_challenge_method: "S256",
    }));
    assert.equal(invalid.status, 400);

    const token = await fetch(server.base + "/auth/steam/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: "invalid", redirect_uri: REDIRECT_URI, code_verifier: "A".repeat(43), client_id: CLIENT_ID, client_secret: "wrong" }),
    });
    assert.equal(token.status, 401);
  } finally {
    await server.close();
  }
});

test("Steam identity validation rejects malformed and out-of-range SteamID64 values", () => {
  assert.equal(steamOAuthInternals.validSteamId64(STEAM_ID), true);
  assert.equal(steamOAuthInternals.validSteamId64("12345"), false);
  assert.equal(steamOAuthInternals.validSteamId64("76561190000000000"), false);
});

test("Steam OAuth userinfo refuses an account that becomes banned after token issuance", async () => {
  const storage = createStorage();
  const token = "opaque-test-access-token-12345678901234567890";
  storage.tokens.set(steamOAuthInternals.sha256(token), {
    steam_id64: STEAM_ID,
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  });
  const server = await startBridge(storage, { hasActiveBan: async () => true });
  try {
    const response = await fetch(server.base + "/auth/steam/oauth/userinfo", {
      headers: { Authorization: "Bearer " + token },
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "access_denied" });
  } finally {
    await server.close();
  }
});
