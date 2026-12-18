import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseClansAdapter } from "./supabase-clans.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const CLAN_ID = "22222222-2222-4222-8222-222222222222";
const json = (value) => new Response(JSON.stringify(value), { status: 200 });
const makeAdapter = (fetchImpl) => createSupabaseClansAdapter({
  projectUrl: "https://project.supabase.co",
  secretKey: "placeholder",
  fetchImpl,
});

test("allows a member to leave their clan without removing another member", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (options.method === "DELETE") return json([{ clan_id: CLAN_ID, user_id: USER_ID }]);
    return json([{ clan_id: CLAN_ID, user_id: USER_ID, role: "member" }]);
  });

  await adapter.leaveClan(USER_ID, CLAN_ID);

  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.method, "DELETE");
  assert.match(calls[1].url, /role=neq\.owner/);
  assert.equal(calls[1].options.headers.Prefer, "return=representation");
});

test("prevents the clan owner from leaving before transferring ownership", async () => {
  const calls = [];
  const adapter = makeAdapter(async (url, options) => {
    calls.push({ url: String(url), options });
    if (options.method === "DELETE") return json([]);
    return json([{ clan_id: CLAN_ID, user_id: USER_ID, role: "owner" }]);
  });

  await assert.rejects(adapter.leaveClan(USER_ID, CLAN_ID), /clan_owner_transfer_required/);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].options.method, "DELETE");
});

test("rejects leaving a clan the user does not belong to", async () => {
  let calls = 0;
  const adapter = makeAdapter(async () => { calls += 1; return json([]); });

  await assert.rejects(adapter.leaveClan(USER_ID, CLAN_ID), /clan_member_not_found/);
  assert.equal(calls, 1);
});
