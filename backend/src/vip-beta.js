import crypto from "node:crypto";

export const VIP_BETA_PRICE_RUB = 180;
export const VIP_DURATION_DAYS = 10;
export const VIP_DURATION_MS = VIP_DURATION_DAYS * 24 * 60 * 60 * 1000;

export function nextVipExpiry(nowMs, currentExpiryMs) {
  const base = Number.isFinite(currentExpiryMs) && currentExpiryMs > nowMs ? currentExpiryMs : nowMs;
  return base + VIP_DURATION_MS;
}

export function isValidSteamId64(value) {
  if (typeof value !== "string" || !/^\\d{17}$/.test(value)) return false;
  const id = BigInt(value);
  return id >= 76561197960265728n && id <= 76561202255233023n;
}

export function constantTimeSecretMatch(received, expected) {
  if (typeof received !== "string" || typeof expected !== "string" || !received || !expected) return false;
  const left = Buffer.from(received, "utf8");
  const right = Buffer.from(expected, "utf8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
