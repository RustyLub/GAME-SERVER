import crypto from "node:crypto";

const ACTIVE_JOB_STATUSES = new Set(["grant_pending", "revoke_pending"]);

function millis(value) {
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return Number.NaN;
}

export function createStaleSafeSnapshotCache({
  load,
  now = Date.now,
  ttlMs = 60_000,
  retryBaseMs = 60_000,
  maxRetryMs = 5 * 60_000,
}) {
  if (typeof load !== "function") throw new TypeError("load is required");
  let value = [];
  let hasSnapshot = false;
  let refreshedAt = 0;
  let retryAt = 0;
  let retryDelayMs = retryBaseMs;
  let inFlight = null;

  async function get() {
    const current = now();
    if (hasSnapshot && current - refreshedAt < ttlMs) {
      return { value, stale: false, retryAfterSeconds: 0 };
    }
    if (current < retryAt) {
      return { value, stale: true, retryAfterSeconds: Math.ceil((retryAt - current) / 1000) };
    }
    if (inFlight) return inFlight;

    inFlight = (async () => {
      try {
        value = await load();
        hasSnapshot = true;
        refreshedAt = now();
        retryAt = 0;
        retryDelayMs = retryBaseMs;
        return { value, stale: false, retryAfterSeconds: 0 };
      } catch (error) {
        const delay = retryDelayMs;
        retryAt = now() + delay;
        retryDelayMs = Math.min(maxRetryMs, retryDelayMs * 2);
        return { value, stale: true, error, retryAfterSeconds: Math.ceil(delay / 1000) };
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  return {
    get,
    peek: () => value,
    invalidate() {
      hasSnapshot = false;
      refreshedAt = 0;
      retryAt = 0;
      retryDelayMs = retryBaseMs;
    },
  };
}

export function isValidCarbonAck(value) {
  return Boolean(value && typeof value === "object" &&
    (value.type === "grant" || value.type === "expire") &&
    typeof value.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value.id) &&
    typeof value.leaseToken === "string" && /^[0-9a-f-]{36}$/i.test(value.leaseToken) &&
    typeof value.success === "boolean" &&
    (value.message === undefined || typeof value.message === "string"));
}

export function createCarbonVipBridge({
  db,
  FieldValue,
  Timestamp,
  now = Date.now,
  createToken = () => crypto.randomUUID(),
  leaseMs = 60_000,
  heartbeatTtlMs = 90_000,
  durationMs = 14 * 24 * 60 * 60 * 1000,
  onError = (message) => console.error(message),
}) {
  if (!db || typeof db.runTransaction !== "function") throw new TypeError("db.runTransaction is required");
  if (!FieldValue || !Timestamp) throw new TypeError("Firestore FieldValue and Timestamp are required");
  if (!Number.isFinite(durationMs) || durationMs <= 0) throw new RangeError("durationMs must be positive");

  const heartbeatRef = db.collection("system").doc("carbonVipBridge");

  async function recordHeartbeat() {
    await heartbeatRef.set({
      lastSeenAt: Timestamp.fromMillis(now()),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }

  async function isOnline() {
    const snapshot = await heartbeatRef.get();
    const seenAt = millis(snapshot.data()?.lastSeenAt);
    return Number.isFinite(seenAt) && seenAt >= now() - heartbeatTtlMs;
  }

  // The expiry scan costs Firestore reads, so it runs at most every 5 minutes
  // (not on every plugin poll) and backs off further after errors such as quota exhaustion.
  const EXPIRATION_SCAN_INTERVAL_MS = 5 * 60 * 1000;
  let nextExpirationScanAt = 0;
  let expirationScanFailures = 0;
  let nextJobPollAt = 0;
  let jobPollRetryDelayMs = 15_000;

  async function claimJobs(limit = 20) {
    const nowMs = now();
    if (nowMs < nextJobPollAt) {
      throw new Error("Carbon VIP job polling is backing off after a Firestore failure");
    }
    // Expiration scanning is best-effort. A missing Firestore composite index
    // must never block already queued manual grants or revocations.
    if (nowMs >= nextExpirationScanAt) try {
      nextExpirationScanAt = nowMs + EXPIRATION_SCAN_INTERVAL_MS;
      const due = await db.collection("entitlements")
        .where("status", "==", "active")
        .where("expiresAt", "<=", Timestamp.fromMillis(nowMs))
        .limit(50).get();

      for (const doc of due.docs) {
        await db.runTransaction(async (transaction) => {
          const current = await transaction.get(doc.ref);
          if (!current.exists) return;
          const data = current.data();
          if (data.status !== "active" || millis(data.expiresAt) > now()) return;
          transaction.update(doc.ref, {
            status: "revoke_pending",
            revokeToStatus: "expired",
            actionType: "expire", actionReason: "Истёк срок действия", actionId: createToken(),
            processingToken: FieldValue.delete(),
            processingUntil: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        });
      }
      expirationScanFailures = 0;
    } catch (error) {
      expirationScanFailures += 1;
      nextExpirationScanAt = nowMs + Math.min(30 * 60 * 1000, EXPIRATION_SCAN_INTERVAL_MS * 2 ** Math.min(expirationScanFailures, 3));
      onError("Carbon VIP expiration scan failed; pending jobs will still be processed: " +
        String(error?.message || error).slice(0, 500));
    }

    try {
      const pending = await db.collection("entitlements")
        .where("status", "in", ["grant_pending", "revoke_pending"])
        .limit(Math.max(1, Math.min(50, limit))).get();
      const jobs = [];

      for (const doc of pending.docs) {
        const job = await db.runTransaction(async (transaction) => {
          const snapshot = await transaction.get(doc.ref);
          if (!snapshot.exists) return null;
          const data = snapshot.data();
          if (!ACTIVE_JOB_STATUSES.has(data.status)) return null;
          const processingUntil = millis(data.processingUntil);
          if (Number.isFinite(processingUntil) && processingUntil > now()) return null;
  
          let expiryMs = data.permanent === true ? Number.POSITIVE_INFINITY : millis(data.expiresAt);
          const patch = {
            processingToken: createToken(),
            processingUntil: Timestamp.fromMillis(now() + leaseMs),
            deliveryAttempts: FieldValue.increment ? FieldValue.increment(1) : (Number(data.deliveryAttempts) || 0) + 1,
            updatedAt: FieldValue.serverTimestamp(),
          };
          if (data.status === "grant_pending" && !data.permanent && !Number.isFinite(expiryMs)) {
            expiryMs = now() + durationMs;
            patch.expiresAt = Timestamp.fromMillis(expiryMs);
          }
          if (data.status === "grant_pending" && !data.permanent && expiryMs <= now()) {
            transaction.update(doc.ref, {
              status: "revoke_pending",
              revokeToStatus: "expired",
              processingToken: FieldValue.delete(),
              processingUntil: FieldValue.delete(),
              updatedAt: FieldValue.serverTimestamp(),
            });
            return null;
          }
  
          const leaseToken = patch.processingToken;
          transaction.update(doc.ref, patch);
          return {
            id: doc.id,
            type: data.status === "grant_pending" ? "grant" : "expire",
            steamId64: data.steamId64,
            displayName: data.displayName || "Rusty.Lub Player",
            orderId: data.lastOrderId || data.orderId || doc.id,
            expiresAt: Number.isFinite(expiryMs) ? new Date(expiryMs).toISOString() : null,
            permanent: data.permanent === true,
            reason: typeof data.actionReason === "string" ? data.actionReason : "",
            actionType: typeof data.actionType === "string" ? data.actionType : "",
            leaseToken,
          };
        });
        if (job) jobs.push(job);
      }

      nextJobPollAt = 0;
      jobPollRetryDelayMs = 15_000;
      return jobs;
    } catch (error) {
      nextJobPollAt = now() + jobPollRetryDelayMs;
      jobPollRetryDelayMs = Math.min(5 * 60_000, jobPollRetryDelayMs * 2);
      throw error;
    }
  }

  async function listActive() {
    const snapshot = await db.collection("entitlements")
      .where("status", "==", "active").limit(1000).get();
    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        steamId64: data.steamId64,
        orderId: data.lastOrderId || data.orderId || doc.id,
        expiresAt: data.expiresAt?.toDate?.().toISOString?.() || null,
        permanent: data.permanent === true,
      };
    }).filter((item) => typeof item.steamId64 === "string" &&
      (item.permanent || (item.expiresAt && Date.parse(item.expiresAt) > now())));
  }

  async function acknowledgeJob(payload) {
    if (!isValidCarbonAck(payload)) return { ok: false, error: "invalid_ack" };
    const entitlementRef = db.collection("entitlements").doc(payload.id);
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(entitlementRef);
      if (!snapshot.exists) return { ok: false, error: "job_not_found" };
      const data = snapshot.data();
      const orderId = data.lastOrderId || data.orderId || "";
      const orderRef = orderId ? db.collection("orders").doc(orderId) : null;
      const orderSnapshot = orderRef ? await transaction.get(orderRef) : null;
      const expectedStatus = payload.type === "grant" ? "grant_pending" : "revoke_pending";
      if (data.processingToken !== payload.leaseToken || data.status !== expectedStatus) {
        return { ok: false, error: "stale_lease" };
      }

      if (!payload.success) {
        // Do not immediately reclaim a failed job on the next 15-second poll.
        // Keep it pending but apply a retry delay to prevent a tight failure loop.
        transaction.update(entitlementRef, {
          processingToken: FieldValue.delete(),
          processingUntil: Timestamp.fromMillis(now() + 5 * 60 * 1000),
          lastDeliveryError: String(payload.message || "Carbon plugin reported a delivery failure").slice(0, 500),
          updatedAt: FieldValue.serverTimestamp(),
        });
        if (orderSnapshot?.exists) transaction.update(orderRef, {
          vipStatus: "retry_pending", vipDeliveryError: String(payload.message || "Carbon delivery failed").slice(0, 500),
          updatedAt: FieldValue.serverTimestamp(),
        });
        return { ok: true, status: "retry_pending" };
      }

      if (payload.type === "grant") {
        if (data.permanent !== true && millis(data.expiresAt) <= now()) {
          transaction.update(entitlementRef, {
            status: "revoke_pending",
            revokeToStatus: "expired",
            processingToken: FieldValue.delete(),
            processingUntil: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          return { ok: true, status: "revoke_pending" };
        }
        transaction.update(entitlementRef, {
          status: "active",
          grantedAt: data.grantedAt || FieldValue.serverTimestamp(),
          processingToken: FieldValue.delete(),
          processingUntil: FieldValue.delete(),
          lastDeliveryError: FieldValue.delete(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        if (orderSnapshot?.exists) transaction.update(orderRef, {
          vipStatus: "active", vipExpiresAt: data.permanent === true ? null : (data.expiresAt || null),
          vipPermanent: data.permanent === true,
          vipGrantedAt: FieldValue.serverTimestamp(), vipDeliveryError: FieldValue.delete(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        return { ok: true, status: "active" };
      }

      const targetStatus = ["expired", "suspended", "revoked"].includes(data.revokeToStatus)
        ? data.revokeToStatus : "expired";
      transaction.update(entitlementRef, {
        status: targetStatus,
        revokedAt: FieldValue.serverTimestamp(),
        processingToken: FieldValue.delete(),
        processingUntil: FieldValue.delete(),
        lastDeliveryError: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (orderSnapshot?.exists) transaction.update(orderRef, {
        vipStatus: targetStatus,
        vipRevokedAt: FieldValue.serverTimestamp(),
        vipRevocationReason: data.actionReason || null,
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (targetStatus === "expired") {
        const auditId = "vip-expiry-" + String(data.actionId || payload.id).replace(/[^A-Za-z0-9_-]/g, "_");
        transaction.set(db.collection("adminAudit").doc(auditId), {
          actor: "system:vip-expiry-worker",
          role: "system",
          siteId: "rusty-lub-online",
          action: "vip_auto_expired",
          target: data.steamId64 || payload.id,
          details: {
            message: "Автоматическое снятие VIP по истечении срока",
            steamId64: data.steamId64 || null,
            entitlementId: payload.id,
            expiresAt: data.expiresAt || null,
            reason: data.actionReason || "Истёк срок действия",
          },
          at: FieldValue.serverTimestamp(),
        });
      }
      return { ok: true, status: targetStatus };
    });
  }

  return { recordHeartbeat, isOnline, claimJobs, listActive, acknowledgeJob };
}
