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
  assert.equal(readFileSync(path, "utf8").trim().split("\n").length, 106);
  const restored = createUserActivityLog({ backupPath: path });
  assert.equal(restored.getLogs("76561199180387602").length, 100);
  assert.equal(restored.getLogs("76561198000000000")[0].status, "error");
});
