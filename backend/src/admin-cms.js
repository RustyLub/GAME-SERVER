import { Router } from "express";
import { FieldValue } from "firebase-admin/firestore";

const ROLES = new Set(["owner", "administrator", "moderator"]);
const WIPE_TYPES = new Set(["global", "map"]);
const WIPE_STATUSES = new Set(["scheduled", "completed", "postponed"]);
const SERVER_ID = "eu-medium";
const MOSCOW_TZ = "Europe/Moscow";

export function parseAdminWhitelist(value = "") {
  const result = new Map();
  for (const entry of String(value).split(/[;,\s]+/).filter(Boolean)) {
    const [steamId64, requestedRole] = entry.split(":");
    if (!/^\d{17}$/.test(steamId64 || "")) continue;
    const role = ROLES.has(requestedRole) ? requestedRole : "administrator";
    result.set(steamId64, role);
  }
  return result;
}

// Moscow has a fixed UTC+3 offset; the form's date/time is interpreted as MSK,
// independent of the browser and server process timezone.
export function moscowDateTimeToMillis(date, time) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error("invalid_datetime");
  }
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const local = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(local);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day) throw new Error("invalid_datetime");
  return local - 3 * 60 * 60 * 1000;
}

export function formatMoscowDateTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: MOSCOW_TZ, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: MOSCOW_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date);
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time };
}

export function validateServerInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("invalid_server");
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
  const address = typeof input.address === "string" ? input.address.trim() : "";
  const port = Number(input.port);
  const teamLimit = Number(input.teamLimit);
  const slots = Number(input.slots);
  const battleMetricsId = String(input.battleMetricsId || "").trim();
  const rustMapsUrl = String(input.rustMapsUrl || "").trim();
  const rustMapsImageUrl = String(input.rustMapsImageUrl || "").trim();
  const validAddress = address.split(".").length === 4 && address.split(".").every(part => /^\\d{1,3}$/.test(part) && Number(part) <= 255);\n  const validHttps = (value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch { return false; }
  };
  if (!name || !validAddress ||
      !Number.isInteger(port) || port < 1 || port > 65535 ||
      !Number.isInteger(teamLimit) || teamLimit < 1 || teamLimit > 12 ||
      !Number.isInteger(slots) || slots < 1 || slots > 500 ||
      !/^\d{1,20}$/.test(battleMetricsId) ||
      !validHttps(rustMapsUrl) || !validHttps(rustMapsImageUrl)) {
    throw new Error("invalid_server");
  }
  return {
    name, address, port, mode: "Vanilla x1", mapType: "Procedural",
    teamLimit, slots, region: "Europe", battleMetricsId,
    rustMapsUrl, rustMapsImageUrl, enabled: input.enabled !== false,
    updatedAt: FieldValue.serverTimestamp(),
  };
}

function validateWipeInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("invalid_wipe");
  const serverId = typeof input.serverId === "string" ? input.serverId : SERVER_ID;
  const type = input.type;
  const status = input.status || "scheduled";
  const storedTimestamp = input.scheduledAt?.toMillis?.() ?? input.scheduledAt;
  const scheduledAt = Number.isFinite(storedTimestamp)
    ? Number(storedTimestamp)
    : moscowDateTimeToMillis(input.date, input.time);
  if (serverId !== SERVER_ID || !WIPE_TYPES.has(type) ||
      !WIPE_STATUSES.has(status) || !Number.isFinite(scheduledAt) ||
      scheduledAt < Date.now() - 365 * 86400000 ||
      scheduledAt > Date.now() + 3 * 366 * 86400000) {
    throw new Error("invalid_wipe");
  }
  return { serverId, type, status, scheduledAt, timezone: MOSCOW_TZ };
}

async function syncNextWipeFlags(db, batch, serverId, changedId, changedWipe, deleting = false) {
  const snapshot = await db.collection("wipes").where("serverId", "==", serverId)
    .where("status", "in", ["scheduled", "postponed"]).get();
  const candidates = snapshot.docs
    .filter(doc => doc.id !== changedId)
    .map(doc => ({
      id: doc.id,
      scheduledAt: doc.data()?.scheduledAt?.toMillis?.() ?? doc.data()?.scheduledAt ?? 0,
    }));
  if (!deleting && changedWipe?.status !== "completed") {
    candidates.push({ id: changedId, scheduledAt: changedWipe.scheduledAt });
  }
  candidates.sort((a, b) => a.scheduledAt - b.scheduledAt);
  const nextId = candidates[0]?.id || null;
  for (const doc of snapshot.docs) {
    if (doc.id === changedId) continue;
    const shouldBeNext = doc.id === nextId;
    if (doc.data()?.isNext !== shouldBeNext) batch.update(doc.ref, { isNext: shouldBeNext });
  }
  if (!deleting && changedWipe) changedWipe.isNext = changedWipe.status !== "completed" && changedId === nextId;
  return nextId;
}

