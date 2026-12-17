const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function iso(value) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function validSteamId64(value) {
  return typeof value === "string" && /^7656119[0-9]{10}$/.test(value);
}

export function createSupabaseCommerceReadAdapter({ projectUrl, secretKey, fetchImpl = fetch }) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !secretKey) throw new Error("Supabase commerce read adapter is not configured");

  async function request(path) {
    let response;
    try {
      response = await fetchImpl(baseUrl + "/rest/v1/" + path, {
        headers: { apikey: secretKey, Authorization: "Bearer " + secretKey, Accept: "application/json" },
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
    } catch {
      throw new Error("supabase_commerce_unavailable");
    }
    if (!response.ok) throw new Error("supabase_commerce_read_failed");
    const body = await response.text();
    return body ? JSON.parse(body) : [];
  }

  async function listUserOrders(userId, { limit = 30 } = {}) {
    if (!UUID_PATTERN.test(userId || "")) throw new Error("invalid_supabase_user_id");
    const rows = await request("orders?" + new URLSearchParams({
      select: "id,status,product_type,amount,currency,provider,provider_status,redirect_url,payment_method,expires_at,created_at,payload",
      user_id: "eq." + userId,
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(100, Number(limit) || 30))),
    }).toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return {
        id: row.id,
        status: row.status || "unknown",
        amount: Number.isFinite(Number(row.amount)) ? Number(row.amount) : null,
        currency: row.currency || "RUB",
        product: row.product_type || payload.product || null,
        boostAmount: Number.isFinite(Number(payload.boostAmount)) ? Number(payload.boostAmount) : undefined,
        boostStatus: payload.boostStatus || null,
        boostProgress: Number.isFinite(Number(payload.boostProgress)) ? Number(payload.boostProgress) : null,
        vipStatus: payload.vipStatus || null,
        vipDeliveryError: payload.vipDeliveryError || null,
        vipExpiresAt: iso(payload.vipExpiresAt || payload.vipPeriodEndsAt),
        vipPeriodStartsAt: iso(payload.vipPeriodStartsAt),
        vipPeriodEndsAt: iso(payload.vipPeriodEndsAt),
        promoCode: payload.promoCode || null,
        createdAt: iso(row.created_at),
        expiresAt: iso(row.expires_at),
      };
    });
  }

  async function getVipEntitlement(userId, steamId64) {
    if (!UUID_PATTERN.test(userId || "") || !validSteamId64(steamId64)) throw new Error("invalid_supabase_identity");
    const rows = await request("entitlements?" + new URLSearchParams({
      select: "id,status,expires_at,granted_at,revoked_at,payload,updated_at",
      user_id: "eq." + userId,
      steam_id64: "eq." + steamId64,
      entitlement_type: "eq.vip",
      order: "expires_at.desc.nullslast,updated_at.desc",
      limit: "20",
    }).toString());
    const items = (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      const permanent = payload.permanent === true;
      const expiresAt = iso(row.expires_at);
      return {
        id: row.id,
        status: row.status || "unknown",
        expiresAt,
        permanent: permanent && ["active", "grant_pending"].includes(row.status),
        grantedAt: iso(row.granted_at),
        revokedAt: iso(row.revoked_at),
      };
    });
    items.sort((a,b) => Number(b.permanent) - Number(a.permanent) ||
      String(b.expiresAt || "").localeCompare(String(a.expiresAt || "")));
    return items[0] || null;
  }

  return { listUserOrders, getVipEntitlement };
}

export const supabaseCommerceReadInternals = { iso, validSteamId64 };
