const EVENT_TYPES = new Set(["wipe_prepare", "wipe_start", "session_end", "player_kill", "player_death", "resource_gathered", "stats_batch"]);

export function createSupabaseRustStatsAdapter({ projectUrl, secretKey, fetchImpl = fetch }) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !secretKey) {
    throw new Error("Supabase Rust stats adapter is not configured");
  }

  async function ingestEvent({ eventKey, eventType, payload, pointsSettings = {} }) {
    if (typeof eventKey !== "string" || !/^[a-f0-9]{64}$/.test(eventKey) || !EVENT_TYPES.has(eventType)) {
      throw new Error("invalid_rust_stats_event");
    }
    let response;
    try {
      response = await fetchImpl(baseUrl + "/rest/v1/rpc/ingest_rust_stats_event", {
        method: "POST",
        headers: {
          apikey: secretKey,
          Authorization: "Bearer " + secretKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          p_event_key: eventKey,
          p_event_type: eventType,
          p_payload: payload || {},
          p_points_settings: pointsSettings || {},
        }),
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
    } catch {
      throw new Error("supabase_rust_stats_unavailable");
    }
    if (!response.ok) {
      throw new Error("supabase_rust_stats_write_failed");
    }
    const result = await response.json();
    if (!result || result.ok !== true) throw new Error("supabase_rust_stats_write_failed");
    return result;
  }

  return { ingestEvent };
}
