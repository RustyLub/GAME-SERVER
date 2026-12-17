import test from "node:test";
import assert from "node:assert/strict";
import { ensureSupabaseSteamProvider } from "./supabase-steam-provider.js";

const config = {
  projectUrl: "https://example.supabase.co",
  secretKey: "server-secret",
  clientId: "rustylub-steam-client",
  clientSecret: "client-secret",
  authorizationUrl: "https://backend.example/auth/steam/oauth/authorize",
  tokenUrl: "https://backend.example/auth/steam/oauth/token",
  userinfoUrl: "https://backend.example/auth/steam/oauth/userinfo",
};

function response(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
  };
}

test("creates the Steam custom OAuth provider when absent", async () => {
  const calls = [];
  const result = await ensureSupabaseSteamProvider({
    ...config,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return calls.length === 1
        ? response(200, { providers: [] })
        : response(201, { identifier: "custom:steam" });
    },
  });
  assert.equal(result.action, "created");
  assert.equal(calls[1].options.method, "POST");
  const body = JSON.parse(calls[1].options.body);
  assert.equal(body.identifier, "custom:steam");
  assert.equal(body.email_optional, true);
  assert.equal(body.pkce_enabled, true);
  assert.deepEqual(body.scopes, ["profile"]);
});

test("updates the existing Steam custom OAuth provider", async () => {
  const calls = [];
  const result = await ensureSupabaseSteamProvider({
    ...config,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return calls.length === 1
        ? response(200, { providers: [{ identifier: "custom:steam" }] })
        : response(200, { identifier: "custom:steam" });
    },
  });
  assert.equal(result.action, "updated");
  assert.equal(calls[1].options.method, "PUT");
  assert.match(calls[1].url, /custom:steam$/);
});

test("does not include secret values in provider setup errors", async () => {
  await assert.rejects(
    ensureSupabaseSteamProvider({
      ...config,
      fetchImpl: async () => response(401, { message: "unauthorized" }),
    }),
    (error) => {
      assert.match(error.message, /401/);
      assert.equal(error.message.includes(config.secretKey), false);
      assert.equal(error.message.includes(config.clientSecret), false);
      return true;
    },
  );
});
