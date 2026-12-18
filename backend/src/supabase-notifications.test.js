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
    return json([{ id: NOTIFICATION_ID, category: "news", title_ru: "Новость", body_ru: "", title_en: "News", body_en: "", href: "/community", created_at: "2026-12-18T10:00:00Z" }]);
  });
  const result = await adapter.listForUser(USER_ID);
  assert.equal(result.notifications.length, 1);
  assert.equal(result.notifications[0].read, true);
  assert.equal(result.unreadCount, 0);
  assert.match(calls[0], /user_id/);
});

test("marks only an available personal or broadcast notification as read", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (options.method === "POST") return new Response(null, { status: 201 });
    return json([{ id: NOTIFICATION_ID }]);
  });
  assert.equal(await adapter.markRead(USER_ID, NOTIFICATION_ID), true);
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /or=/);
  assert.equal(calls[1].options.method, "POST");
  assert.match(calls[1].url, /notification_reads/);
});

test("does not mark an unrelated notification as read", async () => {
  let calls = 0;
  const adapter = makeAdapter(async () => { calls += 1; return json([]); });
  assert.equal(await adapter.markRead(USER_ID, NOTIFICATION_ID), false);
  assert.equal(calls, 1);
});
