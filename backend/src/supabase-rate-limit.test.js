import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseRateLimiter } from "./supabase-rate-limit.js";

test("uses the atomic Supabase RPC with a hashed client key", async () => {
  let request;
  const limiter = createSupabaseRateLimiter({
    projectUrl: "https://project.supabase.co/",
    secretKey: "sb_secret_test",
    limiterName: "steam-auth-start",
    windowMs: 600000,
    max: 10,
    hashKey: "a".repeat(32),
    now: () => 1800000000000,
    fetchImpl: async (url, options) => {
      request = { url: String(url), options };
      return new Response("true", { status: 200 });
    },
  });
  assert.equal(await limiter("203.0.113.8"), true);
  assert.equal(request.url, "https://project.supabase.co/rest/v1/rpc/consume_rate_limit");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.apikey, "sb_secret_test");
  const body = JSON.parse(request.options.body);
  assert.equal(body.p_limiter_name, "steam-auth-start");
  assert.equal(body.p_window_ms, 600000);
  assert.equal(body.p_max_requests, 10);
  assert.equal(body.p_now, "2027-01-15T08:00:00.000Z");
  assert.match(body.p_bucket_key, /^[0-9a-f]{64}$/);
  assert.notEqual(body.p_bucket_key, "203.0.113.8");
});

test("rejects a malformed RPC response and fails on database errors", async () => {
  const base = {
    projectUrl: "https://project.supabase.co",
    secretKey: "sb_secret_test",
    limiterName: "steam-auth-start",
    windowMs: 600000,
    max: 10,
    hashKey: "a".repeat(32),
  };
  const malformed = createSupabaseRateLimiter({
    ...base,
    fetchImpl: async () => new Response('"yes"', { status: 200 }),
  });
  await assert.rejects(malformed("203.0.113.8"), /supabase_rate_limit_invalid_response/);
  const unavailable = createSupabaseRateLimiter({
    ...base,
    fetchImpl: async () => new Response("{}", { status: 503 }),
  });
  await assert.rejects(unavailable("203.0.113.8"), /supabase_rate_limit_failed/);
});

test("does not call Supabase for an empty client key", async () => {
  let calls = 0;
  const limiter = createSupabaseRateLimiter({
    projectUrl: "https://project.supabase.co",
    secretKey: "sb_secret_test",
    limiterName: "steam-auth-start",
    windowMs: 600000,
    max: 10,
    hashKey: "a".repeat(32),
    fetchImpl: async () => { calls += 1; return new Response("true"); },
  });
  assert.equal(await limiter("  "), false);
  assert.equal(calls, 0);
});
