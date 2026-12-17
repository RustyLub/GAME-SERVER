import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createUserDirectory } from "./user-directory.js";

test("keeps one current JSONL record per SteamID64 and restores profile data", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rustylub-user-directory-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "users.jsonl");
  const registry = createUserDirectory({ backupPath: path });
  registry.upsert({ steamId64: "76561199180387602", personaName: "First", avatarUrl: "https://example.com/1.jpg", role: "user" });
  registry.upsert({ steamId64: "76561199180387602", personaName: "Updated", avatarUrl: "https://example.com/2.jpg", role: "admin" });
  assert.equal(registry.getUsers().length, 1);
  assert.equal(registry.getUsers()[0].personaName, "Updated");
  assert.equal(readFileSync(path, "utf8").trim().split("\n").length, 1);
  const restored = createUserDirectory({ backupPath: path });
  assert.equal(restored.getUsers()[0].role, "admin");
  assert.equal(restored.getUsers()[0].avatarUrl, "https://example.com/2.jpg");
});
