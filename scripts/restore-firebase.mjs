import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { GeoPoint, getFirestore, Timestamp } from 'firebase-admin/firestore';
const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || 'null');
const projectId = process.env.FIREBASE_PROJECT_ID;
const databaseId = process.env.FIRESTORE_DATABASE_ID;
const inputDir = process.env.RESTORE_DIR;
if (!serviceAccount || !projectId || !databaseId || !inputDir) throw new Error('Firebase service account, project ID, Firestore database ID and RESTORE_DIR are required');
if (serviceAccount.project_id !== projectId) throw new Error('Firebase service account project_id does not match FIREBASE_PROJECT_ID');
const app = initializeApp({ credential: cert(serviceAccount), projectId }, 'rustylub-restore');
const auth = getAuth(app);
const db = getFirestore(app, databaseId);
function decode(value) {
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === 'object' && value.__type === 'timestamp') return new Timestamp(value.seconds, value.nanoseconds);
  if (value && typeof value === 'object' && value.__type === 'geopoint') return new GeoPoint(value.latitude, value.longitude);
  if (value && typeof value === 'object' && value.__type === 'bytes') return Buffer.from(value.base64, 'base64');
  if (value && typeof value === 'object' && value.__type === 'reference') return db.doc(value.path);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
  return value;
}
const authBackup = JSON.parse(await readFile(path.join(inputDir, 'firebase-auth-users.json'), 'utf8'));
const firestoreBackup = JSON.parse(await readFile(path.join(inputDir, 'firestore-documents.json'), 'utf8'));
const hashConfig = process.env.FIREBASE_HASH_CONFIG ? JSON.parse(process.env.FIREBASE_HASH_CONFIG) : null;
for (let offset = 0; offset < authBackup.users.length; offset += 1000) {
  const users = authBackup.users.slice(offset, offset + 1000).map((user) => ({
    uid: user.uid, email: user.email || undefined, emailVerified: user.emailVerified, displayName: user.displayName || undefined,
    photoURL: user.photoURL || undefined, phoneNumber: user.phoneNumber || undefined, disabled: user.disabled,
    customClaims: user.customClaims || {}, tenantId: user.tenantId || undefined,
    providerData: user.providerData || [],
    ...(user.passwordHash ? { passwordHash: Buffer.from(user.passwordHash, 'base64'), passwordSalt: user.salt ? Buffer.from(user.salt, 'base64') : undefined } : {}),
  }));
  const hasHashes = users.some((user) => user.passwordHash);
  if (hasHashes && !hashConfig) throw new Error('Password hashes are present but FIREBASE_HASH_CONFIG is missing');
  const options = hasHashes ? { hash: { algorithm: hashConfig.algorithm || 'SCRYPT', key: Buffer.from(hashConfig.key || hashConfig.base64_signer_key, 'base64'), saltSeparator: Buffer.from(hashConfig.saltSeparator || hashConfig.base64_salt_separator || '', 'base64'), rounds: hashConfig.rounds, memoryCost: hashConfig.memoryCost ?? hashConfig.mem_cost } } : {};
  const result = await auth.importUsers(users, options);
  if (result.failureCount) throw new Error('Firebase Auth import failed for ' + result.failureCount + ' users: ' + JSON.stringify(result.errors.map((item) => ({ index: item.index, error: item.error?.code || item.error?.message }))));
}
const batchSize = 400;
for (let offset = 0; offset < firestoreBackup.documents.length; offset += batchSize) {
  const batch = db.batch();
  for (const item of firestoreBackup.documents.slice(offset, offset + batchSize)) batch.set(db.doc(item.path), decode(item.data), { merge: false });
  await batch.commit();
}
console.log('Restored ' + authBackup.users.length + ' Firebase Auth users and ' + firestoreBackup.documents.length + ' Firestore documents.');
await app.delete();