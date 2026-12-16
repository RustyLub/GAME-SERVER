import test from "node:test";
import assert from "node:assert/strict";
import { createPrivateAccessTools } from "./private-access.js";

function request(method = "GET") {
  return { method, path: "/public/example", headers: {}, ip: "203.0.113.8", socket: {} };
}

function response() {
  return {
    code: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
    on() {},
  };
}

test("caches a negative IP-block lookup for subsequent requests", async () => {
  let reads = 0;
  const tools = createPrivateAccessTools({
    db: { collection: () => ({ doc: () => ({ get: async () => { reads++; return { exists: false }; } }) }) },
    FieldValue: {}, Timestamp: {}, secret: "test-secret",
    authenticatedSteamUid: async () => { throw new Error("no session"); },
  });
  let nextCount = 0;
  await tools.blockMiddleware(request(), response(), () => { nextCount++; });
  await tools.blockMiddleware(request(), response(), () => { nextCount++; });
  assert.equal(reads, 1);
  assert.equal(nextCount, 2);
});

test("fails open rather than returning 503 when Firestore quota is exhausted", async () => {
  const tools = createPrivateAccessTools({
    db: { collection: () => ({ doc: () => ({ get: async () => { const error = new Error("Quota exceeded"); error.code = 8; throw error; } }) }) },
    FieldValue: {}, Timestamp: {}, secret: "test-secret",
    authenticatedSteamUid: async () => { throw new Error("no session"); },
  });
  const res = response();
  let nextCount = 0;
  await tools.blockMiddleware(request(), res, () => { nextCount++; });
  assert.equal(nextCount, 1);
  assert.equal(res.code, 200);
  assert.notEqual(res.body?.error, "security_check_unavailable");
});

test("does not create private access log writes for routine GET requests", () => {
  const tools = createPrivateAccessTools({
    db: {}, FieldValue: {}, Timestamp: {}, secret: "test-secret",
    authenticatedSteamUid: async () => { throw new Error("no session"); },
  });
  let registered = false;
  let nextCount = 0;
  tools.trackingMiddleware(request("GET"), { on: () => { registered = true; } }, () => { nextCount++; });
  assert.equal(registered, false);
  assert.equal(nextCount, 1);
});
