import crypto from "node:crypto";
import net from "node:net";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

// 32 characters: 24 English letters and 8 digits in random positions.
export function generatePublicId(random = crypto.randomInt) {
  const digitSlots = new Set();
  while (digitSlots.size < 8) digitSlots.add(random(32));
  let id = "";
  for (let index = 0; index < 32; index += 1) {
    id += digitSlots.has(index) ? String(random(10)) : LETTERS[random(LETTERS.length)];
  }
  return id;
}

export function isPublicId(value) {
  return typeof value === "string" && /^[A-Za-z0-9]{32}$/.test(value) && (value.match(/\d/g) || []).length === 8;
}

export function parseOwnerIds(value) {
  return new Set(String(value || "").split(/[\s,;]+/).filter((item) => /^\d{17}$/.test(item)));
}

export function clientIp(req) {
  // Express derives req.ip using the explicitly configured trusted-proxy chain.
  // Never read forwarding headers directly: clients can forge those values.
  const candidate = String(req.ip || req.socket?.remoteAddress || "").trim().replace(/^::ffff:/, "");
  return net.isIP(candidate) ? candidate : "";
}

export function cleanText(value, max) {
  return typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max) : "";
}

export function cleanReason(value) {
  return cleanText(value, 200).replace(/["'\\\n\r]/g, " ").replace(/\s+/g, " ").trim();
}

// --- Promo codes ---------------------------------------------------------
export const PROMO_CODE_PATTERN = /^[A-Z0-9_-]{3,32}$/;

export function normalizePromoCode(value) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return PROMO_CODE_PATTERN.test(code) ? code : "";
}

export function randomPromoCode(random = crypto.randomInt) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let index = 0; index < 8; index += 1) code += alphabet[random(alphabet.length)];
  return code;
}

export function validatePromoInput(body, now = Date.now(), random = crypto.randomInt) {
  const type = body?.type;
  if (type !== "percent" && type !== "fixed_price") return { error: "invalid_type" };
  const value = Number(body?.value);
  if (!Number.isInteger(value)) return { error: "invalid_value" };
  if (type === "percent" && (value < 1 || value > 99)) return { error: "invalid_value" };
  if (type === "fixed_price" && (value < 1 || value > 100000)) return { error: "invalid_value" };
  const maxUses = Number(body?.maxUses);
  if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100000) return { error: "invalid_max_uses" };
  let expiresAtMs = null;
  if (body?.expiresAt) {
    expiresAtMs = Date.parse(body.expiresAt);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) return { error: "invalid_expiry" };
  }
  const rawCode = typeof body?.code === "string" ? body.code.trim() : "";
  const code = rawCode ? normalizePromoCode(rawCode) : randomPromoCode(random);
  if (!code) return { error: "invalid_code" };
  return { code, type, value, maxUses, expiresAtMs, note: cleanText(body?.note, 120) };
}

// Final price in whole roubles, never below 1 so the payment provider accepts it.
// A fixed price is charged exactly as set, whatever the regular price is.
export function promoPrice(listPrice, promo) {
  if (promo.type === "percent") return Math.max(1, Math.round(listPrice * (100 - promo.value) / 100));
  return Math.max(1, promo.value);
}

export function promoProblem(promo, now = Date.now()) {
  if (!promo) return "promo_not_found";
  if (promo.active === false) return "promo_inactive";
  const expiresAt = promo.expiresAt?.toMillis?.() ?? (promo.expiresAt ? Date.parse(promo.expiresAt) : null);
  if (Number.isFinite(expiresAt) && expiresAt <= now) return "promo_expired";
  if (Number(promo.usedCount || 0) >= Number(promo.maxUses || 0)) return "promo_used_up";
  return null;
}

