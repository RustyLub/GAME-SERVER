import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseSupportChatsAdapter } from "./supabase-support-chats.js";

function response(rows = [], status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(rows),
  };
}

test("customer message reads explicitly exclude internal notes", async () => {
  const calls = [];
  const adapter = createSupabaseSupportChatsAdapter({
    projectUrl: "https://example.supabase.co",
    secretKey: "test-service-key",
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return response([]);
    },
  });

  await adapter.getMessages("conversation-1");
  await adapter.getMessages("conversation-1", { includeInternal: true });

  const customerQuery = new URL(calls[0].url).searchParams;
  const adminQuery = new URL(calls[1].url).searchParams;
  assert.equal(customerQuery.get("internal_only"), "eq.false");
  assert.equal(adminQuery.has("internal_only"), false);
});

test("internal notes are stored as private messages and update the conversation timestamp", async () => {
  const calls = [];
  const messageRow = { id: "message-1", created_at: "2026-12-18T12:00:00.000Z" };
  const adapter = createSupabaseSupportChatsAdapter({
    projectUrl: "https://example.supabase.co",
    secretKey: "test-service-key",
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).includes("/support_messages") && options.method === "POST") return response([messageRow], 201);
      return response([], 204);
    },
  });

  const result = await adapter.sendMessage({
    conversationId: "conversation-1",
    role: "admin",
    message: "Internal note",
    internalOnly: true,
  });

  assert.equal(result.id, "message-1");
  const inserted = JSON.parse(calls[0].options.body)[0];
  assert.equal(inserted.internal_only, true);
  assert.equal(inserted.sender_role, "admin");
  assert.equal(calls[1].options.method, "PATCH");
  const patch = JSON.parse(calls[1].options.body);
  assert.equal(patch.last_message_at, messageRow.created_at);
});

test("new user conversations store the first message against the created conversation", async () => {
  const calls = [];
  const adapter = createSupabaseSupportChatsAdapter({
    projectUrl: "https://example.supabase.co",
    secretKey: "test-service-key",
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).includes("/support_conversations") && options.method === "POST") return response([{ id: "conversation-1" }], 201);
      if (String(url).includes("/support_messages") && options.method === "POST") return response([{ id: "message-1", created_at: "2026-12-18T12:00:00.000Z" }], 201);
      return response([], 204);
    },
  });

  const result = await adapter.createUserConversation({
    userId: "user-1",
    subject: "Login problem",
    message: "I cannot sign in",
  });

  assert.equal(result.ok, true);
  assert.equal(result.conversationId, "conversation-1");
  assert.equal(calls.length, 3);
  const conversation = JSON.parse(calls[0].options.body)[0];
  const message = JSON.parse(calls[1].options.body)[0];
  assert.equal(conversation.conversation_type, "user");
  assert.equal(conversation.user_id, "user-1");
  assert.equal(message.conversation_id, "conversation-1");
  assert.equal(message.sender_role, "customer");
  assert.equal(message.internal_only, false);
});

test("limits admin support previews and includes customer summary", async () => {
  const calls = [];
  const adapter = createSupabaseSupportChatsAdapter({
    projectUrl: "https://example.supabase.co",
    secretKey: "test-service-key",
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).includes("/support_conversations")) {
        return response([{ id: "chat-1", user_id: "user-1", subject: "Need help", status: "open" }]);
      }
      return response([{ id: "user-1", display_name: "Player", steam_id64: "76561198000000001" }]);
    },
  });

  const rows = await adapter.listAdminConversations("user", "open", 5);
  const query = new URL(calls[0].url).searchParams;
  assert.equal(query.get("limit"), "5");
  assert.equal(query.get("status"), "eq.open");
  assert.equal(rows[0].customer.display_name, "Player");
});

test("user conversation reads are scoped to the authenticated user and chat type", async () => {
  const calls = [];
  const adapter = createSupabaseSupportChatsAdapter({
    projectUrl: "https://example.supabase.co",
    secretKey: "test-service-key",
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return response([]);
    },
  });

  await adapter.listUserConversations("user-a", "user");
  await adapter.getConversation("conversation-a", "user-a");

  const listQuery = new URL(calls[0].url).searchParams;
  const detailQuery = new URL(calls[1].url).searchParams;
  assert.equal(listQuery.get("user_id"), "eq.user-a");
  assert.equal(listQuery.get("conversation_type"), "eq.user");
  assert.equal(detailQuery.get("id"), "eq.conversation-a");
  assert.equal(detailQuery.get("user_id"), "eq.user-a");
});
