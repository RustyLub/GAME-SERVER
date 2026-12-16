import test from "node:test";
import assert from "node:assert/strict";
import {
  escapeRconArgument, isValidBanDuration, isValidSteamId64, normalizeModerationReason,
  normalizeRustBanList, normalizeRustPlayerList, normalizeRustServerInfo, renderMuteCommand, stripRconAddressPort,
} from "./rust-rcon.js";

const PLAYER = "76561198000000002";

test("normalizes the Rust serverinfo metrics used by the dashboard", () => {
  assert.deepEqual(normalizeRustServerInfo(JSON.stringify({
    Hostname: "Rusty.Lub EU Medium", Framerate: 120, Players: 37, MaxPlayers: 200,
    Queued: 2, Joining: 1, Map: "Procedural Map", WorldSize: 4000, WorldSeed: 12345,
    SaveCreatedTime: "2026-12-16T00:00:00.000Z", EntityCount: 79575,
  })), {
    online: true, hostname: "Rusty.Lub EU Medium", fps: 120, players: 37, maxPlayers: 200,
    queued: 2, joining: 1, map: "Procedural Map", worldSize: 4000, worldSeed: 12345,
    saveCreatedTime: "2026-12-16T00:00:00.000Z", entityCount: 79575,
  });
});

test("rejects malformed serverinfo and invalid player counts", () => {
  assert.throws(() => normalizeRustServerInfo("not-json"), /valid JSON/);
  assert.throws(() => normalizeRustServerInfo({ Players: 201, MaxPlayers: 200 }), /invalid player counts/);
});

test("normalizes playerlist and reveals IP only when explicitly requested", () => {
  const raw = JSON.stringify([
    { SteamID: PLAYER, DisplayName: "Alice", Address: "203.0.113.12:28015", Ping: 42, ConnectedSeconds: 3661 },
    { SteamID: "invalid", DisplayName: "Ignored" },
  ]);
  const hidden = normalizeRustPlayerList(raw);
  assert.equal(hidden.length, 1);
  assert.equal(Object.hasOwn(hidden[0], "address"), false);
  const visible = normalizeRustPlayerList(raw, { includeAddress: true });
  assert.equal(visible[0].address, "203.0.113.12");
  assert.equal(visible[0].connectedSeconds, 3661);
  assert.equal(stripRconAddressPort("[2001:db8::1]:28015"), "2001:db8::1");
  assert.equal(stripRconAddressPort("2001:db8::1"), "2001:db8::1");
});

test("escapes quotes and backslashes in RCON command arguments", () => {
  assert.equal(escapeRconArgument('reason "quoted"'), 'reason \\"quoted\\"');
  assert.equal(normalizeModerationReason('reason "quoted"'), 'reason "quoted"');
});

test("validates Steam IDs and supported ban durations", () => {
  assert.equal(isValidSteamId64(PLAYER), true);
  assert.equal(isValidSteamId64("12345"), false);
  assert.equal(isValidBanDuration(0), true);
  assert.equal(isValidBanDuration(604800), true);
  assert.equal(isValidBanDuration(123), false);
});

test("mute command templates substitute validated values and require duration support", () => {
  assert.equal(
    renderMuteCommand('mute {steamId64} "{reason}" {durationSeconds}', {
      steamId64: PLAYER, reason: 'voice "abuse"', durationSeconds: 3600,
    }),
    'mute ' + PLAYER + ' "voice \\"abuse\\"" 3600',
  );
  assert.throws(() => renderMuteCommand("mute {steamId64}", {
    steamId64: PLAYER, reason: "test", durationSeconds: 3600,
  }), /Temporary mute/);
  assert.throws(() => renderMuteCommand("mute {steamId64}; quit", {
    steamId64: PLAYER, reason: "test", durationSeconds: 0,
  }), /not configured safely/);
});


test("parses structured banlistex output", () => {
  const bans = normalizeRustBanList([
    { Index: 1, SteamID: PLAYER, Username: "Alice", Reason: "Cheating", Expiry: 1893456000 },
    { Index: 2, SteamID: "76561198000000003", Username: "Bob", Reason: "Permanent", Permanent: true },
  ]);
  assert.equal(bans.length, 2);
  assert.equal(bans[0].nickname, "Alice");
  assert.equal(bans[0].reason, "Cheating");
  assert.equal(bans[0].permanent, false);
  assert.equal(bans[1].permanent, true);
});

test("parses text banlistex output", () => {
  const bans = normalizeRustBanList("1. " + PLAYER + " (Alice) Cheating - Permanent\n");
  assert.equal(bans.length, 1);
  assert.equal(bans[0].nickname, "Alice");
  assert.equal(bans[0].permanent, true);
});


test("parses native Rust banlistex rows with quoted name, reason and Unix expiry", () => {
  const bans = normalizeRustBanList(
    '1 ' + PLAYER + ' "Alice Player" "Cheating" -1\\n' +
    '2 76561198000000003 "Bob" "Spam" 1893456000\\n',
  );
  assert.equal(bans.length, 2);
  assert.equal(bans[0].nickname, "Alice Player");
  assert.equal(bans[0].reason, "Cheating");
  assert.equal(bans[0].permanent, true);
  assert.equal(bans[1].nickname, "Bob");
  assert.equal(bans[1].reason, "Spam");
  assert.equal(bans[1].permanent, false);
  assert.equal(bans[1].expiresAt, new Date(1893456000000).toISOString());
});
