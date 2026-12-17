import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldPath, GeoPoint, getFirestore, Timestamp } from 'firebase-admin/firestore';
const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || 'null');
const projectId = process.env.FIREBASE_PROJECT_ID;
const databaseId = process.env.FIRESTORE_DATABASE_ID;
const outputDir = process.env.BACKUP_DIR;
if (!serviceAccount || !projectId || !databaseId || !outputDir) throw new Error('Firebase service account, project ID, Firestore database ID and BACKUP_DIR are required');
if (serviceAccount.project_id !== projectId) throw new Error('Firebase service account project_id does not match FIREBASE_PROJECT_ID');
const app = initializeApp({ credential: cert(serviceAccount), projectId }, 'rustylub-backup');
const auth = getAuth(app);
const db = getFirestore(app, databaseId);
function encode(value) {
  if (value instanceof Timestamp) return { __type: 'timestamp', seconds: value.seconds, nanoseconds: value.nanoseconds };
  if (value instanceof GeoPoint) return { __type: 'geopoint', latitude: value.latitude, longitude: value.longitude };
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return { __type: 'bytes', base64: Buffer.from(value).toString('base64') };
  if (value && typeof value === 'object' && typeof value.path === 'string' && value.firestore) return { __type: 'reference', path: value.path };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
  return value;
}
await mkdir(outputDir, { recursive: true });
const documents = [];
async function exportCollection(collectionRef) {
  let cursor = null;
  while (true) {
    let query = collectionRef.orderBy(FieldPath.documentId()).limit(500);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) break;
    for (const snapshot of page.docs) {
      documents.push({ path: snapshot.ref.path, data: encode(snapshot.data()) });
      const children = await snapshot.ref.listCollections();
      for (const child of children) await exportCollection(child);
    }
    cursor = page.docs[page.docs.length - 1];
    if (page.size < 500) break;
  }
}
const rootCollections = await db.listCollections();
for (const collection of rootCollections) await exportCollection(collection);
const users = [];
let pageToken;
do {
  const page = await auth.listUsers(1000, pageToken);
  for (const user of page.users) users.push({
    uid: user.uid, email: user.email ?? null, emailVerified: user.emailVerified, displayName: user.displayName ?? null,
    photoURL: user.photoURL ?? null, phoneNumber: user.phoneNumber ?? null, disabled: user.disabled,
    customClaims: user.customClaims ?? {}, tenantId: user.tenantId ?? null,
    providerData: user.providerData.map((item) => ({ uid: item.uid, displayName: item.displayName, email: item.email, photoURL: item.photoURL, providerId: item.providerId, phoneNumber: item.phoneNumber })),
    passwordHash: user.passwordHash ?? null, salt: user.passwordSalt ?? user.salt ?? null,
    metadata: { creationTime: user.metadata.creationTime ?? null, lastSignInTime: user.metadata.lastSignInTime ?? null },
  });
  pageToken = page.pageToken;
} while (pageToken);
await writeFile(path.join(outputDir, 'firestore-documents.json'), JSON.stringify({ databaseId, count: documents.length, documents }));
await writeFile(path.join(outputDir, 'firebase-auth-users.json'), JSON.stringify({ projectId, count: users.length, users }));
console.log('Backed up ' + documents.length + ' Firestore documents and ' + users.length + ' Firebase Auth users.');
if (users.some((user) => user.passwordHash) && !process.env.FIREBASE_HASH_CONFIG) throw new Error('Firebase password hashes exist; set FIREBASE_HASH_CONFIG from Firebase Auth password hash parameters before relying on password-account recovery.');
await app.delete();