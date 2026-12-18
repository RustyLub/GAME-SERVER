import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseNotificationsAdapter } from "./supabase-notifications.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const NOTIFICATION_ID = "22222222-2222-4222-8222-222222222222";
const json = (value) => new Response(JSON.stringify(value), { status: 200 });
const makeAdapter = (fetchImpl) => createSupabaseNotificationsAdapter({
  projectUrl: "https://project.supabase.co", secretKey: "placeholder", fetchImpl,
});

test("returns personal and broadcast notifications with per-user read state", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url) => {
    calls.push(String(url));
    if (String(url).includes("notification_reads")) return json([{ notification_id: NOTIFICATION_ID }]);
    if (String(url).includes("app_users")) return json([{ created_at: "2026-01-01T00:00:00Z" }]);
    return json([{ id: NOTIFICATION_ID, user_id: null, category: "news", title_ru: "Новость", body_ru: "", title_en: "News", body_en: "", href: "/community", created_at: "2026-12-18T10:00:00Z" }]);
  });
  const result = await adapter.listForUser(USER_ID);
  assert.equal(result.notifications.length, 1);
  assert.equal(result.notifications[0].read, true);
  assert.equal(result.unreadCount, 0);
  assert.equal(calls.length, 3);
});

test("marks only an available personal or broadcast notification as read", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (options.method === "POST") return new Response(null, { status: 201 });
    if (String(url).includes("app_users")) return json([{ created_at: "2026-01-01T00:00:00Z" }]);
    return json([{ id: NOTIFICATION_ID, user_id: null, created_at: "2026-12-18T10:00:00Z" }]);
  });
  assert.equal(await adapter.markRead(USER_ID, NOTIFICATION_ID), true);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].options.method, "POST");
  assert.match(calls[2].url, /notification_reads/);
});

test("does not mark an unrelated notification as read", async () => {
  let calls = 0;
  const adapter = makeAdapter(async () => { calls += 1; return json([]); });
  assert.equal(await adapter.markRead(USER_ID, NOTIFICATION_ID), false);
  assert.equal(calls, 2);
});

test("creates a deduplicated personal notification after payment confirmation", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/orders?")) return json([{ id: "order-1", user_id: USER_ID }]);
    if (String(url).includes("/app_users?")) return json([{ public_id: "RL-123456" }]);
    return new Response(null, { status: 201 });
  });
  const result = await adapter.notifyOrderPaid("order-1");
  assert.equal(result.ok, true);
  const insert = calls.find((call) => call.options.method === "POST");
  const row = JSON.parse(insert.options.body)[0];
  assert.equal(row.category, "order");
  assert.equal(row.dedupe_key, "order-paid:order-1");
  assert.equal(row.user_id, USER_ID);
  assert.match(row.href, /orderId=order-1/);
});

test("links a public order reply to its exact message, even when newer replies exist", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/orders?")) return json([{ id: "order-1", user_id: USER_ID }]);
    if (String(url).includes("/app_users?")) return json([{ public_id: "RL-123456" }]);
    if (String(url).includes("/admin_messages?")) {
      const query = new URL(url).searchParams;
      assert.equal(query.get("message_id"), "eq.message-2");
      return json([{ message_id: "message-2" }]);
    }
    return new Response(null, { status: 201 });
  });
  const result = await adapter.notifyPublicOrderReply("order-1", "message-2");
  assert.equal(result.ok, true);
  const insert = calls.find((call) => call.options.method === "POST");
  const row = JSON.parse(insert.options.body)[0];
  assert.equal(row.category, "support");
  assert.equal(row.dedupe_key, "order-public-reply:order-1:message-2");
  assert.match(row.href, /orderId=order-1/);
});

test("does not guess the latest order reply when an exact message ID is missing", async () => {
  let calls = 0;
  const adapter = makeAdapter(async () => { calls += 1; return json([]); });
  assert.deepEqual(await adapter.notifyPublicOrderReply("order-1"), { ok: false, error: "message_id_required" });
  assert.equal(calls, 0);
});

test("links a public support reply to the matching chat and stores its preview", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/support_conversations?")) return json([{ id: "chat-1", user_id: USER_ID, subject: "Вопрос" }]);
    if (String(url).includes("/app_users?")) return json([{ public_id: "RL-123456" }]);
    if (String(url).includes("/support_messages?")) return json([{ message: "Проверили, всё исправили." }]);
    return new Response(null, { status: 201 });
  });
  const result = await adapter.notifySupportReply("chat-1", "message-1");
  assert.equal(result.ok, true);
  const insert = calls.find((call) => call.options.method === "POST");
  const row = JSON.parse(insert.options.body)[0];
  assert.equal(row.category, "support");
  assert.equal(row.body_ru, "Проверили, всё исправили.");
  assert.equal(row.dedupe_key, "support-reply:chat-1:message-1");
  assert.match(row.href, /supportChatId=chat-1/);
});

test("lists only broadcast announcements for the admin dashboard", async () => {
  let requested = "";
  const adapter = makeAdapter(async (url) => {
    requested = String(url);
    return json([{
      id: NOTIFICATION_ID, category: "update", title_ru: "Обновление", body_ru: "Текст",
      title_en: "Update", body_en: "Text", href: "/news", created_at: "2026-12-18T10:00:00Z",
    }]);
  });
  const rows = await adapter.listAnnouncements(25);
  const query = new URL(requested).searchParams;
  assert.equal(query.get("user_id"), "is.null");
  assert.equal(query.get("limit"), "25");
  assert.equal(rows[0].titleRu, "Обновление");
  assert.equal(rows[0].href, "/news");
});
