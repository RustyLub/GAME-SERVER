import crypto from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TAG = /^[A-Za-z0-9]{2,6}$/;
const LOGO_TYPES = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
]);

export function createSupabaseClansAdapter({ projectUrl, secretKey, fetchImpl = fetch }) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !secretKey) throw new Error("Supabase clans adapter is not configured");

  async function request(path, options = {}) {
    let response;
    try {
      response = await fetchImpl(baseUrl + "/rest/v1/" + path, {
        ...options,
        headers: {
          apikey: secretKey,
          Authorization: "Bearer " + secretKey,
          Accept: "application/json",
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {}),
        },
        cache: "no-store",
        signal: AbortSignal.timeout(7000),
      });
    } catch {
      throw new Error("clans_service_unavailable");
    }
    const body = await response.text();
    if (!response.ok) {
      let detail = "";
      try { detail = JSON.parse(body)?.message || JSON.parse(body)?.details || ""; } catch {}
      const error = new Error(detail || "clans_database_request_failed");
      error.status = response.status;
      throw error;
    }
    return body ? JSON.parse(body) : [];
  }

  async function rpc(name, payload) {
    return request("rpc/" + name, { method: "POST", body: JSON.stringify(payload) });
  }

  async function getMembership(userId) {
    const rows = await request("clan_members?" + new URLSearchParams({
      select: "clan_id,user_id,role,joined_at",
      user_id: "eq." + userId,
      limit: "1",
    }));
    return rows[0] || null;
  }

  async function getClan(clanId) {
    const rows = await request("clans?" + new URLSearchParams({
      select: "id,name,tag,description,logo_path,owner_user_id,created_at,updated_at",
      id: "eq." + clanId,
      limit: "1",
    }));
    return rows[0] || null;
  }

  async function getMembers(clanId) {
    const rows = await request("clan_members?" + new URLSearchParams({
      select: "user_id,role,joined_at,app_users(display_name,avatar_url,steam_id64,public_id)",
      clan_id: "eq." + clanId,
      order: "joined_at.asc",
      limit: "1000",
    }));
    return rows.map((row) => ({
      userId: row.user_id,
      role: row.role,
      joinedAt: row.joined_at,
      displayName: row.app_users?.display_name || "Игрок",
      avatarUrl: row.app_users?.avatar_url || null,
      steamId64: row.app_users?.steam_id64 || null,
      publicId: row.app_users?.public_id || null,
    }));
  }

  async function requireMembership(userId, clanId, roles = ["owner", "deputy", "member"]) {
    const rows = await request("clan_members?" + new URLSearchParams({
      select: "role",
      clan_id: "eq." + clanId,
      user_id: "eq." + userId,
      limit: "1",
    }));
    const role = rows[0]?.role;
    if (!roles.includes(role)) throw new Error("clan_permission_denied");
    return role;
  }

  async function getOverview(userId) {
    const membership = await getMembership(userId);
    if (!membership) return { membership: null, clan: null, members: [], invites: [], joinRequests: [] };
    const clan = await getClan(membership.clan_id);
    if (!clan) throw new Error("clan_not_found");
    const members = await getMembers(clan.id);
    let invites = [];
    let joinRequests = [];
    if (["owner", "deputy"].includes(membership.role)) {
      [invites, joinRequests] = await Promise.all([
        request("clan_invites?" + new URLSearchParams({
          select: "id,created_at,expires_at,max_uses,uses,revoked_at,created_by",
          clan_id: "eq." + clan.id,
          order: "created_at.desc",
          limit: "100",
        })),
        getJoinRequests(userId, clan.id),
      ]);
    }
    return { membership, clan, members, invites, joinRequests };
  }

  async function listClans(userId) {
    const [clans, requests, membership] = await Promise.all([
      request("clans?" + new URLSearchParams({
        select: "id,name,tag,description,logo_path,owner_user_id,created_at,updated_at,clan_members(count)",
        order: "created_at.desc",
        limit: "1000",
      })),
      request("clan_join_requests?" + new URLSearchParams({
        select: "id,clan_id,status,message,created_at",
        user_id: "eq." + userId,
        order: "created_at.desc",
        limit: "500",
      })),
      getMembership(userId),
    ]);
    const latestRequestByClan = new Map();
    for (const row of requests) {
      if (!latestRequestByClan.has(row.clan_id)) latestRequestByClan.set(row.clan_id, row);
    }
    return {
      membership,
      clans: clans.map((row) => ({
        ...row,
        memberCount: Number(row.clan_members?.[0]?.count) || 0,
        logoUrl: logoUrl(row.logo_path),
        myRequest: latestRequestByClan.get(row.id) || null,
      })),
    };
  }

  async function getJoinRequests(userId, clanId) {
    await requireMembership(userId, clanId, ["owner", "deputy"]);
    const rows = await request("clan_join_requests?" + new URLSearchParams({
      select: "id,clan_id,user_id,message,status,created_at,app_users!clan_join_requests_user_id_fkey(display_name,avatar_url,steam_id64,public_id)",
      clan_id: "eq." + clanId,
      status: "eq.pending",
      order: "created_at.asc",
      limit: "200",
    }));
    return rows.map((row) => ({
      id: row.id,
      clanId: row.clan_id,
      userId: row.user_id,
      message: row.message || "",
      status: row.status,
      createdAt: row.created_at,
      displayName: row.app_users?.display_name || "Игрок",
      avatarUrl: row.app_users?.avatar_url || null,
      steamId64: row.app_users?.steam_id64 || null,
      publicId: row.app_users?.public_id || null,
    }));
  }

  async function createJoinRequest(userId, clanId, input) {
    const message = typeof input.message === "string" ? input.message.trim() : "";
    if (message.length > 300) throw new Error("clan_request_message_invalid");
    const id = await rpc("clan_request_join", {
      p_user_id: userId, p_clan_id: clanId, p_message: message,
    });
    return { id };
  }

  async function reviewJoinRequest(userId, clanId, requestId, action) {
    if (!UUID.test(requestId) || !["accept", "reject"].includes(action)) {
      throw new Error("clan_request_action_invalid");
    }
    await rpc("clan_review_join_request", {
      p_actor_id: userId, p_clan_id: clanId, p_request_id: requestId, p_action: action,
    });
  }

  async function cancelJoinRequest(userId, clanId, requestId) {
    if (!UUID.test(requestId)) throw new Error("clan_request_not_found");
    await rpc("clan_cancel_join_request", {
      p_user_id: userId, p_clan_id: clanId, p_request_id: requestId,
    });
  }

  async function createClan(userId, input) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const tag = typeof input.tag === "string" ? input.tag.trim().toUpperCase() : "";
    const description = typeof input.description === "string" ? input.description.trim() : "";
    if (name.length < 3 || name.length > 32 || !TAG.test(tag) || description.length > 500) {
      throw new Error("clan_input_invalid");
    }
    const clanId = await rpc("clan_create", {
      p_owner_id: userId, p_name: name, p_tag: tag, p_description: description,
    });
    return getClan(clanId);
  }

  async function updateClan(userId, clanId, input) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const tag = typeof input.tag === "string" ? input.tag.trim().toUpperCase() : "";
    const description = typeof input.description === "string" ? input.description.trim() : "";
    if (name.length < 3 || name.length > 32 || !TAG.test(tag) || description.length > 500) {
      throw new Error("clan_input_invalid");
    }
    await rpc("clan_update_details", {
      p_actor_id: userId, p_clan_id: clanId, p_name: name, p_tag: tag, p_description: description,
    });
    return getClan(clanId);
  }

  async function createInvite(userId, clanId, input, origin) {
    await requireMembership(userId, clanId, ["owner", "deputy"]);
    const maxUses = Number(input.maxUses);
    const hours = input.expiresInHours === null ? null : Number(input.expiresInHours);
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 500 ||
        (hours !== null && (!Number.isInteger(hours) || hours < 1 || hours > 720))) {
      throw new Error("clan_invite_options_invalid");
    }
    const token = crypto.randomBytes(24).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const expiresAt = hours === null ? null : new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
    const rows = await request("clan_invites", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        clan_id: clanId, token_hash: tokenHash, created_by: userId,
        expires_at: expiresAt, max_uses: maxUses,
      }),
    });
    const row = rows[0];
    if (!row) throw new Error("clan_invite_create_failed");
    return {
      id: row.id, url: origin + "/clans?invite=" + encodeURIComponent(token),
      expiresAt, maxUses, uses: 0,
    };
  }

  async function acceptInvite(userId, token) {
    if (typeof token !== "string" || token.length < 24 || token.length > 100) throw new Error("clan_invite_invalid");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const clanId = await rpc("clan_accept_invite", { p_user_id: userId, p_token_hash: tokenHash });
    return getClan(clanId);
  }

  async function leaveClan(userId, clanId) {
    const membership = await getMembership(userId);
    if (!membership || membership.clan_id !== clanId) throw new Error("clan_member_not_found");
    const rows = await request("clan_members?" + new URLSearchParams({
      select: "clan_id,user_id",
      clan_id: "eq." + clanId,
      user_id: "eq." + userId,
      role: "neq.owner",
    }), {
      method: "DELETE",
      headers: { Prefer: "return=representation" },
    });
    if (!rows.length) {
      const current = await getMembership(userId);
      if (current?.clan_id === clanId && current.role === "owner") {
        throw new Error("clan_owner_transfer_required");
      }
      throw new Error("clan_member_not_found");
    }
  }

  async function changeMemberRole(userId, clanId, targetUserId, role) {
    if (!UUID.test(targetUserId) || !["deputy", "member"].includes(role)) throw new Error("clan_role_invalid");
    await rpc("clan_set_member_role", {
      p_actor_id: userId, p_clan_id: clanId, p_target_user_id: targetUserId, p_role: role,
    });
  }

  async function removeMember(userId, clanId, targetUserId) {
    if (!UUID.test(targetUserId)) throw new Error("clan_member_not_found");
    await rpc("clan_remove_member", {
      p_actor_id: userId, p_clan_id: clanId, p_target_user_id: targetUserId,
    });
  }

  async function transferOwnership(userId, clanId, targetUserId) {
    if (!UUID.test(targetUserId)) throw new Error("clan_target_invalid");
    await rpc("clan_transfer_ownership", {
      p_actor_id: userId, p_clan_id: clanId, p_new_owner_id: targetUserId,
    });
  }

  async function listInvites(userId, clanId) {
    await requireMembership(userId, clanId, ["owner", "deputy"]);
    return request("clan_invites?" + new URLSearchParams({
      select: "id,created_at,expires_at,max_uses,uses,revoked_at,created_by",
      clan_id: "eq." + clanId,
      order: "created_at.desc",
      limit: "100",
    }));
  }

  async function revokeInvite(userId, clanId, inviteId) {
    await requireMembership(userId, clanId, ["owner", "deputy"]);
    const rows = await request("clan_invites?" + new URLSearchParams({
      select: "id", id: "eq." + inviteId, clan_id: "eq." + clanId, revoked_at: "is.null",
    }));
    if (!rows[0]) throw new Error("clan_invite_not_found");
    await request("clan_invites?" + new URLSearchParams({ id: "eq." + inviteId, clan_id: "eq." + clanId }), {
      method: "PATCH", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ revoked_at: new Date().toISOString() }),
    });
  }

  async function uploadLogo(userId, clanId, input) {
    await requireMembership(userId, clanId, ["owner"]);
    const mime = typeof input.mimeType === "string" ? input.mimeType : "";
    const extension = LOGO_TYPES.get(mime);
    if (!extension || typeof input.data !== "string" || input.data.length > 1_450_000) {
      throw new Error("clan_logo_invalid");
    }
    const buffer = Buffer.from(input.data, "base64");
    if (!buffer.length || buffer.length > 1_048_576) throw new Error("clan_logo_invalid");
    const signatureOk = mime === "image/png" ? buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
      : mime === "image/jpeg" ? buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
      : buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
    if (!signatureOk) throw new Error("clan_logo_invalid");
    const clan = await getClan(clanId);
    if (!clan) throw new Error("clan_not_found");
    const path = clanId + "/" + crypto.randomUUID() + "." + extension;
    const upload = await fetchImpl(baseUrl + "/storage/v1/object/clan-logos/" + path, {
      method: "POST",
      headers: {
        apikey: secretKey, Authorization: "Bearer " + secretKey,
        "Content-Type": mime, "x-upsert": "false",
      },
      body: buffer,
      signal: AbortSignal.timeout(10000),
    });
    if (!upload.ok) throw new Error("clan_logo_upload_failed");
    const previousPath = clan.logo_path;
    await rpc("clan_set_logo", { p_actor_id: userId, p_clan_id: clanId, p_logo_path: path });
    if (previousPath) {
      await fetchImpl(baseUrl + "/storage/v1/object/clan-logos/" + previousPath.split("/").map(encodeURIComponent).join("/"), {
        method: "DELETE",
        headers: { apikey: secretKey, Authorization: "Bearer " + secretKey },
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
    }
    return { logoUrl: baseUrl + "/storage/v1/object/public/clan-logos/" + path };
  }

  function logoUrl(path) {
    return typeof path === "string" && path
      ? baseUrl + "/storage/v1/object/public/clan-logos/" + path.split("/").map(encodeURIComponent).join("/")
      : null;
  }

  return {
    getMembership, getClan, getMembers, getOverview, listClans, getJoinRequests, createJoinRequest,
    reviewJoinRequest, cancelJoinRequest, createClan, updateClan, createInvite,
    acceptInvite, leaveClan, changeMemberRole, removeMember, transferOwnership, listInvites, revokeInvite,
    uploadLogo, logoUrl,
  };
}

export function registerClansRoutes({ app, adapter, authenticatedSteamUid, requestFrontendOrigin }) {
  const auth = async (req, res) => {
    if (!requestFrontendOrigin(req)) { res.sendStatus(403); return null; }
    try {
      await authenticatedSteamUid(req);
      const userId = req.supabaseIdentity?.id;
      if (!userId) { res.status(401).json({ error: "unauthorized" }); return null; }
      return userId;
    } catch {
      res.status(401).json({ error: "unauthorized" });
      return null;
    }
  };
  const fail = (res, error) => {
    const code = error?.message || "clans_request_failed";
    const status = code === "clan_permission_denied" || code === "clan_owner_required" ? 403
      : code === "clan_already_member" || code === "clan_deputy_limit_reached" || code === "clan_request_pending" || code === "clan_owner_transfer_required" ? 409
      : code === "clan_not_found" || code === "clan_member_not_found" || code === "clan_invite_not_found" || code === "clan_request_not_found" ? 404
      : code === "clan_service_unavailable" ? 503
      : code === "clan_input_invalid" || code === "clan_role_invalid" || code === "clan_invite_options_invalid" || code === "clan_logo_invalid" || code === "clan_request_message_invalid" || code === "clan_request_action_invalid" ? 400
      : 400;
    return res.status(status).json({ error: code });
  };
  const clanId = (value) => UUID.test(value || "");
  const withUser = (handler) => async (req, res) => {
    const userId = await auth(req, res);
    if (!userId) return;
    try { return await handler(req, res, userId); }
    catch (error) { return fail(res, error); }
  };

  app.get("/clans", withUser(async (_req, res, userId) => {
    return res.json(await adapter.listClans(userId));
  }));

  app.get("/clans/me", withUser(async (_req, res, userId) => {
    const data = await adapter.getOverview(userId);
    if (data.clan) data.clan.logoUrl = adapter.logoUrl(data.clan.logo_path);
    return res.json(data);
  }));

  app.get("/clans/:id", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    await adapter.getMembership(userId);
    const clan = await adapter.getClan(req.params.id);
    if (!clan) return res.status(404).json({ error: "clan_not_found" });
    const members = await adapter.getMembers(clan.id);
    return res.json({ clan: { ...clan, logoUrl: adapter.logoUrl(clan.logo_path) }, members });
  }));

  app.post("/clans", withUser(async (req, res, userId) => {
    const clan = await adapter.createClan(userId, req.body || {});
    return res.status(201).json({ clan: { ...clan, logoUrl: adapter.logoUrl(clan.logo_path) } });
  }));

  app.patch("/clans/:id", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    const clan = await adapter.updateClan(userId, req.params.id, req.body || {});
    return res.json({ clan: { ...clan, logoUrl: adapter.logoUrl(clan.logo_path) } });
  }));

  app.post("/clans/:id/requests", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    const result = await adapter.createJoinRequest(userId, req.params.id, req.body || {});
    return res.status(201).json(result);
  }));

  app.get("/clans/:id/requests", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    return res.json({ requests: await adapter.getJoinRequests(userId, req.params.id) });
  }));

  app.patch("/clans/:id/requests/:requestId", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id) || !clanId(req.params.requestId)) return res.status(404).json({ error: "clan_request_not_found" });
    await adapter.reviewJoinRequest(userId, req.params.id, req.params.requestId, req.body?.action);
    return res.sendStatus(204);
  }));

  app.delete("/clans/:id/requests/:requestId", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id) || !clanId(req.params.requestId)) return res.status(404).json({ error: "clan_request_not_found" });
    await adapter.cancelJoinRequest(userId, req.params.id, req.params.requestId);
    return res.sendStatus(204);
  }));

  app.post("/clans/:id/invites", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    const invite = await adapter.createInvite(userId, req.params.id, req.body || {}, requestFrontendOrigin(req));
    return res.status(201).json({ invite });
  }));

  app.get("/clans/:id/invites", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    return res.json({ invites: await adapter.listInvites(userId, req.params.id) });
  }));

  app.delete("/clans/:id/invites/:inviteId", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id) || !clanId(req.params.inviteId)) return res.status(404).json({ error: "clan_invite_not_found" });
    await adapter.revokeInvite(userId, req.params.id, req.params.inviteId);
    return res.sendStatus(204);
  }));

  app.post("/clans/join/:token", withUser(async (req, res, userId) => {
    const clan = await adapter.acceptInvite(userId, req.params.token);
    return res.json({ clan: { ...clan, logoUrl: adapter.logoUrl(clan.logo_path) } });
  }));

  app.delete("/clans/:id/leave", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    await adapter.leaveClan(userId, req.params.id);
    return res.sendStatus(204);
  }));

  app.patch("/clans/:id/members/:userId", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    await adapter.changeMemberRole(userId, req.params.id, req.params.userId, req.body?.role);
    return res.sendStatus(204);
  }));

  app.delete("/clans/:id/members/:userId", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    await adapter.removeMember(userId, req.params.id, req.params.userId);
    return res.sendStatus(204);
  }));

  app.post("/clans/:id/transfer", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    await adapter.transferOwnership(userId, req.params.id, req.body?.newOwnerId);
    return res.sendStatus(204);
  }));

  app.post("/clans/:id/logo", withUser(async (req, res, userId) => {
    if (!clanId(req.params.id)) return res.status(404).json({ error: "clan_not_found" });
    const result = await adapter.uploadLogo(userId, req.params.id, req.body || {});
    return res.json(result);
  }));
}
