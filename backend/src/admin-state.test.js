import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAdminStateStore } from "./admin-state.js";

test("admin state keeps quota fallback snapshots in memory", () => {
  const store = createAdminStateStore({ persist: false });
  store.set("rusty-lub-online:/cms/users", { users: [{ steamId64: "76561199180387602" }] }, "/cms/users");
  assert.equal(store.get("rusty-lub-online:/cms/users").users[0].steamId64, "76561199180387602");
});

test("public CMS snapshots survive process recreation in the JSON fallback", () => {
  const directory = mkdtempSync(join(tmpdir(), "rustylub-state-test-"));
  const filePath = join(directory, "state.json");
  try {
    const first = createAdminStateStore({ filePath, persist: true });
    first.set("rusty-lub-online:/cms/pages", { pages: [{ slug: "home" }] }, "/cms/pages");
    first.set("rusty-lub-online:/cms/settings", { settings: { seo: { title: "Rusty" }, public: { serverAddress: "202.36.95.233:26536" }, webhooks: [{ url: "https://secret.example/hook" }] }, apiKeys: [{ token: "secret" }] }, "/cms/settings");
    const second = createAdminStateStore({ filePath, persist: true });
    assert.equal(second.get("rusty-lub-online:/cms/pages").pages[0].slug, "home");
    const settings = second.get("rusty-lub-online:/cms/settings");
    assert.equal(settings.settings.public.serverAddress, "202.36.95.233:26536");
    assert.deepEqual(settings.apiKeys, []);
    assert.equal(JSON.stringify(readFileSync(filePath, "utf8")).includes("secret.example"), false);
    second.invalidate("rusty-lub-online:/cms/pages");
    assert.equal(second.get("rusty-lub-online:/cms/pages"), null);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("private visitor logs are not written to the JSON fallback", () => {
  const directory = mkdtempSync(join(tmpdir(), "rustylub-private-state-test-"));
  const filePath = join(directory, "state.json");
  try {
    const first = createAdminStateStore({ filePath, persist: true });
    first.set("rusty-lub-online:/cms/private-logs", { entries: [{ ip: "203.0.113.8" }] }, "/cms/private-logs");
    const second = createAdminStateStore({ filePath, persist: true });
    assert.equal(second.get("rusty-lub-online:/cms/private-logs"), null);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});