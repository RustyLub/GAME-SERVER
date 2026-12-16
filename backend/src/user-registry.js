import { generatePublicId, isPublicId } from "./admin-tools.js";

// Gives a user their permanent public ID (unique across all users).
export async function ensurePublicId(db, FieldValue, uid) {
  const userRef = db.collection("users").doc(uid);
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = generatePublicId();
    try {
      const result = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(userRef);
        const existing = snapshot.data()?.publicId;
        if (isPublicId(existing)) return existing;
        transaction.create(db.collection("publicIds").doc(candidate), { uid, createdAt: FieldValue.serverTimestamp() });
        transaction.set(userRef, { publicId: candidate }, { merge: true });
        return candidate;
      });
      return result;
    } catch (error) {
      if (attempt === 5) throw error;
    }
  }
  return null;
}

// Keeps the last 20 distinct IP addresses a user signed in or opened the account from.
export async function recordAccess(db, FieldValue, uid, ip) {
  if (!ip) return;
  const ref = db.collection("userAccess").doc(uid);
  const snapshot = await ref.get();
  const list = Array.isArray(snapshot.data()?.ips) ? snapshot.data().ips : [];
  const now = Date.now();
  const known = list.find((item) => item.ip === ip);
  if (known && now - known.lastAt < 30 * 60 * 1000) return;
  const next = [
    { ip, firstAt: known?.firstAt || now, lastAt: now, count: (known?.count || 0) + 1 },
    ...list.filter((item) => item.ip !== ip),
  ].slice(0, 20);
  await ref.set({ lastIp: ip, lastIpAt: FieldValue.serverTimestamp(), ips: next }, { merge: true });
}

export async function getActiveBan(db, uid) {
  const snapshot = await db.collection("bans").doc(uid).get();
  if (!snapshot.exists) return null;
  const ban = snapshot.data();
  const expiresAt = ban.expiresAt?.toMillis?.();
  if (expiresAt && expiresAt <= Date.now()) return null;
  return ban;
}
