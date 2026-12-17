const API_BASE = "https://api.holdboost.store";

export function validateDiscordBoostAmount(value) {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount < 2 || amount > 12 || amount % 2 !== 0) throw new Error("invalid_boost_amount");
  return amount;
}

export function normalizeDiscordInvite(value) {
  if (typeof value !== "string") throw new Error("invalid_discord_invite");
  const input = value.trim();
  if (!input || input.length > 256) throw new Error("invalid_discord_invite");
  let url;
  try { url = new URL(input.includes("://") ? input : "https://" + input); }
  catch { throw new Error("invalid_discord_invite"); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || !["discord.gg", "www.discord.gg", "discord.com", "www.discord.com"].includes(host)) {
    throw new Error("invalid_discord_invite");
  }
  let code = "";
  if (host.endsWith("discord.gg")) code = url.pathname.split("/").filter(Boolean)[0] || "";
  else code = /^\/invite\/([A-Za-z0-9-]+)\/?$/.exec(url.pathname)?.[1] || "";
  if (!/^[A-Za-z0-9-]{2,64}$/.test(code) || url.search || url.hash) throw new Error("invalid_discord_invite");
  return "https://discord.gg/" + code;
}

async function holdBoostRequest(path, apiKey, options = {}) {
  if (typeof apiKey !== "string" || !apiKey.trim()) throw new Error("holdboost_not_configured");
  const response = await fetch(API_BASE + path, {
    ...options,
    headers: {
      Accept: "application/json",
      "X-API-Key": apiKey,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(10000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error("holdboost_http_" + response.status);
    error.status = response.status;
    throw error;
  }
  return payload;
}

export async function getDiscordInviteDetails(value) {
  const invite = normalizeDiscordInvite(value);
  const code = invite.split("/").filter(Boolean).at(-1);
  const response = await fetch("https://discord.com/api/v10/invites/" + encodeURIComponent(code) + "?with_counts=true", {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 404 || response.status === 401 || response.status === 403 || !response.ok) {
    throw new Error("discord_invite_not_found");
  }
  const guildName = typeof payload.guild?.name === "string" ? payload.guild.name.trim() : "";
  const channelName = typeof payload.channel?.name === "string" ? payload.channel.name.trim() : "";
  if (!guildName || !channelName) throw new Error("discord_invite_not_found");
  return {
    invite: invite,
    guildName,
    channelName,
    memberCount: Number.isFinite(Number(payload.approximate_member_count)) ? Number(payload.approximate_member_count) : null,
    onlineCount: Number.isFinite(Number(payload.approximate_presence_count)) ? Number(payload.approximate_presence_count) : null,
  };
}

export async function getDiscordBoostStock(apiKey) {
  return holdBoostRequest("/v1/external/stock", apiKey);
}

export async function createDiscordBoostOrder({ apiKey, guildInvite, amount }) {
  return holdBoostRequest("/v1/external/orders", apiKey, {
    method: "POST",
    body: JSON.stringify({
      guild_invite: normalizeDiscordInvite(guildInvite),
      amount: validateDiscordBoostAmount(amount),
      boost_months: 1,
    }),
  });
}

export async function getDiscordBoostOrder({ apiKey, orderId }) {
  if (typeof orderId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(orderId)) throw new Error("invalid_holdboost_order_id");
  return holdBoostRequest("/v1/external/orders/" + encodeURIComponent(orderId), apiKey);
}

export function extractHoldBoostOrder(payload) {
  const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
  const record = data?.order && typeof data.order === "object" ? data.order : data;
  const orderId = record?.order_id ?? record?.orderId ?? record?.id ?? data?.order_id ?? data?.orderId ?? null;
  const rawStatus = record?.status ?? record?.order_status ?? data?.status;
  const status = typeof rawStatus === "string" ? rawStatus.toUpperCase() : "PENDING";
  const progress = record?.boosts_done ?? record?.progress ?? record?.boosted ?? null;
  return {
    orderId: typeof orderId === "string" || typeof orderId === "number" ? String(orderId) : null,
    status: ["PENDING", "PROCESSING", "COMPLETED", "FAILED"].includes(status) ? status : "PROCESSING",
    progress: progress !== null && progress !== undefined && progress !== "" && Number.isFinite(Number(progress)) ? Number(progress) : null,
  };
}
