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
