const PRIVATE_ACCESS_LOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

// Query only createdAt: expiresAt has TTL enabled with its ordinary index disabled.
export async function purgeExpiredPrivateAccessLogs(db, Timestamp, now = Date.now()) {
  const cutoff = Timestamp.fromMillis(now - PRIVATE_ACCESS_LOG_RETENTION_MS);
  const expired = await db.collectionGroup("privateAccessLogs")
    .where("createdAt", "<", cutoff)
    .limit(400)
    .get();
  if (expired.empty) return 0;
  const batch = db.batch();
  for (const doc of expired.docs) batch.delete(doc.ref);
  await batch.commit();
  return expired.size;
}
