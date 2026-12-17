import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const DISK_SAFE_PATHS = new Set(["/cms/sites", "/cms/pages", "/cms/content", "/cms/settings", "/cms/promos", "/cms/wipes", "/public/site-config"]);
const clone = (value) => JSON.parse(JSON.stringify(value));

export function createAdminStateStore({ db, FieldValue, filePath = process.env.RUSTYLUB_SITE_STATE_PATH || join(tmpdir(), "rustylub-site-state.json"), persist = process.env.NODE_ENV !== "test" } = {}) {
  const memory = new Map();
  const disk = new Map();
  const dirty = new Map();
  let syncTimer = null;
  let syncing = false;

  if (persist && filePath && existsSync(filePath)) {
    try {
      const saved = JSON.parse(readFileSync(filePath, "utf8"));
      if (Array.isArray(saved)) for (const entry of saved.slice(-250)) {
        if (typeof entry?.key === "string" && entry.value && typeof entry.value === "object") { memory.set(entry.key, entry.value); disk.set(entry.key, entry.value); dirty.set(entry.key, entry.value); }
      }
    } catch { /* A damaged local snapshot must not prevent the service from starting. */ }
  }

  function writeDisk() {
    if (!persist || !filePath) return;
    try {
      mkdirSync(dirname(filePath), { recursive: true });
      const entries = [...disk.entries()].slice(-250).map(([key, value]) => ({ key, value }));
      const temporary = filePath + ".tmp";
      writeFileSync(temporary, JSON.stringify(entries), { encoding: "utf8", mode: 0o600 });
      renameSync(temporary, filePath);
    } catch (error) { console.warn("Admin state JSON backup failed:", error?.message || "unknown error"); }
  }

  async function flush() {
    if (!persist || !db || syncing || !dirty.size) return;
    syncing = true;
    try {
      for (const [key, value] of [...dirty.entries()]) {
        const id = crypto.createHash("sha256").update(key).digest("hex");
        await db.collection("cmsSiteStateCache").doc(id).set({ key, value, updatedAt: FieldValue?.serverTimestamp?.() || new Date() });
        dirty.delete(key);
      }
    } catch (error) {
      console.warn("Admin state background Firestore sync deferred:", error?.message || "unknown error");
    } finally {
      syncing = false;
      if (dirty.size) scheduleSync(60_000);
    }
  }

  function scheduleSync(delay = 10_000) {
    if (!persist || !db || syncTimer) return;
    syncTimer = setTimeout(() => { syncTimer = null; void flush(); }, delay);
    syncTimer.unref?.();
  }
  if (dirty.size) scheduleSync();

  return {
    get(key) { const value = memory.get(key); return value ? clone(value) : null; },
    invalidate(key) { memory.delete(key); disk.delete(key); dirty.delete(key); writeDisk(); },
    set(key, value, path = "") {
      if (typeof key !== "string" || !value || typeof value !== "object") return;
      const next = clone(value);
      memory.set(key, next);
      if (DISK_SAFE_PATHS.has(path)) {
        const safe = path === "/cms/settings" ? { ...next, settings: { seo: next.settings?.seo || {}, public: next.settings?.public || {}, maintenanceMode: next.settings?.maintenanceMode === true, maintenanceMessage: next.settings?.maintenanceMessage || "", activityPoints: next.settings?.activityPoints || {} }, apiKeys: [] } : next;
        if (JSON.stringify(disk.get(key)) !== JSON.stringify(safe)) { disk.set(key, safe); dirty.set(key, safe); writeDisk(); scheduleSync(); }
      }
      if (memory.size > 500) memory.delete(memory.keys().next().value);
    },
  };
}