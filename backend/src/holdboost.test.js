import test from "node:test";
import assert from "node:assert/strict";
import { validateDiscordBoostAmount, normalizeDiscordInvite, extractHoldBoostOrder } from "./holdboost.js";

test("accepts only even quantities from 2 through 12 and rejects 14 through 40", () => {
  for (const amount of [2, 4, 6, 8, 10, 12]) assert.equal(validateDiscordBoostAmount(amount), amount);
  for (const amount of [0, 1, 3, 5, 13, 14, 16, 20, 30, 40, 41, "2.5", "abc"]) assert.throws(() => validateDiscordBoostAmount(amount), /invalid_boost_amount/);
});

test("normalizes Discord invite URLs", () => {
  assert.equal(normalizeDiscordInvite("discord.gg/Abc123"), "https://discord.gg/Abc123");
  assert.equal(normalizeDiscordInvite("https://discord.com/invite/Abc-123"), "https://discord.gg/Abc-123");
});

test("rejects non-Discord invite hosts and malformed codes", () => {
  for (const value of ["https://evil.example/Abc123", "http://discord.gg/Abc123", "discord.gg/", "discord.gg/abc?x=1"]) {
    assert.throws(() => normalizeDiscordInvite(value), /invalid_discord_invite/);
  }
});

test("normalizes HoldBoost order responses", () => {
  assert.deepEqual(extractHoldBoostOrder({ id: 123, status: "completed", boosts_done: "4" }), {
    orderId: "123", status: "COMPLETED", progress: 4,
  });
  assert.equal(extractHoldBoostOrder({ status: "unknown" }).status, "PROCESSING");
});