function serializeDoc(doc) {
  const data = doc.data() || {};
  return {
    id: doc.id,
    ...data,
    scheduledAt: data.scheduledAt?.toMillis?.() ?? data.scheduledAt ?? null,
    createdAt: data.createdAt?.toMillis?.() ?? null,
    updatedAt: data.updatedAt?.toMillis?.() ?? null,
  };
}

export function createAdminCmsRouter({
  db, auth, ownerSteamId, adminWhitelist = process.env.ADMIN_WHITELIST || "",
  getServerStatus = async () => ({ online: null, available: false }),
  fetchImpl = globalThis.fetch,
}) {
  const router = Router();
  const whitelist = parseAdminWhitelist(adminWhitelist);
  const defaultServer = {
    id: SERVER_ID, name: "Rusty.Lub EU Medium", address: "202.36.95.233",
    port: 26536, mode: "Vanilla x1", mapType: "Procedural",
    teamLimit: 12, slots: 200, region: "Europe",
    battleMetricsId: "54724752", rustMapsUrl: "https://rustmaps.com/map/3750_1016260499",
    rustMapsImageUrl: "https://content.rustmaps.com/maps/291/ad65666e9dc347d1a93d9c5c99f72839/map_icons.png", enabled: true,
  };

  router.use(async (req, res, next) => {
    const match = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ""));
    if (!match) return res.status(401).json({ error: "unauthorized" });
    try {
      const decoded = await auth.verifyIdToken(match[1], true);
      const uid = String(decoded.uid || "");
      const steamId64 = uid.startsWith("steam_") ? uid.slice(6) : "";
      if (!/^\d{17}$/.test(steamId64)) return res.status(403).json({ error: "admin_access_required" });

      let role = steamId64 === ownerSteamId ? "owner" : whitelist.get(steamId64);
      if (!role) {
        const adminSnapshot = await db.collection("admins").doc(steamId64).get();
        const admin = adminSnapshot.exists ? adminSnapshot.data() : null;
        if (admin?.active === true && ROLES.has(admin.role)) role = admin.role;
      }
      if (!role) return res.status(403).json({ error: "admin_access_required" });
      req.admin = { uid, steamId64, role };
      next();
    } catch {
      return res.status(401).json({ error: "unauthorized" });
    }
  });

  router.use((req, res, next) => {
    const role = req.admin?.role;
    const isServerOrWipeRoute = req.path === "/server" || req.path.startsWith("/wipes");
    if (role === "moderator" && isServerOrWipeRoute) {
      return res.status(403).json({ error: "insufficient_permissions" });
    }
    const isWrite = req.method !== "GET";
    if (isWrite && isServerOrWipeRoute && role !== "owner" && role !== "administrator") {
      return res.status(403).json({ error: "insufficient_permissions" });
    }
    next();
  });

  router.get("/dashboard", async (_req, res) => {
    try {
      const [serverDoc, wipesSnapshot, serverStatus] = await Promise.all([
        db.collection("servers").doc(SERVER_ID).get(),
        db.collection("wipes").where("serverId", "==", SERVER_ID).where("status", "in", ["scheduled", "postponed"]).orderBy("scheduledAt", "asc").limit(1).get(),
        getServerStatus().catch(() => ({ online: null, available: false })),
      ]);
      const server = { ...defaultServer, ...(serverDoc.data() || {}), id: SERVER_ID };
      const nextWipe = wipesSnapshot.empty ? null : serializeDoc(wipesSnapshot.docs[0]);
      let battleMetrics = null;
      if (server.battleMetricsId && fetchImpl) {
        try {
          const response = await fetchImpl("https://api.battlemetrics.com/servers/" + encodeURIComponent(server.battleMetricsId), {
            signal: AbortSignal.timeout(5000),
          });
          if (response.ok) {
            const attributes = (await response.json())?.data?.attributes;
            if (Number.isInteger(attributes?.players) && Number.isInteger(attributes?.maxPlayers)) {
              battleMetrics = {
                online: attributes.players, maxPlayers: attributes.maxPlayers,
                status: attributes.status === "online" ? "online" : "offline",
              };
            }
          }
        } catch { /* The dashboard remains usable when BattleMetrics is unavailable. */ }
      }
      return res.json({ server, serverStatus, battleMetrics, nextWipe });
    } catch (error) {
      console.error("Admin dashboard failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "dashboard_unavailable" });
    }
  });

  router.get("/server", async (_req, res) => {
    try {
      const snapshot = await db.collection("servers").doc(SERVER_ID).get();
      return res.json({ ...defaultServer, ...(snapshot.data() || {}), id: SERVER_ID });
    } catch {
      return res.status(503).json({ error: "server_unavailable" });
    }
  });

  router.put("/server", async (req, res) => {
    try {
      const server = validateServerInput(req.body);
      await db.collection("servers").doc(SERVER_ID).set(server, { merge: true });
      return res.json({ ...defaultServer, ...server, updatedAt: Date.now(), id: SERVER_ID });
    } catch (error) {
      if (error?.message === "invalid_server") return res.status(400).json({ error: "invalid_server" });
      console.error("Admin server update failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "server_update_failed" });
    }
  });

  router.get("/wipes", async (_req, res) => {
    try {
      const snapshot = await db.collection("wipes").where("serverId", "==", SERVER_ID)
        .orderBy("scheduledAt", "desc").limit(100).get();
      return res.json(snapshot.docs.map(serializeDoc));
    } catch (error) {
      console.error("Admin wipes list failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "wipes_unavailable" });
    }
  });

  router.post("/wipes", async (req, res) => {
    try {
      const wipe = validateWipeInput(req.body);
      const ref = db.collection("wipes").doc();
      const batch = db.batch();
      await syncNextWipeFlags(db, batch, SERVER_ID, ref.id, wipe);
      batch.create(ref, {
        ...wipe,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdBy: req.admin.steamId64,
      });
      await batch.commit();
      return res.status(201).json({ id: ref.id, ...wipe });
    } catch (error) {
      if (["invalid_wipe", "invalid_datetime"].includes(error?.message)) return res.status(400).json({ error: error.message });
      console.error("Admin wipe create failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "wipe_create_failed" });
    }
  });

  router.put("/wipes/:id", async (req, res) => {
    try {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(req.params.id)) return res.status(400).json({ error: "invalid_wipe_id" });
      const ref = db.collection("wipes").doc(req.params.id);
      const snapshot = await ref.get();
      if (!snapshot.exists) return res.status(404).json({ error: "wipe_not_found" });
      const wipe = validateWipeInput({ ...snapshot.data(), ...req.body });
      const batch = db.batch();
      await syncNextWipeFlags(db, batch, SERVER_ID, ref.id, wipe);
      batch.update(ref, { ...wipe, isNext: wipe.isNext === true, updatedAt: FieldValue.serverTimestamp() });
      await batch.commit();
      return res.json({ id: ref.id, ...wipe });
    } catch (error) {
      if (["invalid_wipe", "invalid_datetime"].includes(error?.message)) return res.status(400).json({ error: error.message });
      console.error("Admin wipe update failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "wipe_update_failed" });
    }
  });

  router.delete("/wipes/:id", async (req, res) => {
    try {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(req.params.id)) return res.status(400).json({ error: "invalid_wipe_id" });
      const ref = db.collection("wipes").doc(req.params.id);
      const snapshot = await ref.get();
      if (!snapshot.exists) return res.status(404).json({ error: "wipe_not_found" });
      const batch = db.batch();
      await syncNextWipeFlags(db, batch, SERVER_ID, ref.id, null, true);
      batch.delete(ref);
      await batch.commit();
      return res.json({ success: true });
    } catch (error) {
      console.error("Admin wipe delete failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "wipe_delete_failed" });
    }
  });

  return router;
}

export function createPublicSiteConfigHandler(db) {
  const fallback = {
    id: SERVER_ID, name: "Rusty.Lub EU Medium", address: "202.36.95.233",
    port: 26536, mode: "Vanilla x1", mapType: "Procedural",
    teamLimit: 12, slots: 200, region: "Europe",
    battleMetricsId: "54724752", rustMapsUrl: "https://rustmaps.com/map/3750_1016260499",
    rustMapsImageUrl: "https://content.rustmaps.com/maps/291/ad65666e9dc347d1a93d9c5c99f72839/map_icons.png", enabled: true,
  };
  return async (_req, res) => {
    try {
      const [serverSnapshot, wipesSnapshot, anyWipeSnapshot] = await Promise.all([
        db.collection("servers").doc(SERVER_ID).get(),
        db.collection("wipes").where("serverId", "==", SERVER_ID)
          .where("status", "in", ["scheduled", "postponed"]).orderBy("scheduledAt", "asc").limit(12).get(),
        db.collection("wipes").where("serverId", "==", SERVER_ID).limit(1).get(),
      ]);
      const server = { ...fallback, ...(serverSnapshot.data() || {}), id: SERVER_ID };
      const wipes = wipesSnapshot.docs.map(serializeDoc);
      res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=30");
      return res.json({ server, wipes, hasWipeRecords: !anyWipeSnapshot.empty, timezone: MOSCOW_TZ });
    } catch (error) {
      console.error("Public site config failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "site_config_unavailable" });
    }
  };
}
