export function createSupabaseCarbonVipBridge({ projectUrl, secretKey, now = () => new Date(), fetchImpl = fetch, durationMs = 14 * 24 * 60 * 60 * 1000, leaseMs = 60_000, heartbeatTtlMs = 90_000 }) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !secretKey) throw new Error("Supabase Carbon VIP bridge is not configured");
  async function rpc(name, args = {}) {
    let response;
    try {
      response = await fetchImpl(baseUrl + "/rest/v1/rpc/" + name, {
        method: "POST",
        headers: { apikey: secretKey, Authorization: "Bearer " + secretKey, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(args), signal: AbortSignal.timeout(5000), cache: "no-store",
      });
    } catch { throw new Error("supabase_carbon_vip_unavailable"); }
    if (!response.ok) throw new Error("supabase_carbon_vip_rpc_failed:" + name);
    const body = await response.text();
    return body ? JSON.parse(body) : null;
  }
  async function recordHeartbeat() { await rpc("carbon_record_heartbeat", { p_now: now().toISOString() }); }
  async function isOnline() { return rpc("carbon_is_online", { p_now: now().toISOString(), p_ttl_ms: heartbeatTtlMs }); }
  async function claimJobs(limit = 20) {
    const jobs = await rpc("carbon_claim_jobs", { p_limit: Math.max(1, Math.min(50, Number(limit) || 20)), p_lease_ms: leaseMs, p_duration_ms: durationMs, p_now: now().toISOString() });
    if (!Array.isArray(jobs)) throw new Error("invalid_supabase_carbon_jobs");
    return jobs;
  }
  async function listActive() {
    const rows = await rpc("carbon_list_active", { p_now: now().toISOString() });
    if (!Array.isArray(rows)) throw new Error("invalid_supabase_carbon_active");
    return rows.filter((item) => typeof item?.steamId64 === "string");
  }
  async function acknowledgeJob(payload) {
    const result = await rpc("carbon_ack_job", { p_id: payload.id, p_type: payload.type, p_lease_token: payload.leaseToken, p_success: payload.success, p_message: typeof payload.message === "string" ? payload.message.slice(0, 500) : null, p_now: now().toISOString() });
    if (!result || typeof result.ok !== "boolean") throw new Error("invalid_supabase_carbon_ack");
    return result;
  }
  async function getEntitlement(id) {
    const row = await rpc("carbon_get_entitlement", { p_id: id });
    if (!row || typeof row !== "object") return null;
    return { id: row.id, status: row.status, steamId64: row.steamId64, displayName: row.displayName, expiresAt: row.expiresAt, sourceOrderId: row.sourceOrderId, ...(row.payload && typeof row.payload === "object" ? row.payload : {}) };
  }
  async function markDiscordNotified(id, actionId) {
    return rpc("carbon_mark_discord_notified", { p_id: id, p_action_id: String(actionId || "").slice(0, 128), p_now: now().toISOString() });
  }
  return { recordHeartbeat, isOnline, claimJobs, listActive, acknowledgeJob, getEntitlement, markDiscordNotified };
}
