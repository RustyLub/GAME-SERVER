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
    .replace(/"/g, '\\"');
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


export function normalizeRustBanList(value) {
  const raw = typeof value === "string" ? value : JSON.stringify(value ?? "");
  if (!raw.trim()) return [];
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch {}
  const rows = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.bans) ? parsed.bans : null;
  if (rows) return rows.map((row, index) => {
    if (!row || typeof row !== "object") return null;
    const steamId64 = String(row.SteamID ?? row.SteamId ?? row.steamId64 ?? row.steamId ?? "");
    if (!isValidSteamId64(steamId64)) return null;
    const rawExpiry = row.Expiry ?? row.Expires ?? row.expiry ?? row.expiresAt ?? row.time;
    const number = Number(rawExpiry);
    const parsedDate = Number.isFinite(number) && number > 0
      ? new Date(number < 1e12 ? number * 1000 : number)
      : (typeof rawExpiry === "string" && !/permanent|never|никогда/i.test(rawExpiry) ? new Date(rawExpiry) : null);
    const permanent = row.Permanent === true || row.permanent === true || rawExpiry == null ||
      /permanent|never|никогда/i.test(String(rawExpiry));
    const expiresAt = !permanent && parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null;
    return { index: finiteNumber(row.Index ?? row.index) ?? index + 1, steamId64,
      nickname: safeString(row.Username ?? row.Name ?? row.nickname ?? row.name, 64) || "Unknown player",
      reason: safeString(row.Reason ?? row.reason, 200) || "—", expiresAt, permanent: permanent || !expiresAt };
  }).filter(Boolean).filter(row => row.permanent || !row.expiresAt || Date.parse(row.expiresAt) > Date.now());

  const bans = [];
  for (const line of raw.split(/\r?\n/).map(item => item.trim()).filter(Boolean)) {
    const idMatch = /(?:^|\D)(7656119\d{10})(?:\D|$)/.exec(line);
    if (!idMatch) continue;
    const steamId64 = idMatch[1];
    const indexMatch = /^\s*(\d+)\s*[.)]?/.exec(line);
    let rest = line.slice(line.indexOf(steamId64) + steamId64.length).replace(/^[:|,;\-]+\s*/, "").trimStart();
    let nickname = "Unknown player";
    let reason = "";
    const quotedName = /^"([^"]{1,64})"\s*/.exec(rest);
    if (quotedName) {
      nickname = safeString(quotedName[1], 64);
      rest = rest.slice(quotedName[0].length);
      const quotedReason = /^"([^"]{0,200})"\s*/.exec(rest);
      if (quotedReason) {
        reason = safeString(quotedReason[1], 200);
        rest = rest.slice(quotedReason[0].length);
      }
    } else {
      const parenthesized = /^\(([^)]{1,64})\)\s*/.exec(rest);
      if (parenthesized) {
        nickname = safeString(parenthesized[1], 64);
        rest = rest.slice(parenthesized[0].length);
      }
    }

    const trailingExpiry = /(?:^|\s)(-1|\d{9,13})\s*$/.exec(rest);
    let expiresAt = null;
    let permanent = false;
    if (trailingExpiry) {
      if (trailingExpiry[1] === "-1") permanent = true;
      else {
        const timestamp = Number(trailingExpiry[1]);
        const date = new Date(timestamp < 1e12 ? timestamp * 1000 : timestamp);
        if (!Number.isNaN(date.getTime())) expiresAt = date.toISOString();
      }
      rest = rest.slice(0, trailingExpiry.index).trim();
    } else {
      const expiryMatch = /(?:expires?|until|истекает|до)\s*[:=]?\s*(\d{9,13}|\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?Z?)?|permanent|never)/i.exec(rest);
      if (expiryMatch) {
        permanent = /permanent|never/i.test(expiryMatch[1]);
        if (!permanent) {
          const n = Number(expiryMatch[1]);
          const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(expiryMatch[1]);
          if (!Number.isNaN(d.getTime())) expiresAt = d.toISOString(); else permanent = true;
        }
        rest = rest.slice(0, expiryMatch.index).trim();
      } else {
        permanent = /permanent|never/i.test(rest);
      }
    }
    if (!reason) reason = safeString(rest.replace(/^[-:|\s]+|[-:|\s]+$/g, ""), 200) || "—";
    bans.push({ index: Number(indexMatch?.[1] || bans.length + 1), steamId64, nickname, reason,
      expiresAt, permanent: permanent || !expiresAt });
  }
  return bans.filter((row, index, all) => all.findIndex(item => item.steamId64 === row.steamId64) === index)
    .filter(row => row.permanent || !row.expiresAt || Date.parse(row.expiresAt) > Date.now());
}
