import test from "node:test";
import assert from "node:assert/strict";
import { verifyFirebaseIdToken } from "./auth-security.js";

test("Firebase ID token verification checks revocation and disabled users", async () => {
  const calls = [];
  const auth = {
    async verifyIdToken(token, checkRevoked) {
      calls.push({ token, checkRevoked });
      return { uid: "steam_76561198000000000" };
    },
  };
  const decoded = await verifyFirebaseIdToken(auth, "test-id-token");
  assert.equal(decoded.uid, "steam_76561198000000000");
  assert.deepEqual(calls, [{ token: "test-id-token", checkRevoked: true }]);
});

test("revoked Firebase tokens remain rejected", async () => {
  const auth = {
    async verifyIdToken(_token, checkRevoked) {
      assert.equal(checkRevoked, true);
      throw new Error("auth/id-token-revoked");
    },
  };
  await assert.rejects(verifyFirebaseIdToken(auth, "revoked-token"), /id-token-revoked/);
});
