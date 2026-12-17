import test from "node:test";
import assert from "node:assert/strict";
import { createCarbonVipBridge, createStaleSafeSnapshotCache, isValidCarbonAck } from "./carbon-vip.js";

class FakeTimestamp {
  constructor(value) { this.value = value; }
  toMillis() { return this.value; }
  toDate() { return new Date(this.value); }
}

function createMemoryFirestore(seed = {}, { failExpiryQuery = false, failPendingQuery = false } = {}) {
  const store = new Map();
  for (const [collection, docs] of Object.entries(seed)) {
    for (const [id, data] of Object.entries(docs)) store.set(collection + "/" + id, { ...data });
  }
  const deleteValue = Symbol("delete");
  const FieldValue = {
    serverTimestamp: () => new FakeTimestamp(Date.now()),
    delete: () => deleteValue,
  };
  const Timestamp = { fromMillis: (value) => new FakeTimestamp(value) };
  let pendingQueryAttempts = 0;

  class Ref {
    constructor(collection, id) { this.collection = collection; this.id = id; this.key = collection + "/" + id; }
    async get() {
      const value = store.get(this.key);
      return { exists: value !== undefined, data: () => value, id: this.id, ref: this };
    }
    async set(value, options = {}) {
      const current = options.merge ? (store.get(this.key) || {}) : {};
      store.set(this.key, apply(current, value));
    }
    async update(value) {
      if (!store.has(this.key)) throw new Error("missing document");
      store.set(this.key, apply(store.get(this.key), value));
    }
  }

  function apply(current, updates) {
    const next = { ...current };
    for (const [key, value] of Object.entries(updates)) {
      if (value === deleteValue) delete next[key];
      else next[key] = value;
    }
    return next;
  }

  class Query {
    constructor(collection, filters = [], max = 1000) { this.collection = collection; this.filters = filters; this.max = max; }
    where(field, op, value) { return new Query(this.collection, [...this.filters, [field, op, value]], this.max); }
    limit(value) { return new Query(this.collection, this.filters, value); }
    async get() {
      if (this.filters.some(([field, op]) => field === "status" && op === "in")) {
        pendingQueryAttempts += 1;
        if (failPendingQuery) throw new Error("RESOURCE_EXHAUSTED: Quota exceeded");
      }
      if (failExpiryQuery && this.filters.some(([field]) => field === "expiresAt")) {
        throw new Error("FAILED_PRECONDITION: missing composite index");
      }
      const docs = [];
      for (const [key, data] of store.entries()) {
        if (!key.startsWith(this.collection + "/")) continue;
        const matches = this.filters.every(([field, op, expected]) => {
          const actual = data[field];
          const a = typeof actual?.toMillis === "function" ? actual.toMillis() : actual;
          const b = typeof expected?.toMillis === "function" ? expected.toMillis() : expected;
          if (op === "==") return a === b;
          if (op === "<=") return a <= b;
          if (op === ">") return a > b;
          if (op === "in") return expected.includes(a);
          return false;
        });
        if (matches) docs.push({ id: key.slice(this.collection.length + 1), ref: new Ref(this.collection, key.slice(this.collection.length + 1)), data: () => data });
        if (docs.length >= this.max) break;
      }
      return { docs };
    }
  }

  const db = {
    collection: (name) => ({
      doc: (id) => new Ref(name, id),
      where: (field, op, value) => new Query(name).where(field, op, value),
    }),
    runTransaction: async (callback) => callback({
      get: (ref) => ref.get(),
      update: (ref, value) => ref.update(value),
      set: (ref, value, options) => ref.set(value, options),
    }),
  };
  return { db, FieldValue, Timestamp, store, getPendingQueryAttempts: () => pendingQueryAttempts };
}

test("Carbon acknowledgement schema rejects malformed or unsupported jobs", () => {
  const valid = { type: "grant", id: "steam_76561198000000000", leaseToken: "3fa85f64-5717-4562-b3fc-2c963f66afa6", success: true };
  assert.equal(isValidCarbonAck(valid), true);
  assert.equal(isValidCarbonAck({ ...valid, type: "delete" }), false);
  assert.equal(isValidCarbonAck({ ...valid, leaseToken: "bad" }), false);
  assert.equal(isValidCarbonAck({ ...valid, success: "true" }), false);
});

