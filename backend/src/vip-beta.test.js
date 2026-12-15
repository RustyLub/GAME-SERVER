import test from "node:test";
import assert from "node:assert/strict";
import {
  VIP_BETA_PRICE_RUB, VIP_DURATION_DAYS, VIP_DURATION_MS,
  nextVipExpiry, isValidSteamId64, constantTimeSecretMatch,
} from "./vip-beta.js";

test("Beta checkout is fixed at 180 RUB and lasts ten days", () => {
  assert.equal(VIP_BETA_PRICE_RUB, 180);
  assert.equal(VIP_DURATION_DAYS, 10);
  assert.equal(VIP_DURATION_MS, 10 * 24 * 60 * 60 * 1000);
});

test("renewal adds ten days after the later of now or current expiry", () => {
  const now = 1_800_000_000_000;
  assert.equal(nextVipExpiry(now, now - 1), now + VIP_DURATION_MS);
  assert.equal(nextVipExpiry(now, now + 2 * VIP_DURATION_MS), now + 3 * VIP_DURATION_MS);
});

test("only canonical SteamID64 values are accepted", () => {
  assert.equal(isValidSteamId64("76561198000000000"), true);
  assert.equal(isValidSteamId64("12345678901234567"), false);
  assert.equal(isValidSteamId64("76561190000000000"), false);
});

test("Carbon shared secret comparison is constant-time and exact", () => {
  assert.equal(constantTimeSecretMatch("secret-value", "secret-value"), true);
  assert.equal(constantTimeSecretMatch("secret-value", "secret-valuE"), false);
  assert.equal(constantTimeSecretMatch("", "secret-value"), false);
  assert.equal(constantTimeSecretMatch(undefined, "secret-value"), false);
});