// Firestore-backed sliding-window limiter shared by all service instances.
// The expiresAt field can be used by a Firestore TTL policy to clean old IP buckets.
export function hashRateLimitKey(value, secret) {
  if (typeof value !== "string" || !value.trim() || typeof secret !== "string" || secret.length < 32) {
    throw new TypeError("A non-empty key and a 32-character secret are required");
  }
  return crypto.createHmac("sha256", secret).update(value.trim()).digest("hex");
}

export function createFirestoreRateLimiter({ db, collection, windowMs, max, hashKey, now = Date.now }) {
  if (!db || typeof collection !== "string" || !collection || !Number.isFinite(windowMs) || windowMs < 1 ||
      !Number.isInteger(max) || max < 1 || typeof hashKey !== "string" || hashKey.length < 32) {
    throw new TypeError("Invalid Firestore rate limiter configuration");
  }

  return async (key) => {
    const normalized = typeof key === "string" ? key.trim() : "";
    if (!normalized) return false;
    const bucketId = hashRateLimitKey(normalized, hashKey);
    const ref = db.collection(collection).doc(bucketId);
    const currentTime = now();

    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const storedHits = Array.isArray(snapshot.data()?.hits) ? snapshot.data().hits : [];
      const recentHits = storedHits.filter((value) =>
        Number.isFinite(value) && value <= currentTime && currentTime - value < windowMs);
      if (recentHits.length >= max) return false;

      recentHits.push(currentTime);
      transaction.set(ref, {
        hits: recentHits,
        expiresAt: new Date(currentTime + windowMs),
      });
      return true;
    });
  };
}

export function createRateLimiter({ windowMs, max }) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((time) => now - time < windowMs);
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) for (const [item, times] of hits) if (!times.some((time) => now - time < windowMs)) hits.delete(item);
    return recent.length <= max;
  };
}

// --- Site content --------------------------------------------------------
function cleanUrl(value) {
  const url = cleanText(value, 300);
  if (!url) return "";
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  return /^https:\/\/[^\s"'<>]+$/.test(url) ? url : "";
}

export function sanitizeSiteContent(input, now = Date.now()) {
  const banner = input?.banner || {};
  const home = input?.home || {};
  const news = Array.isArray(input?.news) ? input.news.slice(0, 20) : [];
  const seen = new Set();
  const texts = (Array.isArray(input?.texts) ? input.texts : []).slice(0, 400).map((item) => ({
    from: cleanText(item?.from, 600), to: cleanText(item?.to, 2000),
  })).filter((item) => item.from && item.to && item.from !== item.to && !seen.has(item.from) && seen.add(item.from));
  return {
    texts,
    banner: {
      enabled: banner.enabled === true,
      ru: cleanText(banner.ru, 300), en: cleanText(banner.en, 300), url: cleanUrl(banner.url),
    },
    home: {
      titleRu: cleanText(home.titleRu === undefined ? "МИР RUST. ТВОЯ ИСТОРИЯ." : home.titleRu, 120), titleEn: cleanText(home.titleEn === undefined ? "RUST. YOUR STORY." : home.titleEn, 120),
      taglineRu: cleanText(home.taglineRu === undefined ? "Rusty.Lub EU Medium — классический Vanilla x1. Два вайпа в месяц." : home.taglineRu, 300), taglineEn: cleanText(home.taglineEn === undefined ? "Rusty.Lub EU Medium — classic Vanilla x1. Two wipes every month." : home.taglineEn, 300),
    },
    news: news.map((item, index) => ({
      id: /^[A-Za-z0-9_-]{4,40}$/.test(item?.id) ? item.id : "n" + now.toString(36) + index,
      date: /^\d{4}-\d{2}-\d{2}$/.test(item?.date) ? item.date : new Date(now).toISOString().slice(0, 10),
      titleRu: cleanText(item?.titleRu, 120), titleEn: cleanText(item?.titleEn, 120),
      bodyRu: cleanText(item?.bodyRu, 2000), bodyEn: cleanText(item?.bodyEn, 2000),
    })).filter((item) => item.titleRu || item.titleEn || item.bodyRu || item.bodyEn),
  };
}