test("Carbon bridge leases a paid grant, acknowledges it, syncs active records and expires it", async () => {
  let clock = 1_800_000_000_000;
  const steamId64 = "76561198000000000";
  const expiry = clock + 14 * 24 * 60 * 60 * 1000;
  const { db, FieldValue, Timestamp, store } = createMemoryFirestore({
    entitlements: {
      ["steam_" + steamId64]: {
        steamId64,
        userId: "steam_" + steamId64,
        orderId: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        lastOrderId: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        status: "grant_pending",
        expiresAt: new FakeTimestamp(expiry),
      },
    },
  });
  let tokenIndex = 0;
  const bridge = createCarbonVipBridge({
    db, FieldValue, Timestamp, now: () => clock,
    // Every lease (including retries) needs a fresh, valid UUID.
    createToken: () => {
      tokenIndex += 1;
      return String(tokenIndex).padStart(8, "0") + "-5717-4562-b3fc-2c963f66afa6";
    },
  });

  await bridge.recordHeartbeat();
  assert.equal(await bridge.isOnline(), true);
  const [grant] = await bridge.claimJobs();
  assert.equal(grant.type, "grant");
  assert.equal(grant.steamId64, steamId64);
  const granted = await bridge.acknowledgeJob({
    type: "grant", id: grant.id, leaseToken: grant.leaseToken, success: true,
  });
  assert.deepEqual(granted, { ok: true, status: "active" });
  assert.equal((await bridge.listActive()).length, 1);

  clock = expiry + 1;
  const [expire] = await bridge.claimJobs();
  assert.equal(expire.type, "expire");
  const failed = await bridge.acknowledgeJob({
    type: "expire", id: expire.id, leaseToken: expire.leaseToken, success: false,
    message: "Rust server unavailable",
  });
  assert.deepEqual(failed, { ok: true, status: "retry_pending" });
  assert.equal(store.get("entitlements/steam_" + steamId64).status, "revoke_pending");
  assert.equal(store.has("adminAudit/vip-expiry-" + expire.id), false);

  clock += 5 * 60 * 1000;
  const [retry] = await bridge.claimJobs();
  assert.equal(retry.type, "expire");
  const expired = await bridge.acknowledgeJob({
    type: "expire", id: retry.id, leaseToken: retry.leaseToken, success: true,
  });
  assert.deepEqual(expired, { ok: true, status: "expired" });
  assert.equal(store.get("entitlements/steam_" + steamId64).status, "expired");
  const actionId = store.get("entitlements/steam_" + steamId64).actionId;
  const auditId = "vip-expiry-" + actionId;
  assert.equal(store.has("adminAudit/" + auditId), true);
  assert.equal(store.get("adminAudit/" + auditId).action, "vip_auto_expired");
  assert.equal((await bridge.listActive()).length, 0);
});

test("Carbon bridge delivers and acknowledges a permanent VIP grant", async () => {
  const steamId64 = "76561198000000000";
  const { db, FieldValue, Timestamp, store } = createMemoryFirestore({
    entitlements: {
      ["steam_" + steamId64]: {
        steamId64,
        userId: "steam_" + steamId64,
        orderId: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        lastOrderId: "4fa85f64-5717-4562-b3fc-2c963f66afa6",
        status: "grant_pending",
        permanent: true,
        actionReason: "Тест постоянного VIP",
      },
    },
  });
  const bridge = createCarbonVipBridge({
    db, FieldValue, Timestamp,
    createToken: () => "5fa85f64-5717-4562-b3fc-2c963f66afa6",
  });

  const [job] = await bridge.claimJobs();
  assert.equal(job.type, "grant");
  assert.equal(job.permanent, true);
  assert.equal(job.expiresAt, null);
  const result = await bridge.acknowledgeJob({
    type: "grant", id: job.id, leaseToken: job.leaseToken, success: true,
  });
  assert.deepEqual(result, { ok: true, status: "active" });
  const entitlement = store.get("entitlements/steam_" + steamId64);
  assert.equal(entitlement.status, "active");
  assert.equal(entitlement.permanent, true);
  assert.equal((await bridge.listActive())[0].permanent, true);
});

