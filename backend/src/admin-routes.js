import {
  cleanReason, cleanText, normalizePromoCode, sanitizeSiteContent, validatePromoInput,
} from "./admin-tools.js";
import { getActiveBan } from "./user-registry.js";

const STEAM_UID = /^steam_\d{17}$/;
const CONTENT_DOC = ["siteContent", "main"];

// Admin panel API. Every route needs a verified Steam session of an owner or admin.
export function registerAdminRoutes({
  app, db, auth, FieldValue, Timestamp, authenticatedSteamUid, requestFrontendOrigin,
  ownerIds, sendRconCommand, status, ensurePublicId,
}) {
  async function contextFor(req) {
    const uid = await authenticatedSteamUid(req);
    const steamId = uid.slice("steam_".length);
    if (ownerIds.has(steamId)) return { uid, steamId, role: "owner" };
    const snapshot = await db.collection("users").doc(uid).get();
    if (snapshot.data()?.role === "admin") return { uid, steamId, role: "admin" };
    throw new Error("forbidden");
  }

  const guard = (minimum, handler) => async (req, res) => {
    if (!requestFrontendOrigin(req)) return res.sendStatus(403);
    res.setHeader("Cache-Control", "no-store");
    let context;
    try { context = await contextFor(req); }
    catch (error) { return res.status(error?.message === "forbidden" ? 403 : 401).json({ error: error?.message === "forbidden" ? "forbidden" : "unauthorized" }); }
    if (minimum === "owner" && context.role !== "owner") return res.status(403).json({ error: "owner_only" });
    const requestedSiteId = String(req.headers["x-site-id"] || "").trim();
    if (requestedSiteId && !req.path.startsWith("/cms/sites")) {
      try {
        if (requestedSiteId === "rusty-lub-online") await ensureDefaultSite();
        const site = await db.collection("cmsSites").doc(requestedSiteId).get();
        if (!site.exists || site.data()?.status !== "active") return res.status(404).json({ error: "site_not_available" });
        context.siteId = requestedSiteId;
      } catch {
        return res.status(500).json({ error: "site_context_failed" });
      }
    }
    try { return await handler(req, res, context); }
    catch (error) {
      console.error("Admin request failed:", req.method, req.path, error?.message || "unknown error");
      return res.status(500).json({ error: "admin_request_failed" });
    }
  };

  const audit = (context, action, target, details = {}) =>
    db.collection("adminAudit").add({ actor: context.uid, role: context.role, action, target, details, at: FieldValue.serverTimestamp() })
      .catch(() => {});

  const iso = (value) => value?.toDate?.().toISOString() || null;

  app.get("/cms/me", guard("admin", async (_req, res, context) => {
    const publicId = await ensurePublicId(context.uid).catch(() => null);
    return res.json({ role: context.role, steamId64: context.steamId, publicId });
  }));

  // --- Multi-site registry ------------------------------------------------
  // The primary Rusty.Lub site is provisioned lazily and idempotently.
  const DEFAULT_SITE = {
    id: "rusty-lub-online",
    domain: "rusty-lub.online",
    name: "Rusty.Lub",
    status: "active",
  };
  const siteRow = (doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      domain: data.domain,
      name: data.name,
      status: data.status || "active",
      createdAt: iso(data.createdAt),
      updatedAt: iso(data.updatedAt),
    };
  };
  async function ensureDefaultSite() {
    const ref = db.collection("cmsSites").doc(DEFAULT_SITE.id);
    const snapshot = await ref.get();
    if (!snapshot.exists) {
      await ref.create({
        ...DEFAULT_SITE,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }).catch((error) => {
        if (error?.code !== 6 && !/already exists/i.test(error?.message || "")) throw error;
      });
    }
  }
  const normalizeSiteDomain = (value) => {
    if (typeof value !== "string") return null;
    const domain = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    if (domain.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) return null;
    return domain;
  };

  app.get("/cms/sites", guard("admin", async (_req, res) => {
    await ensureDefaultSite();
    const snapshot = await db.collection("cmsSites").orderBy("createdAt", "asc").get();
    return res.json({ sites: snapshot.docs.map(siteRow) });
  }));

  app.post("/cms/sites", guard("admin", async (req, res, context) => {
    const domain = normalizeSiteDomain(req.body?.domain);
    const name = cleanText(req.body?.name || domain || "", 80);
    if (!domain || !name) return res.status(400).json({ error: "invalid_site" });
    const id = domain.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
    const ref = db.collection("cmsSites").doc(id);
    try {
      await ref.create({
        id, domain, name, status: "active",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdBy: context.uid,
      });
    } catch (error) {
      if (error?.code === 6 || /already exists/i.test(error?.message || "")) return res.status(409).json({ error: "site_exists" });
      throw error;
    }
    await audit(context, "site_create", id, { domain, name });
    return res.status(201).json({ site: siteRow(await ref.get()) });
  }));

  app.patch("/cms/sites/:siteId", guard("admin", async (req, res, context) => {
    const id = cleanText(req.params.siteId, 80);
    const ref = db.collection("cmsSites").doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) return res.status(404).json({ error: "site_not_found" });
    const update = { updatedAt: FieldValue.serverTimestamp() };
    if (req.body?.status !== undefined) {
      if (!["active", "inactive"].includes(req.body.status)) return res.status(400).json({ error: "invalid_site_status" });
      if (id === DEFAULT_SITE.id && req.body.status !== "active") return res.status(409).json({ error: "primary_site_cannot_be_disabled" });
      update.status = req.body.status;
    }
    if (req.body?.name !== undefined) {
      const name = cleanText(req.body.name, 80);
      if (!name) return res.status(400).json({ error: "invalid_site_name" });
      update.name = name;
    }
    if (Object.keys(update).length === 1) return res.status(400).json({ error: "empty_site_update" });
    await ref.update(update);
    await audit(context, "site_update", id, update.status ? { status: update.status } : { name: update.name });
    return res.json({ site: siteRow(await ref.get()) });
  }));

  app.get("/cms/overview", guard("admin", async (_req, res) => {
    const count = async (query) => (await query.count().get()).data().count;
    const now = Timestamp.now();
    const [users, banned, orders, paid, activeVip, promos, wipes, news] = await Promise.all([
      count(db.collection("users")),
      count(db.collection("bans")),
      count(db.collection("orders")),
      count(db.collection("orders").where("status", "==", "paid")),
      count(db.collection("entitlements").where("status", "==", "active").where("expiresAt", ">", now)),
      count(db.collection("promoCodes")),
      count(db.collection("rustStatsWipes")),
      db.collection(CONTENT_DOC[0]).doc(CONTENT_DOC[1]).get(),
    ]);
    const iso = (value) => value?.toDate?.()?.toISOString?.() || null;
    const [recentUserDocs, recentOrderDocs] = await Promise.all([
      db.collection("users").orderBy("createdAt", "desc").limit(6).get(),
      db.collection("orders").orderBy("createdAt", "desc").limit(6).get(),
    ]);
    const recentUsers = recentUserDocs.docs.map((doc) => {
      const data = doc.data();
      return { uid: doc.id, name: data.displayName || null, steamId64: data.steamId64 || null, at: iso(data.createdAt) };
    });
    const recentOrders = recentOrderDocs.docs.map((doc) => {
      const data = doc.data();
      return { id: doc.id, amount: data.amount ?? null, status: data.status || "", promoCode: data.promoCode || null, at: iso(data.createdAt) };
    });
    return res.json({
      recentUsers, recentOrders,
      counts: { users, banned, orders, paid, activeVip, promos, wipes },
      newsCount: news.data()?.news?.length || 0,
      status,
    });
  }));

  async function userRows(docs) {
    const refs = docs.flatMap((doc) => [db.collection("bans").doc(doc.id), db.collection("userAccess").doc(doc.id)]);
    const extra = refs.length ? await db.getAll(...refs) : [];
    return docs.map((doc, index) => {
      const data = doc.data();
      const ban = extra[index * 2];
      const access = extra[index * 2 + 1];
      const banData = ban.exists ? ban.data() : null;
      const banActive = !!banData && !(banData.expiresAt?.toMillis?.() <= Date.now());
      return {
        uid: doc.id,
        publicId: data.publicId || null,
        steamId64: data.steamId64 || doc.id.slice("steam_".length),
        displayName: data.displayName || null,
        avatarUrl: data.avatarUrl || null,
        profileUrl: "https://steamcommunity.com/profiles/" + (data.steamId64 || doc.id.slice("steam_".length)),
        role: ownerIds.has(data.steamId64) ? "owner" : data.role === "admin" ? "admin" : "user",
        discord: data.discordUsername || null,
        multiAccount: data.possibleMultiAccount === true ? Number(data.registrationIpAccountCount) || 2 : 0,
        createdAt: iso(data.createdAt),
        updatedAt: iso(data.updatedAt),
        lastIp: access.data()?.lastIp || null,
        lastIpAt: iso(access.data()?.lastIpAt),
        banned: banActive,
        ban: banActive ? { reason: banData.reason, expiresAt: iso(banData.expiresAt), at: iso(banData.bannedAt) } : null,
      };
    });
  }

  app.get("/cms/users", guard("admin", async (req, res) => {
    const q = cleanText(String(req.query.q || ""), 64);
    const limit = Math.max(1, Math.min(100, Number.parseInt(String(req.query.limit || "30"), 10) || 30));
    let docs = [];
    let next = null;
    if (/^\d{17}$/.test(q)) {
      const doc = await db.collection("users").doc("steam_" + q).get();
      docs = doc.exists ? [doc] : [];
    } else if (/^[A-Za-z0-9]{32}$/.test(q)) {
      const pointer = await db.collection("publicIds").doc(q).get();
      const doc = pointer.exists ? await db.collection("users").doc(pointer.data().uid).get() : null;
      docs = doc?.exists ? [doc] : [];
    } else if (q) {
      const snapshot = await db.collection("users").orderBy("displayName").startAt(q).endAt(q + "").limit(limit).get();
      docs = snapshot.docs;
    } else {
      let query = db.collection("users").orderBy("createdAt", "desc").limit(limit);
      const after = Number(req.query.after);
      if (Number.isFinite(after) && after > 0) query = query.startAfter(Timestamp.fromMillis(after));
      const snapshot = await query.get();
      docs = snapshot.docs;
      if (docs.length === limit) next = docs[docs.length - 1].data().createdAt?.toMillis?.() || null;
    }
    return res.json({ users: await userRows(docs), next });
  }));

  app.get("/cms/users/:uid", guard("admin", async (req, res) => {
    if (!STEAM_UID.test(req.params.uid)) return res.status(400).json({ error: "invalid_user" });
    const doc = await db.collection("users").doc(req.params.uid).get();
    if (!doc.exists) return res.status(404).json({ error: "not_found" });
    const [row] = await userRows([doc]);
    const [access, orders] = await Promise.all([
      db.collection("userAccess").doc(req.params.uid).get(),
      db.collection("orders").where("userId", "==", req.params.uid).limit(10).get(),
    ]);
    return res.json({
      user: row,
      ips: (access.data()?.ips || []).map((item) => ({ ip: item.ip, firstAt: new Date(item.firstAt).toISOString(), lastAt: new Date(item.lastAt).toISOString(), count: item.count })),
      orders: orders.docs.map((order) => ({ id: order.id, amount: order.data().amount, status: order.data().status, promoCode: order.data().promoCode || null, createdAt: iso(order.data().createdAt) })),
    });
  }));

  async function loadTarget(req, res, context) {
    const uid = req.params.uid;
    if (!STEAM_UID.test(uid)) { res.status(400).json({ error: "invalid_user" }); return null; }
    const steamId = uid.slice("steam_".length);
    if (ownerIds.has(steamId)) { res.status(400).json({ error: "cannot_touch_owner" }); return null; }
    const snapshot = await db.collection("users").doc(uid).get();
    if (!snapshot.exists) { res.status(404).json({ error: "not_found" }); return null; }
    if (snapshot.data()?.role === "admin" && context.role !== "owner") { res.status(403).json({ error: "owner_only" }); return null; }
    return { uid, steamId, data: snapshot.data() };
  }

  app.post("/cms/users/:uid/ban", guard("admin", async (req, res, context) => {
    const target = await loadTarget(req, res, context);
    if (!target) return;
    const reason = cleanReason(req.body?.reason);
    if (reason.length < 3) return res.status(400).json({ error: "reason_required" });
    const days = Number(req.body?.days || 0);
    if (!Number.isInteger(days) || days < 0 || days > 3650) return res.status(400).json({ error: "invalid_days" });
    await db.collection("bans").doc(target.uid).set({
      uid: target.uid, steamId64: target.steamId, reason, bannedBy: context.uid, bannedAt: FieldValue.serverTimestamp(),
      expiresAt: days ? Timestamp.fromMillis(Date.now() + days * 86400_000) : null,
    });
    // A disabled Firebase user cannot refresh tokens; revoking drops the sessions that already exist.
    await auth.updateUser(target.uid, { disabled: true }).catch(() => {});
    await auth.revokeRefreshTokens(target.uid).catch(() => {});
    let game = "skipped";
    if (req.body?.gameBan === true) {
      try {
        await sendRconCommand('banid ' + target.steamId + ' "' + cleanReason(target.data.displayName || "player") + '" "' + reason + '"');
        game = "done";
      } catch { game = "failed"; }
    }
    await audit(context, "ban", target.uid, { reason, days, game });
    return res.json({ ok: true, game });
  }));

  app.post("/cms/users/:uid/unban", guard("admin", async (req, res, context) => {
    const target = await loadTarget(req, res, context);
    if (!target) return;
    await db.collection("bans").doc(target.uid).delete();
    await auth.updateUser(target.uid, { disabled: false }).catch(() => {});
    let game = "skipped";
    if (req.body?.gameBan === true) {
      try { await sendRconCommand("unban " + target.steamId); game = "done"; } catch { game = "failed"; }
    }
    await audit(context, "unban", target.uid, { game });
    return res.json({ ok: true, game });
  }));

  app.post("/cms/users/:uid/role", guard("owner", async (req, res, context) => {
    const target = await loadTarget(req, res, context);
    if (!target) return;
    const role = req.body?.role === "admin" ? "admin" : "user";
    await db.collection("users").doc(target.uid).set({ role }, { merge: true });
    await audit(context, "role", target.uid, { role });
    return res.json({ ok: true, role });
  }));

  // --- Promo codes -------------------------------------------------------
  const promoRow = (doc) => {
    const data = doc.data();
    return {
      code: doc.id, type: data.type, value: data.value, maxUses: data.maxUses, usedCount: data.usedCount || 0,
      active: data.active !== false, expiresAt: iso(data.expiresAt), note: data.note || "", createdAt: iso(data.createdAt),
    };
  };

  app.get("/cms/promos", guard("admin", async (_req, res) => {
    const snapshot = await db.collection("promoCodes").orderBy("createdAt", "desc").limit(200).get();
    return res.json({ promos: snapshot.docs.map(promoRow) });
  }));

  app.post("/cms/promos", guard("admin", async (req, res, context) => {
    const input = validatePromoInput(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    const ref = db.collection("promoCodes").doc(input.code);
    try {
      await ref.create({
        type: input.type, value: input.value, maxUses: input.maxUses, usedCount: 0, active: true, note: input.note,
        expiresAt: input.expiresAtMs ? Timestamp.fromMillis(input.expiresAtMs) : null,
        createdBy: context.uid, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      });
    } catch (error) {
      if (error?.code === 6 || /already exists/i.test(error?.message || "")) return res.status(409).json({ error: "code_exists" });
      throw error;
    }
    await audit(context, "promo_create", input.code, { type: input.type, value: input.value, maxUses: input.maxUses });
    return res.status(201).json({ promo: promoRow(await ref.get()) });
  }));

  app.patch("/cms/promos/:code", guard("admin", async (req, res, context) => {
    const code = normalizePromoCode(req.params.code);
    if (!code || typeof req.body?.active !== "boolean") return res.status(400).json({ error: "invalid_request" });
    const ref = db.collection("promoCodes").doc(code);
    if (!(await ref.get()).exists) return res.status(404).json({ error: "not_found" });
    await ref.update({ active: req.body.active, updatedAt: FieldValue.serverTimestamp() });
    await audit(context, "promo_toggle", code, { active: req.body.active });
    return res.json({ promo: promoRow(await ref.get()) });
  }));

  app.delete("/cms/promos/:code", guard("admin", async (req, res, context) => {
    const code = normalizePromoCode(req.params.code);
    if (!code) return res.status(400).json({ error: "invalid_request" });
    const ref = db.collection("promoCodes").doc(code);
    const snapshot = await ref.get();
    if (!snapshot.exists) return res.status(404).json({ error: "not_found" });
    // Used codes stay in the history; they can only be switched off.
    if ((snapshot.data().usedCount || 0) > 0) return res.status(409).json({ error: "promo_was_used" });
    await ref.delete();
    await audit(context, "promo_delete", code);
    return res.json({ ok: true });
  }));

  // --- Site content ------------------------------------------------------
  app.get("/cms/content", guard("admin", async (_req, res) => {
    const snapshot = await db.collection(CONTENT_DOC[0]).doc(CONTENT_DOC[1]).get();
    return res.json({ content: sanitizeSiteContent(snapshot.data()), updatedAt: iso(snapshot.data()?.updatedAt) });
  }));

  app.put("/cms/content", guard("admin", async (req, res, context) => {
    const content = sanitizeSiteContent(req.body);
    await db.collection(CONTENT_DOC[0]).doc(CONTENT_DOC[1]).set({ ...content, updatedAt: FieldValue.serverTimestamp(), updatedBy: context.uid });
    await audit(context, "content_update", "siteContent/main", { news: content.news.length, banner: content.banner.enabled });
    return res.json({ content });
  }));

  app.get("/cms/audit", guard("owner", async (_req, res) => {
    const snapshot = await db.collection("adminAudit").orderBy("at", "desc").limit(50).get();
    return res.json({ entries: snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id, at: iso(doc.data().at) })) });
  }));
}

export { getActiveBan };
