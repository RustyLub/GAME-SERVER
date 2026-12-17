import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function createUserDirectory({
  backupPath = process.env.RUSTYLUB_USER_REGISTRY_FILE?.trim() || ((process.env.RUSTYLUB_LOCAL_BACKUP_DIR?.trim() || "/tmp") + "/rustylub-users.jsonl"),
} = {}) {
  const users = new Map();
  const compactBackup = () => {
    const content = [...users.values()].map((row) => JSON.stringify(row)).join("\n");
    writeFileSync(backupPath, content ? content + "\n" : "", { encoding: "utf8", mode: 0o600 });
  };
  const validSteamId = (value) => typeof value === "string" && /^\d{17}$/.test(value);
  const upsert = (value) => {
    const steamId64 = value?.steamId64;
    if (!validSteamId(steamId64)) return null;
    const existed = users.has(steamId64);
    const previous = users.get(steamId64) || {};
    const row = {
      ...previous, ...value, uid: "steam_" + steamId64, steamId64,
      personaName: String(value.personaName || value.displayName || previous.personaName || ("Игрок " + steamId64.slice(-4))).slice(0, 64),
      displayName: String(value.displayName || value.personaName || previous.displayName || ("Игрок " + steamId64.slice(-4))).slice(0, 64),
      avatarUrl: typeof (value.avatarUrl || previous.avatarUrl) === "string" ? (value.avatarUrl || previous.avatarUrl) : null,
      role: ["owner", "admin", "moderator"].includes(value.role || previous.role) ? (value.role || previous.role) : "user",
      createdAt: value.createdAt || previous.createdAt || new Date().toISOString(),
      lastSeenAt: value.lastSeenAt || previous.lastSeenAt || null,
    };
    users.set(steamId64, row);
    try {
      mkdirSync(dirname(backupPath), { recursive: true });
      if (existed) compactBackup();
      else appendFileSync(backupPath, JSON.stringify(row) + "\n", { encoding: "utf8", mode: 0o600 });
    } catch (error) {
      console.warn("User registry JSONL backup failed:", error?.message || "unknown error");
    }
    return { ...row };
  };
  try {
    for (const line of readFileSync(backupPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { const row = JSON.parse(line); if (validSteamId(row?.steamId64)) users.set(row.steamId64, { ...(users.get(row.steamId64) || {}), ...row }); } catch {}
    }
  } catch {}
  return {
    upsert,
    getUsers: () => [...users.values()].map((row) => ({ ...row })),
  };
}
