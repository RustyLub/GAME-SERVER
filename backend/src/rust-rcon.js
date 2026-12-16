const MAX_REASON_LENGTH = 200;
const VALID_STEAM_ID64 = /^7656119\d{10}$/;
const BAN_DURATIONS = new Set([0, 600, 3600, 86400, 604800, 2592000]);

function parseJson(value, label) {
  if (typeof value === "string") {
    try { return JSON.parse(value); }
    catch { throw new Error(label + " response was not valid JSON"); }
  }
  if (value && typeof value === "object") return value;
  throw new Error(label + " response was empty");
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function safeString(value, maxLength = 128) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLength)
    : "";
}

export function normalizeRustServerInfo(value) {
  const info = parseJson(value, "Rust serverinfo");
  const players = finiteNumber(info.Players ?? info.players);
  const maxPlayers = finiteNumber(info.MaxPlayers ?? info.maxPlayers ?? info.maxplayers);
  if (!Number.isInteger(players) || players < 0 ||
      !Number.isInteger(maxPlayers) || maxPlayers < 1 || players > maxPlayers) {
    throw new Error("Rust serverinfo response contained invalid player counts");
  }
  return {
    online: true,
    hostname: safeString(info.Hostname ?? info.hostname, 128),
    fps: finiteNumber(info.Framerate ?? info.FPS ?? info.fps),
    players,
    maxPlayers,
    queued: finiteNumber(info.Queued ?? info.queued) ?? 0,
    joining: finiteNumber(info.Joining ?? info.joining) ?? 0,
    map: safeString(info.Map ?? info.map, 128),
    worldSize: finiteNumber(info.WorldSize ?? info.worldsize ?? info.worldSize),
    worldSeed: finiteNumber(info.WorldSeed ?? info.seed ?? info.worldSeed),
    saveCreatedTime: info.SaveCreatedTime ?? info.saveCreatedTime ?? null,
    entityCount: finiteNumber(info.EntityCount ?? info.entityCount ?? info.entities),
  };
}

export function stripRconAddressPort(value) {
  const address = safeString(value, 96);
  if (!address) return "";
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(address);
  if (bracketed) return bracketed[1];
  if ((address.match(/:/g) || []).length === 1) return address.replace(/:\d+$/, "");
  return address;
}

export function normalizeRustPlayerList(value, { includeAddress = false } = {}) {
  const parsed = parseJson(value, "Rust playerlist");
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed.players) ? parsed.players : null;
  if (!rows) throw new Error("Rust playerlist response did not contain a player array");
  return rows.map((row) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const rawSteamId = row.SteamID ?? row.SteamId ?? row.steamId;
    if (typeof rawSteamId !== "string" || !VALID_STEAM_ID64.test(rawSteamId)) return null;
    const steamId64 = rawSteamId;
    const player = {
      steamId64,
      displayName: safeString(row.DisplayName ?? row.displayName ?? row.Name, 64) || "Unknown player",
      ping: finiteNumber(row.Ping ?? row.ping),
      connectedSeconds: Math.max(0, finiteNumber(row.ConnectedSeconds ?? row.Connected ?? row.connectedSeconds) ?? 0),
    };
    if (includeAddress) player.address = stripRconAddressPort(row.Address ?? row.address);
    return player;
  }).filter(Boolean);
}

export function escapeRconArgument(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f;]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\"');
}

export function normalizeModerationReason(value) {
  return safeString(value, MAX_REASON_LENGTH).replace(/[;\s]+/g, " ").trim();
}

export function isValidBanDuration(seconds) {
  return Number.isInteger(seconds) && BAN_DURATIONS.has(seconds);
}

const TEMPLATE_TOKEN = /\{(steamId64|reason|durationSeconds|duration)\}/g;

export function renderMuteCommand(template, { steamId64, reason, durationSeconds }) {
  if (typeof template !== "string" || !template.trim() || !template.includes("{steamId64}") ||
      /[\r\n;]/.test(template)) {
    throw new Error("Mute command template is not configured safely");
  }
  if (durationSeconds > 0 && !template.includes("{durationSeconds}") && !template.includes("{duration}")) {
    throw new Error("Temporary mute is not supported by the configured mute command template");
  }
  return template.replace(TEMPLATE_TOKEN, (_match, token) => {
    if (token === "steamId64") return steamId64;
    if (token === "reason") return escapeRconArgument(reason);
    if (token === "durationSeconds") return String(durationSeconds);
    if (token === "duration") return String(durationSeconds);
    return "";
  });
}

export function isValidSteamId64(value) {
  return typeof value === "string" && VALID_STEAM_ID64.test(value);
}