test("A Firestore expiry-index failure does not block a manual VIP revocation", async () => {
  const steamId64 = "76561198000000000";
  const { db, FieldValue, Timestamp, store } = createMemoryFirestore({
    entitlements: {
      ["steam_" + steamId64]: {
        steamId64,
        userId: "steam_" + steamId64,
        orderId: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        lastOrderId: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        status: "revoke_pending",
        revokeToStatus: "revoked",
        actionType: "revoke",
        actionReason: "Нарушение правил",
      },
    },
  }, { failExpiryQuery: true });
  const errors = [];
  const bridge = createCarbonVipBridge({
    db, FieldValue, Timestamp,
    createToken: () => "4fa85f64-5717-4562-b3fc-2c963f66afa6",
    onError: (message) => errors.push(message),
  });

  const [job] = await bridge.claimJobs();
  assert.equal(job.type, "expire");
  assert.equal(job.steamId64, steamId64);
  assert.match(errors[0], /expiration scan failed/);

  const result = await bridge.acknowledgeJob({
    type: "expire", id: job.id, leaseToken: job.leaseToken, success: true,
  });
  assert.deepEqual(result, { ok: true, status: "revoked" });
  assert.equal(store.get("entitlements/steam_" + steamId64).status, "revoked");
});

test("Carbon heartbeat goes offline after the configured TTL", async () => {
  let clock = 100_000;
  const { db, FieldValue, Timestamp } = createMemoryFirestore();
  const bridge = createCarbonVipBridge({ db, FieldValue, Timestamp, now: () => clock, heartbeatTtlMs: 90_000 });
  await bridge.recordHeartbeat();
  assert.equal(await bridge.isOnline(), true);
  clock += 90_001;
  assert.equal(await bridge.isOnline(), false);
});

test("The expiry scan runs at most every 5 minutes and backs off after a failure", async () => {
  let clock = 1_000_000;
  const { db, FieldValue, Timestamp } = createMemoryFirestore({}, { failExpiryQuery: true });
  const errors = [];
  const bridge = createCarbonVipBridge({ db, FieldValue, Timestamp, now: () => clock, onError: (message) => errors.push(message) });
  await bridge.claimJobs();
  assert.equal(errors.length, 1);
  clock += 60_000; await bridge.claimJobs();
  clock += 5 * 60_000; await bridge.claimJobs(); // still inside the failure backoff (10 minutes)
  assert.equal(errors.length, 1);
  clock += 6 * 60_000; await bridge.claimJobs();
  assert.equal(errors.length, 2);
});

test("VIP active snapshot cache backs off after Firestore errors and can be invalidated", async () => {
  let clock = 100_000;
  let attempts = 0;
  let fail = true;
  const cache = createStaleSafeSnapshotCache({
    load: async () => {
      attempts += 1;
      if (fail) throw new Error("RESOURCE_EXHAUSTED: Quota exceeded");
      return [{ steamId64: "76561198000000000" }];
    },
    now: () => clock,
    ttlMs: 60_000,
    retryBaseMs: 60_000,
    maxRetryMs: 5 * 60_000,
  });

  const first = await cache.get();
  assert.equal(first.stale, true);
  assert.equal(first.retryAfterSeconds, 60);
  assert.equal(attempts, 1);

  clock += 15_000;
  const backedOff = await cache.get();
  assert.equal(backedOff.stale, true);
  assert.equal(attempts, 1);

  clock += 45_000;
  fail = false;
  const recovered = await cache.get();
  assert.equal(recovered.stale, false);
  assert.equal(recovered.value.length, 1);
  assert.equal(attempts, 2);

  cache.invalidate();
  await cache.get();
  assert.equal(attempts, 3);
});

test("Carbon job polling backs off after Firestore quota errors instead of repeating every poll", async () => {
  let clock = 1_000_000;
  const { db, FieldValue, Timestamp, getPendingQueryAttempts } = createMemoryFirestore({}, { failPendingQuery: true });
  const bridge = createCarbonVipBridge({ db, FieldValue, Timestamp, now: () => clock });

  await assert.rejects(bridge.claimJobs(), /RESOURCE_EXHAUSTED/);
  assert.equal(getPendingQueryAttempts(), 1);

  clock += 10_000;
  await assert.rejects(bridge.claimJobs(), /backing off/);
  assert.equal(getPendingQueryAttempts(), 1);

  clock += 5_000;
  await assert.rejects(bridge.claimJobs(), /RESOURCE_EXHAUSTED/);
  assert.equal(getPendingQueryAttempts(), 2);
});
