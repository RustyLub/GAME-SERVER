import { hashRateLimitKey } from "./admin-tools.js";

export function createSupabaseRateLimiter({
  projectUrl,
  secretKey,
  limiterName,
  windowMs,
  max,
  hashKey,
  fetchImpl = fetch,
  now = Date.now,
}) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !secretKey ||
      typeof limiterName !== "string" || !/^[a-z0-9_-]{1,64}$/.test(limiterName) ||
      !Number.isInteger(windowMs) || windowMs < 1 ||
      !Number.isInteger(max) || max < 1 ||
      typeof hashKey !== "string" || hashKey.length < 32) {
    throw new TypeError("Invalid Supabase rate limiter configuration");
  }

  return async (key) => {
    const normalized = typeof key === "string" ? key.trim() : "";
    if (!normalized) return false;
    const bucketKey = hashRateLimitKey(normalized, hashKey);
    let response;
    try {
      response = await fetchImpl(baseUrl + "/rest/v1/rpc/consume_rate_limit", {
        method: "POST",
        headers: {
          apikey: secretKey,
          Authorization: "Bearer " + secretKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          p_limiter_name: limiterName,
          p_bucket_key: bucketKey,
          p_window_ms: windowMs,
          p_max_requests: max,
          p_now: new Date(now()).toISOString(),
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new Error("supabase_rate_limit_unavailable");
    }
    if (!response.ok) throw new Error("supabase_rate_limit_failed");
    let allowed;
    try {
      allowed = await response.json();
    } catch {
      throw new Error("supabase_rate_limit_invalid_response");
    }
    if (typeof allowed !== "boolean") throw new Error("supabase_rate_limit_invalid_response");
    return allowed;
  };
}
