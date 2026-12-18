import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";

process.env.NODE_ENV = "test";
process.env.FRONTEND_ORIGIN = "https://rusty-lub.online";
process.env.FRONTEND_ORIGINS = "https://rusty-lub.online;https://rusty-lub.ru";
process.env.DISCORD_CLIENT_ID = "test-client-id";
process.env.DISCORD_CLIENT_SECRET = "test-client-secret";
process.env.BACKEND_PUBLIC_URL = "https://auth.example.com";
process.env.FIREBASE_PROJECT_ID = "rustylub-test";
// server.js captures RCON configuration at module initialization.
process.env.RCON_HOST = "rcon.example.com";
process.env.RCON_PORT = "443";
process.env.RCON_PROTOCOL = "wss";
process.env.RCON_PASSWORD = "test-password";

const { parseSteamCommunityXml, app, parseCookies, sha256, steamIdFromClaim, buildSteamOpenIdUrl, verifySteamAssertion, buildDiscordAuthorizeUrl, parseRustServerInfo, sendRconCommand, requestFrontendOrigin, loadPublicStatsConsents, buildActivityRewardPatch, buildPublicProfilePayload } =
  await import("./server.js");


test("private profiles expose only ID, name, avatar and clan", () => {
  const profile = {
    publicId: "RL-000001",
    displayName: "Player",
    avatarUrl: "https://example.com/avatar.png",
    profileVisibility: "private",
    discordUsername: "private-discord",
    createdAt: "2026-01-01T00:00:00.000Z",
    vip: { active: true },
  };
  const payload = buildPublicProfilePayload(profile, { name: "Clan", tag: "CLN" });
  assert.deepEqual(Object.keys(payload).sort(), ["avatarUrl", "clan", "displayName", "profileVisibility", "publicId"].sort());
  assert.equal(payload.publicId, "RL-000001");
  assert.equal(payload.displayName, "Player");
  assert.equal(payload.avatarUrl, "https://example.com/avatar.png");
  assert.equal(payload.clan.name, "Clan");
});

test("public profiles retain their public profile fields", () => {
  const profile = {
    publicId: "RL-000002",
    displayName: "Player",
    avatarUrl: "https://example.com/avatar.png",
    profileVisibility: "public",
    discordUsername: "player#0001",
    createdAt: "2026-01-01T00:00:00.000Z",
    vip: { active: true },
  };
  const payload = buildPublicProfilePayload(profile, null);
  assert.equal(payload.discordUsername, "player#0001");
  assert.equal(payload.createdAt, profile.createdAt);
  assert.deepEqual(payload.vip, profile.vip);
});

test("accepts a canonical SteamID64 claimed_id", () => {
  assert.equal(
    steamIdFromClaim("https://steamcommunity.com/openid/id/76561198000000000"),
    "76561198000000000",
  );
});

test("rejects a claimed_id from a different host", () => {
  assert.throws(() => steamIdFromClaim("https://evil.example/openid/id/76561198000000000"));
});

test("rejects malformed and out-of-range Steam IDs", () => {
  assert.throws(() => steamIdFromClaim("https://steamcommunity.com/openid/id/12345"));
  assert.throws(() => steamIdFromClaim("https://steamcommunity.com/openid/id/76561190000000000"));
});

test("builds a Steam OpenID request with an exact callback-bound state", () => {
  const url = new URL(buildSteamOpenIdUrl("state-test"));
  assert.equal(url.origin + url.pathname, "https://steamcommunity.com/openid/login");
  assert.equal(url.searchParams.get("openid.mode"), "checkid_setup");
  assert.equal(
    url.searchParams.get("openid.return_to"),
    "https://auth.example.com/auth/steam/callback?state=state-test",
  );
  assert.equal(url.searchParams.get("openid.realm"), "https://auth.example.com");
});

test("does not accept arbitrary callback origins from request input", () => {
  assert.equal(buildSteamOpenIdUrl("abc").includes("evil.example"), false);
});

test("parses valid cookies and safely ignores malformed percent escapes", () => {
  assert.deepEqual(parseCookies("a=hello%20world; bad=%E0%A4%A; rustylub_steam_state=abc"), {
    a: "hello world",
    rustylub_steam_state: "abc",
  });
});

test("hashes one-time exchange codes deterministically", () => {
  assert.equal(sha256("sample-code"), sha256("sample-code"));
  assert.notEqual(sha256("sample-code"), "sample-code");
});

test("rejects an OpenID response with a mismatched state before network verification", async () => {
  const params = new URLSearchParams({
    state: "wrong-state",
    "openid.ns": "http://specs.openid.net/auth/2.0",
    "openid.mode": "id_res",
  });
  await assert.rejects(verifySteamAssertion(params, "expected-state"), /State mismatch/);
});

