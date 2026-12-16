import test from "node:test";
import assert from "node:assert/strict";
import { createWebRconClient } from "./web-rcon-client.js";

class FakeSocket extends EventTarget {
  static instances = [];
  constructor(url) { super(); this.url = url; this.sent = []; FakeSocket.instances.push(this); queueMicrotask(() => this.dispatchEvent(new Event("open"))); }
  send(payload) { this.sent.push(JSON.parse(payload)); }
  reply(Identifier, Message) { const e = new Event("message"); Object.defineProperty(e, "data", { value: JSON.stringify({ Identifier, Message }) }); this.dispatchEvent(e); }
  close() { this.dispatchEvent(new Event("close")); }
}
const make = (extra = {}) => { FakeSocket.instances = []; return createWebRconClient({ getUrl: () => "ws://host:1/p%40ss", getWebSocket: () => FakeSocket, reconnectBaseMs: 5, ...extra }); };
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

test("parallel commands share one socket and get their own answers", async () => {
  const client = make();
  const a = client.send("status"); const b = client.send("playerlist"); const c = client.send("banlistex");
  await tick();
  assert.equal(FakeSocket.instances.length, 1);
  const socket = FakeSocket.instances[0];
  assert.equal(socket.sent.length, 3);
  assert.equal(new Set(socket.sent.map((m) => m.Identifier)).size, 3);
  socket.reply(socket.sent[2].Identifier, "bans"); socket.reply(socket.sent[0].Identifier, "st"); socket.reply(socket.sent[1].Identifier, "pl");
  assert.deepEqual(await Promise.all([a, b, c]), ["st", "pl", "bans"]);
  assert.equal(await (async () => { const next = client.send("env.time"); await tick(); socket.reply(socket.sent[3].Identifier, "t"); return next; })(), "t");
  assert.equal(FakeSocket.instances.length, 1);
  client.close();
});

test("the connection is re-established after it drops, pending commands fail", async () => {
  const client = make();
  const first = client.send("status");
  await tick();
  FakeSocket.instances[0].close();
  await assert.rejects(first, /closed before a response/);
  await tick(); await tick();
  assert.equal(FakeSocket.instances.length, 2);
  assert.equal(client.connected, true);
  client.close();
});

test("a command that gets no answer times out without dropping the connection", async () => {
  const client = make();
  await assert.rejects(client.send("status", 30), /timed out/);
  assert.equal(client.connected, true);
  assert.equal(FakeSocket.instances.length, 1);
  client.close();
});

test("broadcast console messages go to subscribers", async () => {
  const client = make();
  const seen = [];
  client.subscribe((event) => seen.push(event));
  await client.start();
  FakeSocket.instances[0].reply(0, "player joined");
  assert.deepEqual(seen.map((e) => e.type), ["open", "message"]);
  client.close();
});
