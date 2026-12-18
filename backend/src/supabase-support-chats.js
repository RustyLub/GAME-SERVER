function rowObject(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function encodeQuery(values) { return new URLSearchParams(values).toString(); }

export function createSupabaseSupportChatsAdapter({ projectUrl, secretKey, fetchImpl = fetch }) {
  const base = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(base) || !secretKey) throw new Error("Supabase support chats adapter is not configured");

  async function request(path, options = {}) {
    let response;
    try {
      response = await fetchImpl(base + "/rest/v1/" + path, {
        ...options,
        headers: {
          apikey: secretKey,
          Authorization: "Bearer " + secretKey,
          Accept: "application/json",
          ...(options.body ? { "Content-Type": "application/json", Prefer: "return=representation" } : {}),
          ...(options.headers || {}),
        },
        signal: AbortSignal.timeout(7000),
        cache: "no-store",
      });
    } catch {
      throw new Error("support_chats_unavailable");
    }
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error("support_chats_request_failed:" + response.status + ":" + body.slice(0, 300));
    }
    const body = await response.text();
    return body ? JSON.parse(body) : [];
  }

  async function listUserConversations(userId, type = null) {
    const query = { select: "id,conversation_type,user_id,order_id,subject,status,assigned_admin_uid,created_at,updated_at,last_message_at", user_id: "eq." + userId, order: "last_message_at.desc", limit: "100" };
    if (type) query.conversation_type = "eq." + type;
    return request("support_conversations?" + encodeQuery(query));
  }

  async function getConversation(id, userId = null) {
    const query = { select: "id,conversation_type,user_id,order_id,subject,status,assigned_admin_uid,created_at,updated_at,last_message_at", id: "eq." + id, limit: "1" };
    if (userId) query.user_id = "eq." + userId;
    const rows = await request("support_conversations?" + encodeQuery(query));
    return rows[0] || null;
  }

  async function getMessages(conversationId, { includeInternal = false } = {}) {
    const query = { select: "id,conversation_id,sender_user_id,sender_role,message,internal_only,created_at", conversation_id: "eq." + conversationId, order: "created_at.asc", limit: "300" };
    if (!includeInternal) query.internal_only = "eq.false";
    return request("support_messages?" + encodeQuery(query));
  }

  async function createOrderConversation({ userId, orderId, subject, message }) {
    const orders = await request("orders?" + encodeQuery({ select: "id,user_id,product_type", id: "eq." + orderId, user_id: "eq." + userId, limit: "1" }));
    if (!orders[0]) return { error: "order_not_found" };
    const existing = await request("support_conversations?" + encodeQuery({ select: "id,status", order_id: "eq." + orderId, conversation_type: "eq.order", limit: "1" }));
    let conversation = existing[0];
    if (!conversation) {
      const created = await request("support_conversations", { method: "POST", body: JSON.stringify([{ conversation_type: "order", user_id: userId, order_id: orderId, subject: String(subject || "Обращение по заказу").slice(0, 120), status: "open" }]) });
      conversation = created[0];
    }
    if (!conversation) throw new Error("support_conversation_create_failed");
    const sent = await sendMessage({ conversationId: conversation.id, userId, role: "customer", message });
    return { ok: true, conversationId: conversation.id, message: sent };
  }

  async function createUserConversation({ userId, subject, message }) {
    const created = await request("support_conversations", { method: "POST", body: JSON.stringify([{ conversation_type: "user", user_id: userId, order_id: null, subject: String(subject || "Обращение").slice(0, 120), status: "open" }]) });
    const conversation = created[0];
    if (!conversation) throw new Error("support_conversation_create_failed");
    const sent = await sendMessage({ conversationId: conversation.id, userId, role: "customer", message });
    return { ok: true, conversationId: conversation.id, message: sent };
  }

  async function createAdminConversation({ userId, subject, message, role = "admin" }) {
    const users = await request("app_users?" + encodeQuery({ select: "id", id: "eq." + userId, limit: "1" }));
    if (!users[0]) return { error: "user_not_found" };
    const created = await request("support_conversations", { method: "POST", body: JSON.stringify([{ conversation_type: "user", user_id: userId, order_id: null, subject: String(subject || "Обращение").slice(0, 120), status: "waiting_user" }]) });
    const conversation = created[0];
    if (!conversation) throw new Error("support_conversation_create_failed");
    const sent = await sendMessage({ conversationId: conversation.id, userId: null, role, message });
    return { ok: true, conversationId: conversation.id, message: sent };
  }

  async function sendMessage({ conversationId, userId = null, role, message, internalOnly = false }) {
    const text = String(message || "").trim();
    if (!text || text.length > 2000) return { error: "message_required" };
    const rows = await request("support_messages", { method: "POST", body: JSON.stringify([{
      conversation_id: conversationId, sender_user_id: userId, sender_role: role,
      message: text, internal_only: internalOnly === true,
    }]) });
    await request("support_conversations?id=eq." + encodeURIComponent(conversationId), {
      method: "PATCH",
      body: JSON.stringify({ updated_at: new Date().toISOString(), last_message_at: rows[0]?.created_at || new Date().toISOString(), ...(role === "customer" ? { status: "open" } : {}) }),
    });
    return rows[0] || null;
  }

  async function listAdminConversations(type, status = null, limit = 200) {
    const query = { select: "id,conversation_type,user_id,order_id,subject,status,assigned_admin_uid,created_at,updated_at,last_message_at", conversation_type: "eq." + type, order: "last_message_at.desc", limit: String(Math.max(1, Math.min(200, Number(limit) || 200))) };
    if (status && status !== "all") query.status = "eq." + status;
    const rows = await request("support_conversations?" + encodeQuery(query));
    const userIds = [...new Set(rows.map(row => row.user_id).filter(Boolean))];
    const users = userIds.length ? await request("app_users?" + encodeQuery({ select: "id,steam_id64,display_name", id: "in.(" + userIds.join(",") + ")" })) : [];
    const userMap = new Map(users.map(user => [user.id, user]));
    return rows.map(row => ({ ...row, customer: userMap.get(row.user_id) || null }));
  }

  async function getAdminConversation(id) {
    const conversation = await getConversation(id);
    if (!conversation) return null;
    const [messages, users, orders] = await Promise.all([
      getMessages(id, { includeInternal: true }),
      request("app_users?" + encodeQuery({ select: "id,steam_id64,display_name", id: "eq." + conversation.user_id, limit: "1" })),
      conversation.order_id ? request("orders?" + encodeQuery({ select: "id,status,product_type,amount,currency,created_at", id: "eq." + conversation.order_id, limit: "1" })) : Promise.resolve([]),
    ]);
    return { ...conversation, customer: users[0] || null, order: orders[0] || null, messages };
  }

  async function updateConversation(id, patch) {
    const allowed = {};
    if (["open", "in_review", "waiting_user", "closed"].includes(patch.status)) allowed.status = patch.status;
    if (patch.assignedAdminUid !== undefined) allowed.assigned_admin_uid = patch.assignedAdminUid || null;
    const rows = await request("support_conversations?id=eq." + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify({ ...allowed, updated_at: new Date().toISOString() }) });
    return rows[0] || null;
  }

  return { listUserConversations, getConversation, getMessages, createOrderConversation, createUserConversation, createAdminConversation, sendMessage, listAdminConversations, getAdminConversation, updateConversation };
}