test("Steam OpenID verifier supports the bridge callback URL and atomic nonce store", async () => {
  const state = "bridge-state-test";
  const returnTo = "https://auth.example.com/auth/steam/oauth/callback?state=" + state;
  const nonce = new Date().toISOString().slice(0, 19) + "Z/steam-nonce-test";
  const signed = "claimed_id,identity,return_to,op_endpoint,response_nonce,assoc_handle";
  const params = new URLSearchParams({
    state,
    "openid.ns": "http://specs.openid.net/auth/2.0",
    "openid.mode": "id_res",
    "openid.op_endpoint": "https://steamcommunity.com/openid/login",
    "openid.return_to": returnTo,
    "openid.claimed_id": "https://steamcommunity.com/openid/id/76561198000000000",
    "openid.identity": "https://steamcommunity.com/openid/id/76561198000000000",
    "openid.response_nonce": nonce,
    "openid.assoc_handle": "test-association",
    "openid.signed": signed,
    "openid.sig": "test-signature",
  });
  const previousFetch = globalThis.fetch;
  let consumedNonce = "";
  globalThis.fetch = async (_url, options) => {
    assert.match(String(options.body), /openid.mode=check_authentication/);
    return new Response("is_valid:true\n", { status: 200 });
  };
  try {
    const steamId64 = await verifySteamAssertion(params, state, {
      returnTo,
      consumeNonce: async (value) => { consumedNonce = value; },
    });
    assert.equal(steamId64, "76561198000000000");
    assert.equal(consumedNonce, nonce);
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("builds Discord OAuth URL with the exact callback and identify-only scope", () => {
  const url = new URL(buildDiscordAuthorizeUrl("discord-state"));
  assert.equal(url.origin + url.pathname, "https://discord.com/oauth2/authorize");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("redirect_uri"), "https://auth.example.com/auth/discord/callback");
  assert.equal(url.searchParams.get("scope"), "identify");
  assert.equal(url.searchParams.get("state"), "discord-state");
});

test("parses the Rust serverinfo player counts from RCON", () => {
  assert.deepEqual(parseRustServerInfo('{"Players":17,"MaxPlayers":200}'), {
    online: true,
    players: 17,
    maxPlayers: 200,
  });
});

test("rejects malformed, incomplete or impossible Rust serverinfo counts", () => {
  assert.throws(() => parseRustServerInfo("not-json"), /not JSON/);
  assert.throws(() => parseRustServerInfo('{"Players":1}'), /player counts/);
  assert.throws(() => parseRustServerInfo('{"Players":-1,"MaxPlayers":200}'), /invalid player counts/);
  assert.throws(() => parseRustServerInfo('{"Players":1.5,"MaxPlayers":200}'), /invalid player counts/);
  assert.throws(() => parseRustServerInfo('{"Players":201,"MaxPlayers":200}'), /invalid player counts/);
  assert.throws(() => parseRustServerInfo('{"Players":0,"MaxPlayers":0}'), /invalid player counts/);
  assert.deepEqual(parseRustServerInfo('{"Players":"0","MaxPlayers":"200"}'), {
    online: true,
    players: 0,
    maxPlayers: 200,
  });
});


test("returns only the RCON response matching the generated identifier", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  class RespondingWebSocket extends EventTarget {
    constructor(url) {
      super();
      this.url = url;
      queueMicrotask(() => this.dispatchEvent(new Event("open")));
    }
    send(payload) {
      const { Identifier } = JSON.parse(payload);
      queueMicrotask(() => {
        const unrelated = new Event("message");
        Object.defineProperty(unrelated, "data", {
          value: JSON.stringify({ Identifier: Identifier + 1, Message: "unrelated" }),
        });
        this.dispatchEvent(unrelated);
        const matching = new Event("message");
        Object.defineProperty(matching, "data", {
          value: JSON.stringify({ Identifier, Message: "serverinfo response" }),
        });
        this.dispatchEvent(matching);
      });
    }
    close() { this.dispatchEvent(new Event("close")); }
  }
  globalThis.WebSocket = RespondingWebSocket;
  try {
    assert.equal(await sendRconCommand("say test"), "serverinfo response");
  } finally {
    if (previous) Object.defineProperty(globalThis, "WebSocket", previous);
    else delete globalThis.WebSocket;
  }
});

test("rejects an RCON request when WebSocket closes before returning a response", async () => {
  const previous = {
    host: process.env.RCON_HOST,
    port: process.env.RCON_PORT,
    protocol: process.env.RCON_PROTOCOL,
    password: process.env.RCON_PASSWORD,
    websocket: Object.getOwnPropertyDescriptor(globalThis, "WebSocket"),
  };
  class ClosingWebSocket extends EventTarget {
    static instance;
    constructor(url) {
      super();
      this.url = url;
      ClosingWebSocket.instance = this;
      queueMicrotask(() => this.dispatchEvent(new Event("open")));
    }
    send() {}
    close() { this.dispatchEvent(new Event("close")); }
  }

  process.env.RCON_HOST = "rcon.example.com";
  process.env.RCON_PORT = "443";
  process.env.RCON_PROTOCOL = "wss";
  process.env.RCON_PASSWORD = "test-password";
  globalThis.WebSocket = ClosingWebSocket;
  try {
    const pending = sendRconCommand("say test");
    await Promise.resolve();
    ClosingWebSocket.instance.close();
    await assert.rejects(pending, /RCON connection closed before a response/);
  } finally {
    for (const [key, value] of Object.entries({
      RCON_HOST: previous.host,
      RCON_PORT: previous.port,
      RCON_PROTOCOL: previous.protocol,
      RCON_PASSWORD: previous.password,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (previous.websocket) Object.defineProperty(globalThis, "WebSocket", previous.websocket);
    else delete globalThis.WebSocket;
  }
});

test("preserves the RCON timeout error when closing the timed-out socket", async () => {
  const previous = {
    host: process.env.RCON_HOST,
    port: process.env.RCON_PORT,
    protocol: process.env.RCON_PROTOCOL,
    password: process.env.RCON_PASSWORD,
    websocket: Object.getOwnPropertyDescriptor(globalThis, "WebSocket"),
  };
  class SilentWebSocket extends EventTarget {
    constructor(url) { super(); this.url = url; }
    send() {}
    close() { this.dispatchEvent(new Event("close")); }
  }
  process.env.RCON_HOST = "rcon.example.com";
  process.env.RCON_PORT = "443";
  process.env.RCON_PROTOCOL = "wss";
  process.env.RCON_PASSWORD = "test-password";
  globalThis.WebSocket = SilentWebSocket;
  try {
    await assert.rejects(sendRconCommand("say timeout-test", 100), /RCON command timed out/);
  } finally {
    for (const [key, value] of Object.entries({
      RCON_HOST: previous.host,
      RCON_PORT: previous.port,
      RCON_PROTOCOL: previous.protocol,
      RCON_PASSWORD: previous.password,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (previous.websocket) Object.defineProperty(globalThis, "WebSocket", previous.websocket);
    else delete globalThis.WebSocket;
  }
});

test("accepts CORS preflight from the secondary independent frontend domain", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/vip/config`, {
      method: "OPTIONS", headers: { Origin: "https://rusty-lub.ru" },
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("access-control-allow-origin"), "https://rusty-lub.ru");
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("allows X-Site-Id on authenticated CMS CORS preflight", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/cms/pages`, {
      method: "OPTIONS",
      headers: { Origin: "https://rusty-lub.online", "Access-Control-Request-Headers": "authorization,content-type,x-site-id" },
    });
    assert.equal(response.status, 204);
    assert.match(response.headers.get("access-control-allow-headers") || "", /X-Site-Id/i);
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("rejects a Steam login return origin outside the configured allowlist", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/auth/steam?origin=https%3A%2F%2Fevil.example`);
    assert.equal(response.status, 400);
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("serves the Cloud Run compatible health endpoint", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
  } finally {
    if (server.listening) {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  }
});

test("rejects Discord OAuth form posts from origins outside the allowlist", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/auth/discord/start`, {
      method: "POST",
      headers: { Origin: "https://evil.example", "Content-Type": "application/x-www-form-urlencoded" },
      body: "idToken=invalid",
    });
    assert.equal(response.status, 403);
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("accepts Discord OAuth form posts only from the secondary frontend origin", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/auth/discord/start`, {
      method: "POST",
      headers: { Origin: "https://rusty-lub.ru", "Content-Type": "application/x-www-form-urlencoded" },
      body: "idToken=invalid", redirect: "manual",
    });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "https://rusty-lub.ru/account?discordError=unauthorized");
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("allows a Discord form navigation without Origin to use the configured frontend fallback", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/auth/discord/start`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "idToken=invalid",
      redirect: "manual",
    });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "https://rusty-lub.online/account?discordError=unauthorized");
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("resolves only the configured frontend domains for API origin checks", () => {
  assert.equal(requestFrontendOrigin({ headers: { origin: "https://rusty-lub.ru" } }), "https://rusty-lub.ru");
  assert.equal(requestFrontendOrigin({ headers: { origin: "https://rusty-lub.online" } }), "https://rusty-lub.online");
  assert.equal(requestFrontendOrigin({ headers: { origin: "https://evil.example" } }), null);
});


test("support chat endpoints require an authenticated Steam session and trusted frontend origin", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const trusted = { Origin: "https://rusty-lub.online" };
    const requests = [
      { path: "/me/support/chats?type=user", method: "GET" },
      { path: "/me/support/chats", method: "POST", body: { subject: "Support", message: "Help" } },
      { path: "/me/support/chats/00000000-0000-0000-0000-000000000001", method: "GET" },
      { path: "/me/support/chats/00000000-0000-0000-0000-000000000001/messages", method: "POST", body: { message: "Reply" } },
    ];
    for (const request of requests) {
      const response = await fetch(base + request.path, {
        method: request.method,
        headers: { ...trusted, ...(request.body ? { "Content-Type": "application/json" } : {}) },
        ...(request.body ? { body: JSON.stringify(request.body) } : {}),
      });
      assert.equal(response.status, 401, request.method + " " + request.path);
    }
    const foreign = await fetch(base + "/me/support/chats?type=user", { headers: { Origin: "https://evil.example" } });
    assert.equal(foreign.status, 403);
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("own statistics require a Steam sign-in", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/me/player-stats`);
    assert.equal(response.status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("public leaderboard consent cannot be read or changed without Steam sign-in", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const base = `http://127.0.0.1:${address.port}`;
    const headers = { Origin: "https://rusty-lub.online" };
    const read = await fetch(base + "/me/player-stats/public-consent", { headers });
    assert.equal(read.status, 401);
    const update = await fetch(base + "/me/player-stats/public-consent", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(update.status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("reads a Steam community profile without an API key", () => {
  const xml = "<profile><steamID64>76561198000000000</steamID64><steamID><![CDATA[Seo Rusty]]></steamID><avatarFull><![CDATA[https://avatars.steamstatic.com/abc_full.jpg]]></avatarFull></profile>";
  assert.deepEqual(parseSteamCommunityXml(xml, "76561198000000000"), { displayName: "Seo Rusty", avatarUrl: "https://avatars.steamstatic.com/abc_full.jpg" });
  assert.equal(parseSteamCommunityXml(xml, "76561198000000001"), null);
  assert.equal(parseSteamCommunityXml("<profile><steamID64>76561198000000000</steamID64><steamID>X</steamID><avatarFull>http://insecure/x.jpg</avatarFull></profile>", "76561198000000000").avatarUrl, null);
});

test("cms and promo routes refuse anonymous and foreign-origin requests", async () => {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const origin = { Origin: "https://rusty-lub.online" };
    assert.equal((await fetch(base + "/cms/overview")).status, 403);
    assert.equal((await fetch(base + "/cms/overview", { headers: origin })).status, 401);
    assert.equal((await fetch(base + "/cms/users", { headers: { ...origin, Authorization: "Bearer fake" } })).status, 401);
    assert.equal((await fetch(base + "/cms/promos", { method: "POST", headers: { ...origin, "Content-Type": "application/json" }, body: "{}" })).status, 401);
    assert.equal((await fetch(base + "/promo/check?code=ABC")).status, 403);
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("signed-in requests are not rejected when the ban lookup cannot reach Firestore", async () => {
  // The owner allowlist is checked before any Firestore access.
  const { hasActiveBan } = await import("./server.js");
  assert.equal(await hasActiveBan("steam_76561199180387602"), false);
});


test("loads public stats consents with one batched Firestore read", async () => {
  let batchCalls = 0;
  const ids = ["76561198000000000", "76561198000000001", "76561198000000002"];
  const fakeDb = {
    collection(name) {
      assert.equal(name, "publicStatsConsents");
      return { doc: (id) => ({ id }) };
    },
    async getAll(...refs) {
      batchCalls += 1;
      return refs.map((ref, index) => ({
        exists: index !== 2,
        data: () => ({ enabled: index === 0 }),
      }));
    },
  };

  const consents = await loadPublicStatsConsents(fakeDb, ids);
  assert.equal(batchCalls, 1);
  assert.deepEqual([...consents], [
    [ids[0], true],
    [ids[1], false],
    [ids[2], false],
  ]);

  const empty = await loadPublicStatsConsents(fakeDb, []);
  assert.equal(empty.size, 0);
  assert.equal(batchCalls, 1);
});


test("builds activity-point fields into the lifetime stats write", () => {
  const fieldValue = {
    increment: (amount) => ({ increment: amount }),
    serverTimestamp: () => "server-time",
  };
  const result = buildActivityRewardPatch(
    { unrewardedPlaytimeSec: 3_590 },
    30,
    { baseRate: 100, multiplier: 1.5 },
    fieldValue,
  );

  assert.deepEqual(result.reward, {
    hoursToReward: 1,
    amount: 150,
    unrewardedPlaytimeSec: 20,
  });
  assert.deepEqual(result.patch, {
    unrewardedPlaytimeSec: 20,
    activityPoints: { increment: 150 },
    activityPointsUpdatedAt: "server-time",
  });
});
