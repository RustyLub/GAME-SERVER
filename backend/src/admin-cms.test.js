import test from "node:test";
import assert from "node:assert/strict";
import {
  parseAdminWhitelist,
  moscowDateTimeToMillis,
  formatMoscowDateTime,
  validateServerInput,
} from "./admin-cms.js";

test("parses an explicit SteamID64 whitelist and defaults entries to administrator", () => {
  const whitelist = parseAdminWhitelist(
    "76561198000000000,76561198000000001:moderator;76561198000000002:owner invalid",
  );
  assert.equal(whitelist.get("76561198000000000"), "administrator");
  assert.equal(whitelist.get("76561198000000001"), "moderator");
  assert.equal(whitelist.get("76561198000000002"), "owner");
  assert.equal(whitelist.size, 3);
});

test("converts Moscow wall-clock time to a UTC timestamp independent of host timezone", () => {
  const timestamp = moscowDateTimeToMillis("2027-01-07", "22:00");
  assert.equal(new Date(timestamp).toISOString(), "2027-01-07T19:00:00.000Z");
  assert.deepEqual(formatMoscowDateTime(timestamp), {
    date: "2027-01-07",
    time: "22:00",
  });
});

test("rejects impossible dates and malformed local times", () => {
  assert.throws(() => moscowDateTimeToMillis("2027-02-30", "22:00"), /invalid_datetime/);
  assert.throws(() => moscowDateTimeToMillis("2027-01-07", "25:00"), /invalid_datetime/);
  assert.throws(() => moscowDateTimeToMillis("07.01.2027", "22:00"), /invalid_datetime/);
});

test("validates the EU Medium server and enforces the twelve-player team cap", () => {
  const server = validateServerInput({
    name: "Rusty.Lub EU Medium",
    address: "202.36.95.233",
    port: 26536,
    teamLimit: 12,
    slots: 200,
    battleMetricsId: "54724752",
    rustMapsUrl: "https://rustmaps.com/map/example",
    rustMapsImageUrl: "https://content.rustmaps.com/map.png",
  });
  assert.equal(server.mode, "Vanilla x1");
  assert.equal(server.teamLimit, 12);
  assert.equal(server.slots, 200);
  assert.throws(() => validateServerInput({
    name: "Rusty.Lub EU Medium", address: "202.36.95.233",
    port: 26536, teamLimit: 13, slots: 200,
    battleMetricsId: "54724752",
  }), /invalid_server/);
  assert.throws(() => validateServerInput({
    name: "Rusty.Lub EU Medium", address: "202.36.95.233",
    port: 26536, teamLimit: 12, slots: 200,
    battleMetricsId: "54724752",
    rustMapsUrl: "javascript:alert(1)",
  }), /invalid_server/);
});
