function clean(value, max = 500) {
  return String(value ?? "").trim().slice(0, max);
}

export function createSupabaseNotificationsAdapter({ projectUrl, secretKey, fetchImpl = fetch, now = () => new Date() }) {
  const baseUrl = String(projectUrl || "").replace(/\/$/, "");
  if (!/^https:\/\//.test(baseUrl) || !secretKey) throw new Error("Supabase notifications adapter is not configured");

  async function request(path, options = {}) {
    let response;
    try {
      response = await fetchImpl(baseUrl + "/rest/v1/" + path, {
        ...options,
        headers: {
          apikey: secretKey, Authorization: "Bearer " + secretKey, Accept: "application/json",
          ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}),
        },
        signal: AbortSignal.timeout(5000), cache: "no-store",
      });
    } catch { throw new Error("supabase_notifications_unavailable"); }
    if (!response.ok) throw new Error("supabase_notifications_request_failed");
    const body = await response.text();
    return body ? JSON.parse(body) : [];
  }

  async function create({ userId = null, category, titleRu, bodyRu = "", titleEn, bodyEn = "", href, dedupeKey }) {
    if (!["support", "order", "vip", "news", "update", "clan", "system"].includes(category)) throw new Error("invalid_notification_category");
    const row = {
      user_id: userId, category, title_ru: clean(titleRu, 120), body_ru: clean(bodyRu, 500),
      title_en: clean(titleEn, 120), body_en: clean(bodyEn, 500),
      href: clean(href, 500), dedupe_key: clean(dedupeKey, 180), created_at: now().toISOString(),
    };
    if (!row.title_ru || !row.title_en || !row.href || !row.dedupe_key || !row.href.startsWith("/") || row.href.startsWith("//")) {
      throw new Error("invalid_notification");
    }
    await request("notifications?on_conflict=dedupe_key", {
      method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify([row]),
    });
    return { ok: true };
  }

  async function notifyOrderPaid(orderId) {
    const orders = await request("orders?" + new URLSearchParams({ select: "id,user_id", id: "eq." + orderId, limit: "1" }));
    const order = orders?.[0];
    if (!order?.user_id) return { ok: false, error: "order_not_found" };
    const users = await request("app_users?" + new URLSearchParams({ select: "public_id", id: "eq." + order.user_id, limit: "1" }));
    const publicId = users?.[0]?.public_id;
    if (!publicId) return { ok: false, error: "profile_not_found" };
    return create({
      userId: order.user_id, category: "order",
      titleRu: "Оплата подтверждена", bodyRu: "Заказ передан в обработку.",
      titleEn: "Payment confirmed", bodyEn: "Your order is now being processed.",
      href: "/profile/" + encodeURIComponent(publicId) + "?orderId=" + encodeURIComponent(orderId),
      dedupeKey: "order-paid:" + orderId,
    });
  }

  async function notifyPublicOrderReply(orderId, messageId) {
    if (!messageId) return { ok: false, error: "message_id_required" };
    const orders = await request("orders?" + new URLSearchParams({ select: "id,user_id", id: "eq." + orderId, limit: "1" }));
    const order = orders?.[0];
    if (!order?.user_id) return { ok: false, error: "order_not_found" };
    const users = await request("app_users?" + new URLSearchParams({ select: "public_id", id: "eq." + order.user_id, limit: "1" }));
    const publicId = users?.[0]?.public_id;
    if (!publicId) return { ok: false, error: "profile_not_found" };
    const messages = await request("admin_messages?" + new URLSearchParams({
      select: "message_id", order_id: "eq." + orderId, message_id: "eq." + messageId,
      "payload->>type": "eq.public", limit: "1",
    }));
    if (!messages?.[0]?.message_id) return { ok: false, error: "public_reply_not_found" };
    return create({
      userId: order.user_id, category: "support",
      titleRu: "Ответ по заказу", bodyRu: "Администратор ответил на ваше обращение.",
      titleEn: "Order support reply", bodyEn: "An administrator replied to your request.",
      href: "/profile/" + encodeURIComponent(publicId) + "?orderId=" + encodeURIComponent(orderId),
      dedupeKey: "order-public-reply:" + orderId + ":" + messageId,
    });
  }

  async function notifySupportReply(conversationId, messageId) {
    const conversations = await request("support_conversations?" + new URLSearchParams({
      select: "id,user_id,subject", id: "eq." + conversationId, limit: "1",
    }));
    const conversation = conversations?.[0];
    if (!conversation?.user_id) return { ok: false, error: "conversation_not_found" };
    const [users, messages] = await Promise.all([
      request("app_users?" + new URLSearchParams({ select: "public_id", id: "eq." + conversation.user_id, limit: "1" })),
      request("support_messages?" + new URLSearchParams({ select: "message", id: "eq." + messageId, limit: "1" })),
    ]);
    const publicId = users?.[0]?.public_id;
    if (!publicId) return { ok: false, error: "profile_not_found" };
    const preview = clean(messages?.[0]?.message || conversation.subject || "Администратор ответил в чате.", 500);
    return create({
      userId: conversation.user_id, category: "support",
      titleRu: "Ответ поддержки", bodyRu: preview,
      titleEn: "Support reply", bodyEn: preview,
      href: "/profile/" + encodeURIComponent(publicId) + "?supportChatId=" + encodeURIComponent(conversationId), dedupeKey: "support-reply:" + conversationId + ":" + messageId,
    });
  }

  async function listForUser(userId, limit = 40) {
    const [rows, users] = await Promise.all([
      request("notifications?" + new URLSearchParams({
        select: "id,user_id,category,title_ru,body_ru,title_en,body_en,href,created_at",
        or: "(user_id.eq." + userId + ",user_id.is.null)",
        order: "created_at.desc", limit: String(Math.max(1, Math.min(1000, Number(limit) || 40))),
      })),
      request("app_users?" + new URLSearchParams({ select: "created_at", id: "eq." + userId, limit: "1" })),
    ]);
    const accountCreatedAt = Date.parse(users?.[0]?.created_at || "");
    const visibleRows = (rows || []).filter((row) => row.user_id !== null ||
      !Number.isFinite(accountCreatedAt) || Date.parse(row.created_at) >= accountCreatedAt);
    const ids = visibleRows.map((row) => row.id);
    const reads = ids.length ? await request("notification_reads?" + new URLSearchParams({
      select: "notification_id,read_at", user_id: "eq." + userId,
      notification_id: "in.(" + ids.join(",") + ")",
    })) : [];
    const readIds = new Set((reads || []).map((row) => row.notification_id));
    const notifications = visibleRows.map((row) => ({ id: row.id, category: row.category, titleRu: row.title_ru, bodyRu: row.body_ru, titleEn: row.title_en, bodyEn: row.body_en, href: row.href, createdAt: row.created_at, read: readIds.has(row.id) }));
    return { notifications, unreadCount: notifications.filter((item) => !item.read).length };
  }

  async function markRead(userId, notificationId) {
    const [rows, users] = await Promise.all([
      request("notifications?" + new URLSearchParams({
        select: "id,user_id,created_at", id: "eq." + notificationId,
        or: "(user_id.eq." + userId + ",user_id.is.null)", limit: "1",
      })),
      request("app_users?" + new URLSearchParams({ select: "created_at", id: "eq." + userId, limit: "1" })),
    ]);
    if (!rows?.length) return false;
    const accountCreatedAt = Date.parse(users?.[0]?.created_at || "");
    if (rows[0].user_id === null && Number.isFinite(accountCreatedAt) && Date.parse(rows[0].created_at) < accountCreatedAt) return false;
    await request("notification_reads?on_conflict=notification_id,user_id", {
      method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify([{ notification_id: notificationId, user_id: userId, read_at: now().toISOString() }]),
    });
    return true;
  }

  async function markAllRead(userId) {
    const { notifications } = await listForUser(userId, 1000);
    const unread = notifications.filter((item) => !item.read);
    if (!unread.length) return 0;
    await request("notification_reads?on_conflict=notification_id,user_id", {
      method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify(unread.map((item) => ({ notification_id: item.id, user_id: userId, read_at: now().toISOString() }))),
    });
    return unread.length;
  }

  async function listAnnouncements(limit = 100) {
    const rows = await request("notifications?" + new URLSearchParams({
      select: "id,category,title_ru,body_ru,title_en,body_en,href,created_at",
      user_id: "is.null", order: "created_at.desc",
      limit: String(Math.max(1, Math.min(200, Number(limit) || 100))),
    }));
    return (rows || []).map((row) => ({
      id: row.id, category: row.category, titleRu: row.title_ru, bodyRu: row.body_ru,
      titleEn: row.title_en, bodyEn: row.body_en, href: row.href, createdAt: row.created_at,
    }));
  }

  async function createAnnouncement({ category = "update", titleRu, bodyRu, titleEn, bodyEn, href, dedupeKey }) {
    return create({ category, titleRu, bodyRu, titleEn, bodyEn, href, dedupeKey, userId: null });
  }

  return { listForUser, listAnnouncements, markRead, markAllRead, notifyOrderPaid, notifyPublicOrderReply, notifySupportReply, createAnnouncement };
}
