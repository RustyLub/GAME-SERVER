import { randomUUID } from "node:crypto";

function iso(value) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function createSupabasePaymentsAdapter({ projectUrl, secretKey, fetchImpl = fetch, now = () => new Date() }) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !secretKey) throw new Error("Supabase payments adapter is not configured");

  async function request(path, options = {}) {
    let response;
    try {
      response = await fetchImpl(baseUrl + "/rest/v1/" + path, {
        ...options,
        headers: {
          apikey: secretKey, Authorization: "Bearer " + secretKey, Accept: "application/json",
          ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}),
        },
        signal: AbortSignal.timeout(5000), cache: "no-store",
      });
    } catch { throw new Error("supabase_payments_unavailable"); }
    if (!response.ok) throw new Error("supabase_payments_request_failed");
    const body = await response.text();
    return body ? JSON.parse(body) : [];
  }

  async function rpc(name, args) {
    return request("rpc/" + name, { method: "POST", body: JSON.stringify(args) });
  }

  async function getPromoCode(code) {
    const normalized = String(code || "").trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(normalized)) return null;
    const rows = await request("promo_codes?" + new URLSearchParams({
      select: "id,code_normalized,status,expires_at,payload", code_normalized: "eq." + normalized, limit: "1",
    }).toString());
    const row = rows?.[0];
    if (!row) return null;
    const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
    return {
      ...payload, code: row.code_normalized || row.id,
      active: row.status === "active" && payload.active !== false,
      expiresAt: iso(row.expires_at) || iso(payload.expiresAt),
      usedCount: Math.max(0, Number(payload.usedCount) || 0),
      maxUses: Math.max(0, Number(payload.maxUses) || 0),
    };
  }

  async function reserveVipOrder({ userId, steamId64, displayName, orderId = randomUUID(), idempotencyKey, requestHash, promoCode = null, listAmount, amount, expiresAt, termsVersion }) {
    if (!/^[0-9a-f-]{36}$/i.test(userId || "")) throw new Error("invalid_supabase_user_id");
    return rpc("reserve_vip_order", {
      p_user_id: userId, p_steam_id64: steamId64, p_display_name: displayName || "Rusty.Lub Player",
      p_order_id: orderId, p_idempotency_key: idempotencyKey, p_request_hash: requestHash,
      p_promo_code: promoCode || null, p_list_amount: listAmount, p_amount: amount,
      p_expires_at: iso(expiresAt), p_terms_version: termsVersion, p_now: now().toISOString(),
    });
  }

  async function finalizeVipOrder({ userId, orderId, providerTransactionId, providerStatus, redirectUrl, paymentMethod }) {
    return rpc("finalize_vip_order", {
      p_user_id: userId, p_order_id: orderId, p_provider_transaction_id: providerTransactionId,
      p_provider_status: providerStatus || "PENDING", p_redirect_url: redirectUrl,
      p_payment_method: String(paymentMethod), p_now: now().toISOString(),
    });
  }

  async function failVipOrder({ userId, orderId }) {
    return rpc("fail_vip_order", { p_user_id: userId, p_order_id: orderId, p_now: now().toISOString() });
  }

  async function expireStaleVipOrders(limit = 100) {
    const result = await rpc("expire_stale_vip_orders", { p_limit: Math.max(1, Math.min(500, Number(limit) || 100)), p_now: now().toISOString() });
    const count = Number(result);
    if (!Number.isInteger(count) || count < 0) throw new Error("invalid_expired_vip_order_count");
    return count;
  }

  async function getOrder(orderId) {
    const rows = await request("orders?" + new URLSearchParams({
      select: "id,user_id,status,product_type,amount,currency,provider,provider_transaction_id,provider_status,redirect_url,payment_method,expires_at,created_at,payload",
      id: "eq." + String(orderId), limit: "1",
    }).toString());
    const row = rows?.[0];
    if (!row) return null;
    const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
    return {
      id: row.id, userId: row.user_id, status: row.status, product: row.product_type,
      amount: Number(row.amount), currency: row.currency, provider: row.provider,
      providerTransactionId: row.provider_transaction_id, providerStatus: row.provider_status,
      redirectUrl: row.redirect_url, paymentMethod: row.payment_method,
      expiresAt: iso(row.expires_at), createdAt: iso(row.created_at),
      steamId64: payload.steamId64, displayName: payload.displayName,
      promoCode: payload.promoCode || null, vipStatus: payload.vipStatus || null,
      vipPeriodStartsAt: iso(payload.vipPeriodStartsAt), vipPeriodEndsAt: iso(payload.vipPeriodEndsAt),
      ...payload,
    };
  }

  async function applyVipPaymentEvent({ orderId, providerTransactionId, providerStatus, eventKey, refundId = null, refundedAmount = 0, fullyRefunded = false, durationMs }) {
    return rpc("apply_vip_payment_event", {
      p_order_id: orderId, p_provider_transaction_id: providerTransactionId,
      p_provider_status: providerStatus, p_event_key: eventKey, p_refund_id: refundId,
      p_refunded_amount: refundedAmount, p_fully_refunded: fullyRefunded,
      p_duration_ms: durationMs, p_now: now().toISOString(),
    });
  }

  async function listUserOrders(userId, { limit = 30 } = {}) {
    const rows = await request("orders?" + new URLSearchParams({
      select: "id,status,product_type,amount,currency,provider,provider_status,redirect_url,payment_method,expires_at,created_at,payload",
      user_id: "eq." + userId, order: "created_at.desc",
      limit: String(Math.max(1, Math.min(100, Number(limit) || 30))),
    }).toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return {
        id: row.id, status: row.status || "unknown", amount: Number(row.amount), currency: row.currency || "RUB",
        product: row.product_type || payload.product || null, vipStatus: payload.vipStatus || null,
        vipDeliveryError: payload.vipDeliveryError || null, vipExpiresAt: iso(payload.vipExpiresAt || payload.vipPeriodEndsAt),
        vipPeriodStartsAt: iso(payload.vipPeriodStartsAt), vipPeriodEndsAt: iso(payload.vipPeriodEndsAt),
        promoCode: payload.promoCode || null, customerReplies: Array.isArray(payload.customerReplies) ? payload.customerReplies : [], createdAt: iso(row.created_at), expiresAt: iso(row.expires_at),
      };
    });
  }

  async function getAdminVipStatus(steamId64) {
    const rows = await request("entitlements?" + new URLSearchParams({
      select: "id,status,expires_at,payload,updated_at",
      steam_id64: "eq." + steamId64, entitlement_type: "eq.vip",
      order: "expires_at.desc.nullslast,updated_at.desc", limit: "20",
    }).toString());
    const items = (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      const expiresAt = iso(row.expires_at);
      const permanent = payload.permanent === true;
      const status = row.status === "active" && !permanent && !(Date.parse(expiresAt || "") > now().getTime())
        ? "expired" : (row.status || "unknown");
      return { status, permanent: permanent && ["active", "grant_pending"].includes(status), expiresAt };
    });
    items.sort((a,b) => Number(b.permanent) - Number(a.permanent) || String(b.expiresAt || "").localeCompare(String(a.expiresAt || "")));
    return items[0] || null;
  }

  async function adminGrantVip({ steamId64, actorUid, grantId, duration, reason, durationMs }) {
    return rpc("admin_grant_vip", {
      p_steam_id64: steamId64, p_actor_uid: actorUid, p_grant_id: grantId,
      p_duration: duration, p_reason: reason, p_duration_ms: durationMs, p_now: now().toISOString(),
    });
  }

  async function adminRevokeVip({ steamId64, actorUid, actionId, reason }) {
    return rpc("admin_revoke_vip", {
      p_steam_id64: steamId64, p_actor_uid: actorUid, p_action_id: actionId,
      p_reason: reason, p_now: now().toISOString(),
    });
  }

  async function getVipEntitlement(userId, steamId64) {
    const rows = await request("entitlements?" + new URLSearchParams({
      select: "id,status,expires_at,granted_at,revoked_at,payload,updated_at",
      user_id: "eq." + userId, steam_id64: "eq." + steamId64, entitlement_type: "eq.vip",
      order: "expires_at.desc.nullslast,updated_at.desc", limit: "20",
    }).toString());
    const items = (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return {
        id: row.id, status: row.status || "unknown", expiresAt: iso(row.expires_at),
        permanent: payload.permanent === true && ["active", "grant_pending"].includes(row.status),
        grantedAt: iso(row.granted_at), revokedAt: iso(row.revoked_at),
      };
    });
    items.sort((a,b) => Number(b.permanent) - Number(a.permanent) || String(b.expiresAt || "").localeCompare(String(a.expiresAt || "")));
    return items[0] || null;
  }

  return { getPromoCode, reserveVipOrder, finalizeVipOrder, failVipOrder, expireStaleVipOrders, getOrder, applyVipPaymentEvent, listUserOrders, getVipEntitlement, getAdminVipStatus, adminGrantVip, adminRevokeVip };
}
