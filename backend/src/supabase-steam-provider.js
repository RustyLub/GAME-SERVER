const PROVIDER_IDENTIFIER = "custom:steam";

function parseJson(response, label) {
  return response.text().then((text) => {
    let payload = {};
    if (text) {
      try { payload = JSON.parse(text); } catch { throw new Error("Supabase " + label + " returned invalid JSON"); }
    }
    if (!response.ok) throw new Error("Supabase " + label + " failed (" + response.status + ")");
    return payload;
  });
}

export async function ensureSupabaseSteamProvider({
  projectUrl,
  secretKey,
  clientId,
  clientSecret,
  authorizationUrl,
  tokenUrl,
  userinfoUrl,
  fetchImpl = fetch,
}) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !secretKey || !clientId || !clientSecret ||
      !/^https:\/\//.test(authorizationUrl || "") || !/^https:\/\//.test(tokenUrl || "") ||
      !/^https:\/\//.test(userinfoUrl || "")) {
    throw new Error("Supabase Steam OAuth provider configuration is incomplete");
  }

  const headers = {
    apikey: secretKey,
    Authorization: "Bearer " + secretKey,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  const listResponse = await fetchImpl(baseUrl + "/auth/v1/admin/custom-providers", {
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  const list = await parseJson(listResponse, "custom provider list");
  const providers = Array.isArray(list) ? list : Array.isArray(list.providers) ? list.providers : [];
  const exists = providers.some((provider) => provider?.identifier === PROVIDER_IDENTIFIER);
  const provider = {
    provider_type: "oauth2",
    identifier: PROVIDER_IDENTIFIER,
    name: "Steam",
    client_id: clientId,
    client_secret: clientSecret,
    authorization_url: authorizationUrl,
    token_url: tokenUrl,
    userinfo_url: userinfoUrl,
    scopes: ["profile"],
    email_optional: true,
    pkce_enabled: true,
    enabled: true,
  };
  const method = exists ? "PUT" : "POST";
  const endpoint = baseUrl + "/auth/v1/admin/custom-providers" +
    (exists ? "/" + PROVIDER_IDENTIFIER : "");
  const saveResponse = await fetchImpl(endpoint, {
    method,
    headers,
    body: JSON.stringify(provider),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  await parseJson(saveResponse, "Steam provider " + (exists ? "update" : "creation"));
  return { action: exists ? "updated" : "created", identifier: PROVIDER_IDENTIFIER };
}

export const supabaseSteamProviderInternals = { PROVIDER_IDENTIFIER };
