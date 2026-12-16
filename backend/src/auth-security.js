// Verify Firebase ID tokens against the user's current account state.
// The revocation check also rejects tokens issued before refresh-token revocation.
export function verifyFirebaseIdToken(auth, token) {
  return auth.verifyIdToken(token, true);
}
