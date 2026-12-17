import test from "node:test";
import assert from "node:assert/strict";
import { purgeExpiredPrivateAccessLogs } from "./private-access-cleanup.js";

test("private access log cleanup queries only createdAt and deletes records older than 30 days", async () => {
  const now = 2_000_000_000_000;
  const cutoff = now - 30 * 24 * 60 * 60 * 1000;
  const records = [
    { id: "old-a", createdAt: cutoff - 1 },
    { id: "old-b", createdAt: cutoff - 1000 },
    { id: "recent", createdAt: cutoff + 1 },
  ];
  const deleted = [];
  let queriedField;
  let queriedOperator;
  let queriedValue;
  let queryLimit;
  const db = {
    collectionGroup(name) {
      assert.equal(name, "privateAccessLogs");
      return {
        where(field, operator, value) {
          queriedField = field;
          queriedOperator = operator;
          queriedValue = value;
          return {
            limit(value) {
              queryLimit = value;
              return {
                async get() {
                  const docs = records
                    .filter((record) => record.createdAt < queriedValue.toMillis())
                    .slice(0, queryLimit)
                    .map((record) => ({ ref: { id: record.id } }));
                  return { docs, empty: docs.length === 0, size: docs.length };
                },
              };
            },
          };
        },
      };
    },
    batch() {
      return {
        delete(ref) { deleted.push(ref.id); },
        async commit() {},
      };
    },
  };
  class TestTimestamp {
    constructor(ms) { this.ms = ms; }
    static fromMillis(ms) { return new TestTimestamp(ms); }
    toMillis() { return this.ms; }
  }

  const count = await purgeExpiredPrivateAccessLogs(db, TestTimestamp, now);
  assert.equal(queriedField, "createdAt");
  assert.equal(queriedOperator, "<");
  assert.equal(queriedValue.toMillis(), cutoff);
  assert.equal(queryLimit, 400);
  assert.equal(count, 2);
  assert.deepEqual(deleted, ["old-a", "old-b"]);
});

test("private access log cleanup safely handles an empty result", async () => {
  let committed = false;
  const db = {
    collectionGroup: () => ({
      where: () => ({
        limit: () => ({ get: async () => ({ docs: [], empty: true, size: 0 }) }),
      }),
    }),
    batch: () => ({ delete() {}, commit: async () => { committed = true; } }),
  };
  class TestTimestamp { static fromMillis(ms) { return { toMillis: () => ms }; } }
  assert.equal(await purgeExpiredPrivateAccessLogs(db, TestTimestamp, 2_000_000_000_000), 0);
  assert.equal(committed, false);
});

test("private access log cleanup uses Supabase when its adapter is enabled", async () => {
  const now = 2_000_000_000_000;
  let received;
  const supabase = {
    async purgeExpiredPrivateAccess(options) { received = options; return 3; },
  };
  const db = { collectionGroup() { throw new Error("Firestore must not be used"); } };
  const count = await purgeExpiredPrivateAccessLogs(db, null, now, supabase);
  assert.equal(count, 3);
  assert.equal(received.cutoff, new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString());
  assert.equal(received.limit, 400);
});
