import test from "node:test";
import assert from "node:assert/strict";
import { isValidCode, isValidGeneralText, isValidRconCommand, isValidSteamId, sanitizeHtml, validateInputMiddleware } from "./input-validation.js";

test("general text accepts the approved alphabet and punctuation", () => {
  assert.equal(isValidGeneralText("Причина: игрок нарушил правила!"), true);
  assert.equal(isValidGeneralText("Player_01 (test) + 1/2"), true);
  assert.equal(isValidGeneralText("text<script>"), false);
  assert.equal(isValidGeneralText("price $10"), false);
  for (const forbidden of ["<", ">", "{", "}", "$", "\`", "\\", '"', "'", "\u0001"]) {
    assert.equal(isValidGeneralText("safe" + forbidden + "text"), false);
  }
  assert.equal(isValidGeneralText("line\nbreak"), false);
  assert.equal(isValidGeneralText("line\nbreak", { multiline: true }), true);
});

test("code and SteamID profiles are strict", () => {
  assert.equal(isValidCode("RUSTY_10-AB"), true);
  assert.equal(isValidCode("RUSTY.10"), false);
  assert.equal(isValidSteamId("76561198000000000"), true);
  assert.equal(isValidSteamId("7656119800000000x"), false);
});

test("RCON commands reject control separators but preserve quotes and spaces", () => {
  assert.equal(isValidRconCommand('say "hello world"'), true);
  assert.equal(isValidRconCommand(""), false);
  assert.equal(isValidRconCommand("status; quit"), false);
  assert.equal(isValidRconCommand("say\nquit"), false);
  assert.equal(isValidRconCommand("say\u0000quit"), false);
});

test("HTML sanitizer removes executable tags and event attributes while retaining safe markup", () => {
  const html = sanitizeHtml('<p onclick="alert(1)">Hello <strong>Rust</strong><script>alert(1)</script><a href="javascript:alert(1)">bad</a><a href="https://example.com">safe</a></p>');
  assert.match(html, /<p>Hello <strong>Rust<\/strong>/);
  assert.doesNotMatch(html, /script|onclick|javascript:/i);
  assert.match(html, /href="https:\/\/example\.com"/);
});

test("middleware rejects invalid input and sanitizes HTML separately", () => {
  const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
  let nextCalled = false;
  const bad = response();
  validateInputMiddleware({ body: { reason: "bad <script>" }, query: {} }, bad, () => { nextCalled = true; });
  assert.equal(bad.statusCode, 400);
  assert.deepEqual(bad.body, { error: "invalid_input_characters" });
  assert.equal(nextCalled, false);
  const badQuery = response();
  validateInputMiddleware({ body: {}, query: { code: "BAD.CODE" } }, badQuery, () => { nextCalled = true; });
  assert.equal(badQuery.statusCode, 400);
  const badPage = response();
  validateInputMiddleware({ body: {}, query: { page: "2oops" } }, badPage, () => { nextCalled = true; });
  assert.equal(badPage.statusCode, 400);
  const badUrl = response();
  validateInputMiddleware({ body: { twitchUrl: "javascript:alert(1)" }, query: {} }, badUrl, () => { nextCalled = true; });
  assert.equal(badUrl.statusCode, 400);
  const badIp = response();
  validateInputMiddleware({ body: { ip: "not-an-ip" }, query: {} }, badIp, () => { nextCalled = true; });
  assert.equal(badIp.statusCode, 400);
  const good = response();
  const req = { body: { title: "Safe title", code: "", sections: [{ content: { html: '<h2 onclick="x()">Hello</h2><script>x()</script>' } }] }, query: { page: "2" } };
  validateInputMiddleware(req, good, () => { nextCalled = true; });
  assert.equal(good.statusCode, 200);
  assert.equal(req.body.sections[0].content.html, "<h2>Hello</h2>");
  assert.equal(nextCalled, true);
  const statsResponse = response();
  validateInputMiddleware({ path: "/internal/rust-stats/event", body: { displayName: "Игрок 🎮", players: [{ displayName: "Другой 🎮" }] }, query: {} }, statsResponse, () => { nextCalled = true; });
  assert.equal(statsResponse.statusCode, 200);
});
