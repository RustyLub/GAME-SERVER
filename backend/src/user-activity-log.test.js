import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createUserActivityLog } from "./user-activity-log.js";

test("keeps at most 100 events per SteamID64 and isolates users", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rustylub-user-logs-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.jsonl");
  const logs = createUserActivityLog({ backupPath: path });
  for (let i = 0; i < 105; i++) logs.record({
    steamId64: "76561199180387602", personaName: "Owner", status: "success",
    action: "steam_login", message: "Вход выполнен", details: String(i),
  });
  logs.record({
    steamId64: "76561198000000000", personaName: "Player", status: "error",
    action: "discord_link", message: "Ошибка привязки", details: "state_invalid",
  });
  assert.equal(logs.getLogs("76561199180387602").length, 100);
  assert.equal(logs.getLogs("76561199180387602")[0].details, "104");
  assert.equal(logs.getLogs("76561198000000000").length, 1);
  assert.equal(logs.getLogs("76561198000000000", "success").length, 0);
  assert.equal(readFileSync(path, "utf8").trim().split("\n").length, 101);
  const restored = createUserActivityLog({ backupPath: path });
  assert.equal(restored.getLogs("76561199180387602").length, 100);
  assert.equal(restored.getLogs("76561198000000000")[0].status, "error");
});

test("Supabase activity log persists events and reads player history", async () => {
  const { createSupabaseUserActivityLogAdapter } = await import("./user-activity-log.js");
  const calls = [];
  const steamId64 = "76561198000000000";
  const createdAt = "2026-12-17T07:00:00.000Z";
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (init.method === "POST") return new Response(null, { status: 201 });
    const row = {
      id: 42,
      target: "steam_" + steamId64,
      action: "user_activity:steam_login",
      created_at: createdAt,
      payload: {
        steamId64,
        personaName: "Rusty Player",
        status: "success",
        action: "steam_login",
        message: "Вход через Steam выполнен.",
        details: null,
        timestamp: createdAt,
      },
    };
    return new Response(JSON.stringify([row]), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const adapter = createSupabaseUserActivityLogAdapter({
    projectUrl: "https://example.supabase.co",
    secretKey: "server-only-test-key",
    fetchImpl,
  });
  await adapter.record({
    steamId64, personaName: "Rusty Player", status: "success",
    action: "steam_login", message: "Вход через Steam выполнен.", timestamp: createdAt,
  });
  const logs = await adapter.getLogs(steamId64);
  const players = await adapter.getPlayers();

  assert.equal(calls[0].init.method, "POST");
  const inserted = JSON.parse(calls[0].init.body);
  assert.equal(inserted.actor_uid, "steam_" + steamId64);
  assert.equal(inserted.action, "user_activity:steam_login");
  assert.equal(inserted.target, "steam_" + steamId64);
  assert.equal(logs[0].steamId64, steamId64);
  assert.equal(logs[0].message, "Вход через Steam выполнен.");
  assert.equal(players[0].steamId64, steamId64);
  assert.equal(players[0].count, 1);
});
