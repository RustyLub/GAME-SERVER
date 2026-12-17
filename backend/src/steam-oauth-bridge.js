import crypto from "node:crypto";

const STATE_TTL_MS = 5 * 60 * 1000;
const CODE_TTL_MS = 2 * 60 * 1000;
const TOKEN_TTL_SECONDS = 5 * 60;

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function validSteamId64(value) {
  return typeof value === "string" && /^7[0-9]{16}$/.test(value) &&
    BigInt(value) >= 76561197960265728n && BigInt(value) <= 76561202255233023n;
}

function pkceChallenge(verifier) {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

function parseClientCredentials(req) {
  const header = /^Basic\s+(.+)$/i.exec(req.headers.authorization || "")?.[1];
  if (header) {
    try {
      const decoded = Buffer.from(header, "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      if (separator >= 0) return { clientId: decoded.slice(0, separator), clientSecret: decoded.slice(separator + 1) };
    } catch {
      return { clientId: "", clientSecret: "" };
    }
  }
  return { clientId: String(req.body?.client_id || ""), clientSecret: String(req.body?.client_secret || "") };
}

export function createSupabaseSteamOAuthStorage({ projectUrl, secretKey, fetchImpl = fetch }) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !secretKey) throw new Error("Supabase Steam OAuth storage is not configured");

  async function request(table, method, query, body, prefer) {
    const url = baseUrl + "/rest/v1/" + table + (query ? "?" + query : "");
    const response = await fetchImpl(url, {
      method,
      headers: {
        apikey: secretKey,
        Authorization: "Bearer " + secretKey,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(prefer ? { Prefer: prefer } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(5000),
    });
    const text = await response.text();
    if (!response.ok) {
      const error = new Error("Supabase OAuth storage request failed (" + response.status + ")");
      error.status = response.status;
      throw error;
    }
    return text ? JSON.parse(text) : [];
  }

  return {
    insertTransaction: (row) => request("steam_oauth_transactions", "POST", "", row, "return=minimal"),
    consumeTransaction: (hash, now) => request(
      "steam_oauth_transactions", "DELETE",
      "state_hash=eq." + encodeURIComponent(hash) + "&expires_at=gt." + encodeURIComponent(now) + "&select=*",
      null, "return=representation",
    ),
    insertNonce: (hash, expiresAt) => request("steam_openid_nonces", "POST", "", {
      nonce_hash: hash, expires_at: expiresAt,
    }, "return=minimal"),
    insertCode: (row) => request("steam_oauth_codes", "POST", "", row, "return=minimal"),
    consumeCode: (hash, redirectUri, now) => request(
      "steam_oauth_codes", "DELETE",
      "code_hash=eq." + encodeURIComponent(hash) + "&redirect_uri=eq." + encodeURIComponent(redirectUri) +
        "&expires_at=gt." + encodeURIComponent(now) + "&select=*",
      null, "return=representation",
    ),
    insertAccessToken: (row) => request("steam_oauth_access_tokens", "POST", "", row, "return=minimal"),
    getAccessToken: (hash, now) => request(
      "steam_oauth_access_tokens", "GET",
      "select=steam_id64&token_hash=eq." + encodeURIComponent(hash) + "&expires_at=gt." + encodeURIComponent(now),
    ),
  };
}

export function registerSteamOAuthBridge(app, {
  storage,
  clientId,
  clientSecret,
  redirectUri,
  backendPublicUrl,
  verifySteamAssertion,
  hasActiveBan,
  getSteamProfile,
  authorizeRateLimit = async () => true,
  now = () => Date.now(),
  randomBytes = crypto.randomBytes,
}) {
  const configured = Boolean(storage && clientId && clientSecret && redirectUri && backendPublicUrl &&
    typeof verifySteamAssertion === "function" && typeof hasActiveBan === "function");
  const callbackBase = String(backendPublicUrl || "").replace(/\/$/, "") + "/auth/steam/oauth/callback";

  function unavailable(_req, res) {
    return res.status(503).json({ error: "steam_oauth_bridge_not_configured" });
  }

  app.get("/auth/steam/oauth/authorize", async (req, res) => {
    if (!configured) return unavailable(req, res);
    try {
      if (await authorizeRateLimit(req) !== true) {
        res.setHeader("Retry-After", "600");
        return res.status(429).json({ error: "too_many_login_attempts" });
      }
    } catch (error) {
      console.error("Steam OAuth authorization rate limit failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "temporarily_unavailable" });
    }
    const { client_id: requestedClientId, redirect_uri: requestedRedirectUri, response_type, state, code_challenge: challenge, code_challenge_method: method } = req.query;
    if (!safeEqual(requestedClientId, clientId) || requestedRedirectUri !== redirectUri ||
        response_type !== "code" || typeof state !== "string" || state.length < 1 || state.length > 512 ||
        typeof challenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || method !== "S256") {
      return res.status(400).json({ error: "invalid_request" });
    }

    const bridgeState = randomBytes(32).toString("base64url");
    const timestamp = now();
    try {
      await storage.insertTransaction({
        state_hash: sha256(bridgeState),
        oauth_state: state,
        redirect_uri: requestedRedirectUri,
        code_challenge: challenge,
        code_challenge_method: "S256",
        expires_at: new Date(timestamp + STATE_TTL_MS).toISOString(),
      });
    } catch (error) {
      console.error("Steam OAuth transaction creation failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "temporarily_unavailable" });
    }

    const returnTo = callbackBase + "?state=" + encodeURIComponent(bridgeState);
    const steamUrl = new URL("https://steamcommunity.com/openid/login");
    steamUrl.searchParams.set("openid.ns", "http://specs.openid.net/auth/2.0");
    steamUrl.searchParams.set("openid.mode", "checkid_setup");
    steamUrl.searchParams.set("openid.return_to", returnTo);
    steamUrl.searchParams.set("openid.realm", backendPublicUrl);
    steamUrl.searchParams.set("openid.identity", "http://specs.openid.net/auth/2.0/identifier_select");
    steamUrl.searchParams.set("openid.claimed_id", "http://specs.openid.net/auth/2.0/identifier_select");
    return res.redirect(302, steamUrl.toString());
  });

  app.get("/auth/steam/oauth/callback", async (req, res) => {
    if (!configured) return unavailable(req, res);
    const state = typeof req.query.state === "string" ? req.query.state : "";
    if (!state || state.length > 256) return res.status(400).send("Invalid Steam login state.");
    try {
      const rows = await storage.consumeTransaction(sha256(state), new Date(now()).toISOString());
      const transaction = rows?.[0];
      if (!transaction || transaction.redirect_uri !== redirectUri || transaction.code_challenge_method !== "S256") {
        return res.status(400).send("Steam login state expired or already used.");
      }

      const params = new URL(req.originalUrl, backendPublicUrl).searchParams;
      const steamId64 = await verifySteamAssertion(params, state, {
        returnTo: callbackBase + "?state=" + encodeURIComponent(state),
        consumeNonce: async (nonce) => storage.insertNonce(
          sha256(nonce), new Date(now() + 10 * 60 * 1000).toISOString(),
        ),
      });
      if (!validSteamId64(steamId64)) return res.status(400).send("Invalid Steam identity.");
      if (await hasActiveBan("steam_" + steamId64)) {
        const denied = new URL(transaction.redirect_uri);
        denied.searchParams.set("error", "access_denied");
        denied.searchParams.set("state", transaction.oauth_state);
        return res.redirect(303, denied.toString());
      }

      const profile = typeof getSteamProfile === "function" ? await getSteamProfile(steamId64).catch(() => null) : null;
      const code = randomBytes(32).toString("base64url");
      await storage.insertCode({
        code_hash: sha256(code),
        steam_id64: steamId64,
        redirect_uri: transaction.redirect_uri,
        code_challenge: transaction.code_challenge,
        expires_at: new Date(now() + CODE_TTL_MS).toISOString(),
        payload: {
          ...(profile?.displayName ? { display_name: String(profile.displayName).slice(0, 100) } : {}),
          ...(profile?.avatarUrl && /^https:\/\//.test(profile.avatarUrl) ? { avatar_url: profile.avatarUrl } : {}),
        },
      });
      const destination = new URL(transaction.redirect_uri);
      destination.searchParams.set("code", code);
      destination.searchParams.set("state", transaction.oauth_state);
      return res.redirect(303, destination.toString());
    } catch (error) {
      console.error("Steam OAuth callback failed:", error?.message || "unknown error");
      return res.status(error?.status === 409 ? 400 : 503).send("Steam login could not be completed.");
    }
  });

  app.post("/auth/steam/oauth/token", async (req, res) => {
    if (!configured) return unavailable(req, res);
    const credentials = parseClientCredentials(req);
    if (!safeEqual(credentials.clientId, clientId) || !safeEqual(credentials.clientSecret, clientSecret)) {
      return res.status(401).json({ error: "invalid_client" });
    }
    if (req.body?.grant_type !== "authorization_code" ||
        typeof req.body?.code !== "string" || typeof req.body?.redirect_uri !== "string" ||
        req.body.redirect_uri !== redirectUri ||
        typeof req.body?.code_verifier !== "string" ||
        !/^[A-Za-z0-9._~-]{43,128}$/.test(req.body.code_verifier)) {
      return res.status(400).json({ error: "invalid_grant" });
    }

    try {
      const rows = await storage.consumeCode(sha256(req.body.code), redirectUri, new Date(now()).toISOString());
      const authorization = rows?.[0];
      if (!authorization || !safeEqual(authorization.code_challenge, pkceChallenge(req.body.code_verifier))) {
        return res.status(400).json({ error: "invalid_grant" });
      }
      const accessToken = randomBytes(32).toString("base64url");
      await storage.insertAccessToken({
        token_hash: sha256(accessToken),
        steam_id64: authorization.steam_id64,
        expires_at: new Date(now() + TOKEN_TTL_SECONDS * 1000).toISOString(),
      });
      return res.status(200).json({
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: TOKEN_TTL_SECONDS,
      });
    } catch (error) {
      console.error("Steam OAuth token exchange failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "temporarily_unavailable" });
    }
  });

  app.get("/auth/steam/oauth/userinfo", async (req, res) => {
    if (!configured) return unavailable(req, res);
    const token = /^Bearer\s+([A-Za-z0-9_-]{32,})$/i.exec(req.headers.authorization || "")?.[1];
    if (!token) return res.status(401).json({ error: "invalid_token" });
    try {
      const rows = await storage.getAccessToken(sha256(token), new Date(now()).toISOString());
      const access = rows?.[0];
      if (!access || !validSteamId64(access.steam_id64)) return res.status(401).json({ error: "invalid_token" });
      if (await hasActiveBan("steam_" + access.steam_id64)) return res.status(403).json({ error: "access_denied" });
      const profile = typeof getSteamProfile === "function" ? await getSteamProfile(access.steam_id64).catch(() => null) : null;
      return res.json({
        sub: access.steam_id64,
        ...(profile?.displayName ? { name: String(profile.displayName).slice(0, 100) } : {}),
        ...(profile?.avatarUrl && /^https:\/\//.test(profile.avatarUrl) ? { picture: profile.avatarUrl } : {}),
      });
    } catch (error) {
      console.error("Steam OAuth userinfo failed:", error?.message || "unknown error");
      return res.status(503).json({ error: "temporarily_unavailable" });
    }
  });
}

export const steamOAuthInternals = { sha256, pkceChallenge, validSteamId64, parseClientCredentials };
