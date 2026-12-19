import { randomUUID } from "node:crypto";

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

  async function request(path, options = {}) {
    let response;
    try {
      response = await fetchImpl(baseUrl + "/rest/v1/" + path, {
        ...options,
        headers: {
          apikey: secretKey,
          Authorization: "Bearer " + secretKey,
          Accept: "application/json",
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {}),
        },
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

  async function getCmsSite(siteId) {
    const id = String(siteId || "").trim();
    if (!/^[a-z0-9-]{3,80}$/.test(id)) return null;
    const rows = await request("cms_sites?" + new URLSearchParams({
      select: "id,domain,status,created_at,updated_at,payload",
      id: "eq." + id,
      limit: "1",
    }).toString());
    const row = rows?.[0];
    if (!row) return null;
    const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
    return {
      ...payload, id: row.id, domain: row.domain, status: row.status || "active",
      name: payload.name || row.domain || row.id,
      createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
    };
  }

  async function listCmsSites({ limit = 100 } = {}) {
    const rows = await request("cms_sites?" + new URLSearchParams({
      select: "id,domain,status,created_at,updated_at,payload",
      order: "created_at.asc",
      limit: String(Math.max(1, Math.min(500, Number(limit) || 100))),
    }).toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return {
        ...payload, id: row.id, domain: row.domain, status: row.status || "active",
        name: payload.name || row.domain || row.id,
        createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
      };
    });
  }

  async function findCmsSiteByDomain(domain) {
    const normalized = String(domain || "").trim().toLowerCase().replace(/^www\./, "");
    if (!normalized) return null;
    const rows = await request("cms_sites?" + new URLSearchParams({
      select: "id,domain,status,created_at,updated_at,payload",
      domain: "eq." + normalized,
      status: "eq.active",
      limit: "1",
    }).toString());
    const row = rows?.[0];
    if (!row) return null;
    const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
    return { ...payload, id: row.id, domain: row.domain, status: row.status || "active", name: payload.name || row.domain, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
  }

  async function saveCmsSite(siteId, data, { createOnly = false } = {}) {
    const id = String(siteId || "").trim();
    if (!/^[a-z0-9-]{3,80}$/.test(id)) throw new Error("invalid_cms_site_id");
    const nowIso = new Date().toISOString();
    const row = {
      id,
      domain: String(data.domain || "").trim().toLowerCase(),
      status: data.status || "active",
      created_at: iso(data.createdAt) || nowIso,
      updated_at: nowIso,
      payload: { ...data, id, updatedAt: nowIso },
    };
    const query = createOnly ? "" : "?on_conflict=id";
    const prefer = createOnly ? "return=representation" : "resolution=merge-duplicates,return=representation";
    const rows = await request("cms_sites" + query, {
      method: "POST",
      headers: { Prefer: prefer },
      body: JSON.stringify(row),
    });
    return rows?.[0] ? { ...row.payload, id, domain: row.domain, status: row.status, createdAt: iso(rows[0].created_at) || row.created_at, updatedAt: iso(rows[0].updated_at) || nowIso } : row.payload;
  }

  async function listCmsPages(siteId, { limit = 500 } = {}) {
    const rows = await request("cms_site_pages?" + new URLSearchParams({
      select: "site_id,page_id,slug,status,created_at,updated_at,payload",
      site_id: "eq." + String(siteId),
      order: "created_at.asc",
      limit: String(Math.max(1, Math.min(1000, Number(limit) || 500))),
    }).toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return { ...payload, id: row.page_id, slug: row.slug, status: row.status, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
    }).sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  }

  async function getCmsPage(siteId, pageId) {
    const rows = await request("cms_site_pages?" + new URLSearchParams({
      select: "site_id,page_id,slug,status,created_at,updated_at,payload",
      site_id: "eq." + String(siteId),
      page_id: "eq." + String(pageId),
      limit: "1",
    }).toString());
    const row = rows?.[0];
    if (!row) return null;
    const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
    return { ...payload, id: row.page_id, slug: row.slug, status: row.status, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
  }

  async function saveCmsPage(siteId, pageId, data, { createOnly = false } = {}) {
    const nowIso = new Date().toISOString();
    const row = {
      site_id: String(siteId),
      page_id: String(pageId),
      slug: String(data.slug || ""),
      status: data.status || "draft",
      created_at: iso(data.createdAt) || nowIso,
      updated_at: nowIso,
      payload: { ...data, id: String(pageId), updatedAt: nowIso },
    };
    const query = createOnly ? "" : "?on_conflict=site_id,page_id";
    const prefer = createOnly ? "return=representation" : "resolution=merge-duplicates,return=representation";
    const rows = await request("cms_site_pages" + query, {
      method: "POST",
      headers: { Prefer: prefer },
      body: JSON.stringify(row),
    });
    return rows?.[0] ? { ...row.payload, id: String(pageId), slug: row.slug, status: row.status, createdAt: iso(rows[0].created_at) || row.created_at, updatedAt: iso(rows[0].updated_at) || nowIso } : row.payload;
  }

  async function deleteCmsPage(siteId, pageId) {
    await deleteCmsPageVersions(siteId, pageId);
    await request("cms_site_pages?" + new URLSearchParams({ site_id: "eq." + String(siteId), page_id: "eq." + String(pageId) }).toString(), {
      method: "DELETE", headers: { Prefer: "return=minimal" },
    });
  }

  async function listCmsPageVersions(siteId, pageId, { limit = 50 } = {}) {
    const rows = await request("cms_page_versions?" + new URLSearchParams({
      select: "site_id,page_id,version_id,created_at,payload",
      site_id: "eq." + String(siteId),
      page_id: "eq." + String(pageId),
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(100, Number(limit) || 50))),
    }).toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return { id: row.version_id, ...payload, createdAt: iso(row.created_at) };
    });
  }

  async function createCmsPageVersion(siteId, pageId, data) {
    const versionId = randomUUID();
    const createdAt = new Date().toISOString();
    const payload = { ...data, createdAt };
    await request("cms_page_versions", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ site_id: String(siteId), page_id: String(pageId), version_id: versionId, created_at: createdAt, payload }),
    });
    return versionId;
  }

  async function getCmsPageVersion(siteId, pageId, versionId) {
    const rows = await request("cms_page_versions?" + new URLSearchParams({
      select: "version_id,created_at,payload",
      site_id: "eq." + String(siteId),
      page_id: "eq." + String(pageId),
      version_id: "eq." + String(versionId),
      limit: "1",
    }).toString());
    const row = rows?.[0];
    return row ? { id: row.version_id, ...(row.payload || {}), createdAt: iso(row.created_at) } : null;
  }

  async function deleteCmsPageVersions(siteId, pageId) {
    await request("cms_page_versions?" + new URLSearchParams({
      site_id: "eq." + String(siteId),
      page_id: "eq." + String(pageId),
    }).toString(), { method: "DELETE", headers: { Prefer: "return=minimal" } });
  }

  async function deleteCmsPageVersion(siteId, pageId, versionId) {
    await request("cms_page_versions?" + new URLSearchParams({
      site_id: "eq." + String(siteId),
      page_id: "eq." + String(pageId),
      version_id: "eq." + String(versionId),
    }).toString(), { method: "DELETE", headers: { Prefer: "return=minimal" } });
  }

  async function getCmsPrivateData(siteId, documentId) {
    const rows = await request("cms_private_data?" + new URLSearchParams({
      select: "site_id,document_id,updated_at,payload",
      site_id: "eq." + String(siteId),
      document_id: "eq." + String(documentId),
      limit: "1",
    }).toString());
    const row = rows?.[0];
    return row ? { ...(row.payload || {}), updatedAt: iso(row.updated_at) } : null;
  }

  async function saveCmsPrivateData(siteId, documentId, payload) {
    const updatedAt = new Date().toISOString();
    await request("cms_private_data?on_conflict=site_id,document_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ site_id: String(siteId), document_id: String(documentId), updated_at: updatedAt, payload }),
    });
    return { ...payload, updatedAt };
  }

  async function listCmsApiKeys(siteId, { limit = 50 } = {}) {
    const query = new URLSearchParams({
      select: "id,status,created_at,payload",
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(200, Number(limit) || 50))),
    });
    query.set("payload->>siteId", "eq." + String(siteId));
    const rows = await request("api_keys?" + query.toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return { id: row.id, name: payload.name || "", prefix: payload.prefix || "", createdAt: iso(row.created_at), revoked: row.status !== "active" };
    });
  }

  async function createCmsApiKey({ siteId, name, prefix, tokenHash, createdBy }) {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    await request("api_keys", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id, key_hash: tokenHash, status: "active", created_at: createdAt,
        payload: { siteId, name, prefix, createdBy, revoked: false },
      }),
    });
    return { id, name, prefix, createdAt, revoked: false };
  }

  async function revokeCmsApiKey(siteId, keyId, actorUid) {
    const rows = await request("api_keys?" + new URLSearchParams({
      select: "id,status,payload",
      id: "eq." + String(keyId),
      limit: "1",
    }).toString());
    const row = rows?.[0];
    const payload = row?.payload && typeof row.payload === "object" ? row.payload : {};
    if (!row || payload.siteId !== siteId) return false;
    await request("api_keys?id=eq." + encodeURIComponent(String(keyId)), {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "revoked",
        payload: { ...payload, revoked: true, revokedAt: new Date().toISOString(), revokedBy: actorUid },
      }),
    });
    return true;
  }

  async function findCmsApiKeyByHash(tokenHash) {
    const rows = await request("api_keys?" + new URLSearchParams({
      select: "id,status,payload",
      key_hash: "eq." + String(tokenHash),
      status: "eq.active",
      limit: "1",
    }).toString());
    const row = rows?.[0];
    return row ? { id: row.id, ...(row.payload || {}) } : null;
  }

  async function getSiteContent() {
    const rows = await request("site_content?" + new URLSearchParams({
      select: "id,updated_at,payload",
      id: "eq.main",
      limit: "1",
    }).toString());
    const row = rows?.[0];
    return row && row.payload && typeof row.payload === "object"
      ? { ...row.payload, updatedAt: iso(row.updated_at) }
      : null;
  }

  async function saveSiteContent(content) {
    const updatedAt = new Date().toISOString();
    await request("site_content?on_conflict=id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ id: "main", updated_at: updatedAt, payload: content }),
    });
    return { ...content, updatedAt };
  }

  async function getPromoCode(code) {
    const normalized = String(code || "").trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(normalized)) return null;
    const rows = await request("promo_codes?" + new URLSearchParams({
      select: "id,code_normalized,status,expires_at,created_at,payload",
      code_normalized: "eq." + normalized,
      limit: "1",
    }).toString());
    const row = rows?.[0];
    if (!row) return null;
    const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
    return {
      ...payload,
      code: row.code_normalized || row.id,
      active: row.status === "active" && payload.active !== false,
      expiresAt: iso(row.expires_at) || iso(payload.expiresAt),
      createdAt: iso(row.created_at) || iso(payload.createdAt),
      usedCount: Math.max(0, Number(payload.usedCount) || 0),
      maxUses: Math.max(0, Number(payload.maxUses) || 0),
    };
  }

  async function listPromoCodes(siteId, { limit = 500 } = {}) {
    const rows = await request("promo_codes?" + new URLSearchParams({
      select: "id,code_normalized,status,expires_at,created_at,payload",
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(1000, Number(limit) || 500))),
    }).toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return {
        ...payload,
        code: row.code_normalized || row.id,
        active: row.status === "active" && payload.active !== false,
        expiresAt: iso(row.expires_at) || iso(payload.expiresAt),
        createdAt: iso(row.created_at) || iso(payload.createdAt),
        usedCount: Math.max(0, Number(payload.usedCount) || 0),
        maxUses: Math.max(0, Number(payload.maxUses) || 0),
      };
    }).filter((promo) => !siteId || (promo.siteId || "rusty-lub-online") === siteId);
  }

  async function savePromoCode(code, data, { createOnly = false } = {}) {
    const normalized = String(code || "").trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(normalized)) throw new Error("invalid_promo_code");
    const nowIso = new Date().toISOString();
    const payload = { ...data, code: normalized, updatedAt: nowIso };
    const row = {
      id: normalized,
      code_normalized: normalized,
      status: data.active === false ? "inactive" : "active",
      created_at: iso(data.createdAt) || nowIso,
      expires_at: iso(data.expiresAt),
      payload,
    };
    const query = createOnly ? "" : "?on_conflict=id";
    const prefer = createOnly ? "return=representation" : "resolution=merge-duplicates,return=representation";
    const rows = await request("promo_codes" + query, {
      method: "POST",
      headers: { Prefer: prefer },
      body: JSON.stringify(row),
    });
    return rows?.[0] ? { ...payload, ...rows[0].payload, code: normalized } : payload;
  }

  async function updatePromoCode(code, nextCode, data) {
    const normalized = String(code || "").trim().toUpperCase();
    const nextNormalized = String(nextCode || "").trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(normalized) || !/^[A-Z0-9_-]{3,32}$/.test(nextNormalized)) {
      throw new Error("invalid_promo_code");
    }
    const result = await request("rpc/admin_update_promo_code", {
      method: "POST",
      body: JSON.stringify({
        p_code: normalized,
        p_new_code: nextNormalized,
        p_payload: data,
        p_status: data.active === false ? "inactive" : "active",
        p_expires_at: iso(data.expiresAt),
        p_now: new Date().toISOString(),
      }),
    });
    if (result?.error) {
      if (result.error === "code_exists") throw new Error("promo_code_exists");
      if (result.error === "promo_not_found") throw new Error("promo_not_found");
      if (result.error === "max_uses_below_used_count") throw new Error("max_uses_below_used_count");
      if (result.error === "promo_was_used") throw new Error("promo_was_used");
      throw new Error("promo_update_failed");
    }
    return result?.promo || null;
  }

  async function deletePromoCode(code) {
    const normalized = String(code || "").trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(normalized)) throw new Error("invalid_promo_code");
    const result = await request("rpc/admin_delete_promo_code", {
      method: "POST",
      body: JSON.stringify({ p_code: normalized }),
    });
    if (result?.error === "promo_was_used") return false;
    if (result?.error === "promo_not_found") return false;
    if (result?.ok !== true) throw new Error("promo_delete_failed");
    return true;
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

  async function recordAdminAudit({ actorUid, role, action, target, details = {}, siteId = null }) {
    const createdAt = new Date().toISOString();
    await request("admin_audit", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        actor_uid: String(actorUid || "").slice(0, 128) || null,
        action: String(action || "admin_action").slice(0, 80),
        target: String(target || "").slice(0, 256) || null,
        created_at: createdAt,
        payload: { role: String(role || "user").slice(0, 24), details, siteId: siteId || null },
      }),
    });
    return { actor: actorUid, role, action, target, details, siteId, at: createdAt };
  }

  async function listAdminAudit({ siteId, action, actor, limit = 500 } = {}) {
    const query = new URLSearchParams({
      select: "id,actor_uid,action,target,created_at,payload",
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(1000, Number(limit) || 500))),
    });
    query.set("action", "not.like.user_activity:*");
    if (action) query.set("action", "eq." + String(action).slice(0, 80));
    const rows = await request("admin_audit?" + query.toString());
    return (rows || []).filter((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return !String(row.action || "").startsWith("user_activity:") &&
        (!siteId || payload.siteId === siteId || (!payload.siteId && siteId === "rusty-lub-online")) &&
        (!actor || row.actor_uid === actor);
    }).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return {
        id: String(row.id),
        actor: row.actor_uid || null,
        role: payload.role || "user",
        action: row.action,
        target: row.target || null,
        details: payload.details || {},
        siteId: payload.siteId || null,
        at: iso(row.created_at),
      };
    });
  }

  async function purgeExpiredPrivateAccess({ cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(), limit = 400 } = {}) {
    const rows = await request("cms_private_access_logs?" + new URLSearchParams({
      select: "site_id,log_id",
      created_at: "lt." + cutoff,
      order: "created_at.asc",
      limit: String(Math.max(1, Math.min(1000, Number(limit) || 400))),
    }).toString());
    const bySite = new Map();
    for (const row of rows || []) {
      const ids = bySite.get(row.site_id) || [];
      ids.push(row.log_id);
      bySite.set(row.site_id, ids);
    }
    for (const [siteId, ids] of bySite) {
      await request("cms_private_access_logs?" + new URLSearchParams({
        site_id: "eq." + siteId,
        log_id: "in.(" + ids.map((id) => '"' + String(id).replace(/"/g, "") + '"').join(",") + ")",
      }).toString(), { method: "DELETE", headers: { Prefer: "return=minimal" } });
    }
    return (rows || []).length;
  }

  async function getPrivateAccess(siteId, logId) {
    const rows = await request("cms_private_access_logs?" + new URLSearchParams({
      select: "site_id,log_id,expires_at,hits,created_at,payload",
      site_id: "eq." + String(siteId),
      log_id: "eq." + String(logId),
      limit: "1",
    }).toString());
    const row = rows?.[0];
    return row ? { id: row.log_id, ...(row.payload || {}), siteId: row.site_id, hits: Number(row.hits) || 0, createdAt: iso(row.created_at), expiresAt: iso(row.expires_at) } : null;
  }

  async function upsertPrivateAccess(siteId, logId, data, { incrementHits = true } = {}) {
    const current = await getPrivateAccess(siteId, logId);
    const now = new Date().toISOString();
    const createdAt = current?.createdAt || data.createdAt || now;
    const hits = Math.max(0, Number(current?.hits) || 0) + (incrementHits ? 1 : 0);
    const payload = { ...data, siteId, createdAt, lastSeenAt: data.lastSeenAt || now };
    await request("cms_private_access_logs?on_conflict=site_id,log_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        site_id: String(siteId), log_id: String(logId), created_at: createdAt,
        expires_at: iso(data.expiresAt) || new Date(Date.parse(createdAt) + 30 * 24 * 60 * 60 * 1000).toISOString(),
        hits, payload,
      }),
    });
    return { id: String(logId), ...payload, hits };
  }

  async function listPrivateAccess(siteId, { limit = 2000 } = {}) {
    const rows = await request("cms_private_access_logs?" + new URLSearchParams({
      select: "site_id,log_id,expires_at,hits,created_at,payload",
      site_id: "eq." + String(siteId),
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(5000, Number(limit) || 2000))),
    }).toString());
    return (rows || []).map((row) => ({
      id: row.log_id, ...(row.payload || {}), siteId: row.site_id,
      hits: Number(row.hits) || 0, createdAt: iso(row.created_at), expiresAt: iso(row.expires_at),
    }));
  }

  async function isIpBlocked(ip) {
    const rows = await request("security_blocked_ips?" + new URLSearchParams({
      select: "ip_key,expires_at,payload",
      ip_key: "eq." + String(ip),
      limit: "1",
    }).toString());
    const row = rows?.[0];
    if (!row) return false;
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) return false;
    return row.payload?.active !== false;
  }

  async function setIpBlocked(ip, blocked, actorUid, reason = null) {
    const now = new Date().toISOString();
    await request("security_blocked_ips?on_conflict=ip_key", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        ip_key: String(ip), updated_at: now, expires_at: null,
        payload: { active: blocked === true, reason: reason ? String(reason).slice(0, 200) : null, updatedBy: actorUid || null, updatedAt: now, ...(blocked ? { blockedAt: now, blockedBy: actorUid || null } : { unblockedAt: now, unblockedBy: actorUid || null }) },
      }),
    });
    return { ip, blocked: blocked === true };
  }

  async function getUserPrivateSecurity(legacyUserUid) {
    const rows = await request("user_private_security?" + new URLSearchParams({
      select: "legacy_user_uid,document_id,payload",
      legacy_user_uid: "eq." + String(legacyUserUid),
      document_id: "eq.access",
      limit: "1",
    }).toString());
    return rows?.[0]?.payload && typeof rows[0].payload === "object" ? rows[0].payload : {};
  }

  async function saveUserPrivateSecurity(legacyUserUid, payload) {
    await request("user_private_security?on_conflict=legacy_user_uid,document_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ legacy_user_uid: String(legacyUserUid), document_id: "access", updated_at: new Date().toISOString(), payload }),
    });
    return payload;
  }

  async function createF7Report(report) {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const payload = {
      reporterName: report.reporterName,
      reporterSteamId: report.reporterSteamId,
      targetName: report.targetName,
      targetSteamId: report.targetSteamId,
      subject: report.subject,
      message: report.message,
      reportType: report.reportType,
      sourceTimestamp: report.sourceTimestamp || null,
    };
    await request("rust_f7_reports", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id, status: "new", steam_id64: report.targetSteamId,
        created_at: createdAt, handled_by: null, payload,
      }),
    });
    return { id, status: "new", createdAt };
  }

  async function listF7Reports({ limit = 300 } = {}) {
    const rows = await request("rust_f7_reports?" + new URLSearchParams({
      select: "id,status,steam_id64,created_at,handled_by,payload",
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(1000, Number(limit) || 300))),
    }).toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return {
        id: row.id, status: row.status || "new", targetSteamId: row.steam_id64 || payload.targetSteamId,
        reporterName: payload.reporterName || "—", reporterSteamId: payload.reporterSteamId || "",
        targetName: payload.targetName || "—", subject: payload.subject || "", message: payload.message || "",
        reportType: payload.reportType || "F7 / report", createdAt: iso(row.created_at),
        handledBy: row.handled_by || null,
      };
    });
  }

  async function updateF7Report(reportId, status, handledBy) {
    const rows = await request("rust_f7_reports?" + new URLSearchParams({
      select: "id,status,steam_id64,created_at,handled_by,payload",
      id: "eq." + String(reportId),
      limit: "1",
    }).toString());
    const row = rows?.[0];
    if (!row) return null;
    const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
    await request("rust_f7_reports?id=eq." + encodeURIComponent(String(reportId)), {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status, handled_by: handledBy, payload: { ...payload, handledBy } }),
    });
    return { id: row.id, status, targetSteamId: row.steam_id64 || payload.targetSteamId };
  }

  async function recordPunishment({ id, actor, siteId, steamId64, nickname, type, reason, durationSeconds = 0, permanent = false }) {
    const createdAt = new Date().toISOString();
    const rowId = String(id || randomUUID());
    const payload = { actor, administrator: actor, siteId: siteId || "rusty-lub-online", steamId64, nickname, type, reason, durationSeconds, permanent, at: createdAt };
    await request("punishments", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: rowId,
        legacy_user_uid: actor || null,
        steam_id64: steamId64,
        status: String(type || "recorded").slice(0, 32),
        created_at: createdAt,
        payload,
      }),
    });
    return { id: rowId, ...payload };
  }

  async function listPunishments(siteId, { limit = 500 } = {}) {
    const rows = await request("punishments?" + new URLSearchParams({
      select: "id,legacy_user_uid,steam_id64,status,created_at,payload",
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(1000, Number(limit) || 500))),
    }).toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return { id: row.id, ...payload, actor: payload.actor || row.legacy_user_uid || null, steamId64: row.steam_id64 || payload.steamId64, type: payload.type || row.status, at: iso(row.created_at) || payload.at || null };
    }).filter((row) => !siteId || (row.siteId || "rusty-lub-online") === siteId);
  }

  async function listOverviewOrders(siteId, { limit = 500 } = {}) {
    const rows = await request("orders?" + new URLSearchParams({
      select: "id,status,product_type,amount,created_at,payload",
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(500, Number(limit) || 500))),
    }).toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return {
        id: row.id,
        amount: row.amount == null ? null : Number(row.amount),
        status: row.status || "",
        promoCode: payload.promoCode || null,
        createdAt: iso(row.created_at),
        paidAt: iso(payload.paidAt),
        product: payload.product || payload.productName || payload.vipTitle || row.product_type || "Товар",
        productName: payload.productName || null,
        vipTitle: payload.vipTitle || null,
        vipStatus: payload.vipStatus || null,
        fulfillmentStatus: payload.fulfillmentStatus || null,
        vipDeliveryError: payload.vipDeliveryError || null,
        siteId: payload.siteId || null,
      };
    }).filter((row) => !siteId || (row.siteId || "rusty-lub-online") === siteId);
  }

  async function listOverviewEntitlements(siteId, { limit = 500 } = {}) {
    const rows = await request("entitlements?" + new URLSearchParams({
      select: "id,status,expires_at,payload",
      order: "updated_at.desc",
      limit: String(Math.max(1, Math.min(500, Number(limit) || 500))),
    }).toString());
    return (rows || []).map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      return {
        id: row.id,
        status: row.status || "unknown",
        expiresAt: iso(row.expires_at),
        siteId: payload.siteId || null,
      };
    }).filter((row) => !siteId || (row.siteId || "rusty-lub-online") === siteId);
  }

  async function listOverviewWipes(siteId, { limit = 100 } = {}) {
    const rows = await request("rust_stats_wipes?" + new URLSearchParams({
      select: "id,kind,started_at,ended_at,created_at,metadata",
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(100, Number(limit) || 100))),
    }).toString());
    return (rows || []).map((row) => {
      const metadata = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
      return {
        id: row.id,
        kind: row.kind || "map",
        createdAt: iso(row.created_at || row.started_at),
        wipedAt: iso(metadata.wipedAt || row.started_at),
        nextWipeAt: iso(metadata.nextWipeAt),
        siteId: metadata.siteId || null,
      };
    }).filter((row) => row.kind !== "tracking" && (!siteId || (row.siteId || "rusty-lub-online") === siteId));
  }

  // One cheap, uncached snapshot used by the admin panel to notice new site activity within seconds.
  async function getLiveSnapshot(siteId, { limit = 15 } = {}) {
    const lim = String(Math.max(1, Math.min(50, Number(limit) || 15)));
    const degraded = [];
    const read = async (name, table, params) => {
      try { return await request(table + "?" + new URLSearchParams(params).toString()); }
      catch { degraded.push(name); return []; }
    };
    const [orders, conversations, messages, pages, users, reports] = await Promise.all([
      read("orders", "orders", { select: "id,status,product_type,amount,currency,created_at,updated_at,payload", order: "created_at.desc", limit: lim }),
      read("support", "support_conversations", { select: "id,conversation_type,user_id,order_id,subject,status,created_at,last_message_at", order: "last_message_at.desc", limit: lim }),
      read("messages", "support_messages", { select: "id,conversation_id,sender_role,message,created_at", sender_role: "eq.customer", internal_only: "eq.false", order: "created_at.desc", limit: lim }),
      read("pages", "cms_site_pages", { select: "page_id,slug,status,created_at,updated_at,payload", site_id: "eq." + String(siteId), order: "updated_at.desc", limit: lim }),
      read("users", "app_users", { select: "id,display_name,steam_id64,created_at", order: "created_at.desc", limit: lim }),
      read("reports", "rust_f7_reports", { select: "id,status,steam_id64,created_at", order: "created_at.desc", limit: lim }),
    ]);
    const openStatuses = "in.(open,in_review,waiting_user)";
    const [openSupport, pendingOrders, newReports, pageCount] = await Promise.all([
      read("support", "support_conversations", { select: "id,conversation_type", status: openStatuses, limit: "1000" }),
      read("orders", "orders", { select: "id", status: "in.(creating,pending)", limit: "1000" }),
      read("reports", "rust_f7_reports", { select: "id", status: "eq.new", limit: "1000" }),
      read("pages", "cms_site_pages", { select: "page_id,status", site_id: "eq." + String(siteId), limit: "1000" }),
    ]);
    const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
    return {
      serverTime: new Date().toISOString(),
      siteId,
      degraded: [...new Set(degraded)],
      counters: {
        supportOpenUser: openSupport.filter((row) => row.conversation_type === "user").length,
        supportOpenOrder: openSupport.filter((row) => row.conversation_type === "order").length,
        ordersPending: pendingOrders.length,
        reportsNew: newReports.length,
        pagesTotal: pageCount.length,
        pagesPublished: pageCount.filter((row) => row.status === "published").length,
      },
      orders: orders.map((row) => {
        const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
        return { id: row.id, status: row.status || "", amount: row.amount == null ? null : Number(row.amount), currency: row.currency || "RUB", product: text(payload.product || payload.productName || payload.vipTitle || row.product_type || "Товар", 80), at: iso(row.created_at), updatedAt: iso(row.updated_at), siteId: payload.siteId || null };
      }).filter((row) => !row.siteId || row.siteId === siteId),
      support: conversations.map((row) => ({ id: row.id, type: row.conversation_type, subject: text(row.subject, 100), status: row.status, orderId: row.order_id || null, at: iso(row.created_at), lastMessageAt: iso(row.last_message_at) })),
      messages: messages.map((row) => ({ id: row.id, conversationId: row.conversation_id, preview: text(row.message, 120), at: iso(row.created_at) })),
      pages: pages.map((row) => {
        const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
        return { id: row.page_id, slug: row.slug, title: text(payload.title || payload.name || row.slug, 80), status: row.status, at: iso(row.created_at), updatedAt: iso(row.updated_at) };
      }),
      users: users.map((row) => ({ id: row.id, name: text(row.display_name || "Игрок", 60), steamId64: row.steam_id64 || null, at: iso(row.created_at) })),
      reports: reports.map((row) => ({ id: row.id, status: row.status, steamId64: row.steam_id64 || null, at: iso(row.created_at) })),
    };
  }

  return { getLiveSnapshot, listUserOrders, listOverviewOrders, listOverviewEntitlements, listOverviewWipes, getVipEntitlement, getCmsSite, listCmsSites, findCmsSiteByDomain, saveCmsSite, listCmsPages, getCmsPage, saveCmsPage, deleteCmsPage, listCmsPageVersions, createCmsPageVersion, getCmsPageVersion, deleteCmsPageVersions, deleteCmsPageVersion, getCmsPrivateData, saveCmsPrivateData, listCmsApiKeys, createCmsApiKey, revokeCmsApiKey, findCmsApiKeyByHash, getSiteContent, saveSiteContent, getPromoCode, listPromoCodes, savePromoCode, updatePromoCode, deletePromoCode, recordAdminAudit, listAdminAudit, getPrivateAccess, upsertPrivateAccess, listPrivateAccess, isIpBlocked, setIpBlocked, getUserPrivateSecurity, saveUserPrivateSecurity, purgeExpiredPrivateAccess, createF7Report, listF7Reports, updateF7Report, recordPunishment, listPunishments };
}

export const supabaseCommerceReadInternals = { iso, validSteamId64 };
