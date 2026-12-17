import crypto from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function createUserActivityLog({
  backupPath = process.env.RUSTYLUB_USER_LOGS_FILE?.trim() || ((process.env.RUSTYLUB_LOCAL_BACKUP_DIR?.trim() || "/tmp") + "/rustylub-user-activity-logs.jsonl"),
} = {}) {
  const bySteamId = new Map();
  const validSteamId = (value) => typeof value === "string" && /^\d{17}$/.test(value);
  const append = (entry) => {
    const rows = bySteamId.get(entry.steamId64) || [];
    rows.push(entry);
    const trimmed = rows.length > 100;
    if (trimmed) rows.splice(0, rows.length - 100);
    bySteamId.set(entry.steamId64, rows);
    return trimmed;
  };
  const compactBackup = () => {
    const content = [...bySteamId.values()].flat().map((entry) => JSON.stringify(entry)).join("\n");
    writeFileSync(backupPath, content ? content + "\n" : "", { encoding: "utf8", mode: 0o600 });
  };
  let needsCompaction = false;
  try {
    for (const line of readFileSync(backupPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (validSteamId(entry?.steamId64) && typeof entry.id === "string" &&
            ["success", "error"].includes(entry.status) && typeof entry.action === "string" &&
            typeof entry.message === "string" && typeof entry.timestamp === "string") needsCompaction = append(entry) || needsCompaction;
      } catch { /* Skip malformed lines. */ }
    }
  } catch { /* First start: there is no backup yet. */ }
  if (needsCompaction) {
    try { compactBackup(); } catch (error) { console.warn("User activity JSONL compaction failed:", error?.message || "unknown error"); }
  }
  function record({ steamId64, personaName, status, action, message, details = null }) {
    if (!validSteamId(steamId64)) return null;
    const entry = {
      id: crypto.randomUUID(), steamId64,
      personaName: String(personaName || "Steam Player").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 64) || "Steam Player",
      status: status === "error" ? "error" : "success",
      action: String(action || "unknown").slice(0, 64),
      message: String(message || "Событие аккаунта").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 500),
      details: details == null ? null : (typeof details === "string" ? details.slice(0, 2000) : JSON.stringify(details).slice(0, 2000)),
      timestamp: new Date().toISOString(),
    };
    const trimmed = append(entry);
    try {
      mkdirSync(dirname(backupPath), { recursive: true });
      if (trimmed) compactBackup();
      else appendFileSync(backupPath, JSON.stringify(entry) + "\n", { encoding: "utf8", mode: 0o600 });
    } catch (error) {
      console.warn("User activity JSONL backup failed:", error?.message || "unknown error");
    }
    return entry;
  }
  function getLogs(steamId64, status = "all") {
    if (!validSteamId(steamId64)) return [];
    return (bySteamId.get(steamId64) || []).filter((entry) => status === "all" || entry.status === status).slice().reverse();
  }
  function getPlayers() {
    return [...bySteamId.entries()].map(([steamId64, entries]) => ({
      steamId64, personaName: entries[entries.length - 1]?.personaName || "Steam Player",
      count: entries.length, lastEventAt: entries[entries.length - 1]?.timestamp || null,
    }));
  }
  return { record, getLogs, getPlayers };
}
