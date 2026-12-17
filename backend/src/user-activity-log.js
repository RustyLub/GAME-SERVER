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

export function createSupabaseUserActivityLogAdapter({ projectUrl, secretKey, fetchImpl = fetch }) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  const validSteamId = (value) => typeof value === "string" && /^\d{17}$/.test(value);
  if (!/^https:\/\//.test(baseUrl) || !secretKey) {
    throw new Error("Supabase user activity log adapter is not configured");
  }

  async function request(query, options = {}) {
    let response;
    try {
      response = await fetchImpl(baseUrl + "/rest/v1/admin_audit?" + query, {
        ...options,
        headers: {
          apikey: secretKey,
          Authorization: "Bearer " + secretKey,
          Accept: "application/json",
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {}),
        },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new Error("supabase_user_activity_unavailable");
    }
    if (!response.ok) throw new Error("supabase_user_activity_write_failed");
    const body = await response.text();
    return body ? JSON.parse(body) : [];
  }

  async function record(entry) {
    if (!validSteamId(entry?.steamId64)) return null;
    const timestamp = typeof entry.timestamp === "string" && Number.isFinite(Date.parse(entry.timestamp))
      ? new Date(entry.timestamp).toISOString() : new Date().toISOString();
    const row = {
      actor_uid: "steam_" + entry.steamId64,
      action: "user_activity:" + String(entry.action || "unknown").slice(0, 64),
      target: "steam_" + entry.steamId64,
      created_at: timestamp,
      payload: {
        steamId64: entry.steamId64,
        personaName: String(entry.personaName || "Steam Player").slice(0, 64),
        status: entry.status === "error" ? "error" : "success",
        action: String(entry.action || "unknown").slice(0, 64),
        message: String(entry.message || "Событие аккаунта").slice(0, 500),
        details: entry.details == null ? null : entry.details,
        timestamp,
      },
    };
    await request("select=id", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(row),
    });
    return { ...entry, timestamp };
  }

  async function getLogs(steamId64, status = "all") {
    if (!validSteamId(steamId64)) return [];
    const query = new URLSearchParams({
      select: "id,target,action,created_at,payload",
      target: "eq.steam_" + steamId64,
      action: "like.user_activity:*",
      order: "created_at.desc",
      limit: "500",
    });
    const rows = await request(query.toString());
    return (rows || []).filter((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return status === "all" || payload.status === status;
    }).slice(0, 100).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return {
        id: String(row.id),
        steamId64,
        personaName: String(payload.personaName || "Steam Player").slice(0, 64),
        status: payload.status === "error" ? "error" : "success",
        action: String(payload.action || String(row.action || "").replace(/^user_activity:/, "")).slice(0, 64),
        message: String(payload.message || "Событие аккаунта").slice(0, 500),
        details: payload.details ?? null,
        timestamp: payload.timestamp || row.created_at || null,
      };
    });
  }

  async function getPlayers() {
    const collected = [];
    for (let offset = 0; offset < 5000; offset += 1000) {
      const query = new URLSearchParams({
        select: "target,created_at,payload",
        action: "like.user_activity:*",
        order: "created_at.desc",
        limit: "1000",
      });
      const page = await request(query.toString(), { headers: { Range: offset + "-" + (offset + 999) } });
      if (!Array.isArray(page)) throw new Error("supabase_user_activity_read_failed");
      collected.push(...page);
      if (page.length < 1000) break;
    }
    const players = new Map();
    for (const row of collected) {
      const steamId64 = /^steam_(\d{17})$/.exec(String(row.target || ""))?.[1];
      if (!steamId64) continue;
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      const current = players.get(steamId64) || {
        steamId64,
        personaName: String(payload.personaName || "Steam Player").slice(0, 64),
        count: 0,
        lastEventAt: row.created_at || null,
      };
      current.count += 1;
      if (!players.has(steamId64)) current.personaName = String(payload.personaName || "Steam Player").slice(0, 64);
      players.set(steamId64, current);
    }
    return [...players.values()];
  }

  return { record, getLogs, getPlayers };
}
