import test from "node:test";
import assert from "node:assert/strict";
import {
  isValidCode, isValidGeneralText, isValidRconCommand, isValidSteamId,
  sanitizeHtml, validateInputMiddleware,
} from "./input-validation.js";

test("general text accepts Russian and English text with the approved punctuation", () => {
  assert.equal(isValidGeneralText("Причина: игрок нарушил правила!"), true);
  assert.equal(isValidGeneralText("Player_01 (test) + 1/2"), true);
  assert.equal(isValidGeneralText("text<script>"), false);
  assert.equal(isValidGeneralText("price $10"), false);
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
  assert.equal(isValidRconCommand("status; quit"), false);
  assert.equal(isValidRconCommand("say\\nquit"), false);
  assert.equal(isValidRconCommand("say\\u0000quit"), false);
});

test("HTML sanitizer removes executable tags and event attributes while retaining safe markup", () => {
  const html = sanitizeHtml('<p onclick="alert(1)">Hello <strong>Rust</strong><script>alert(1)</script><a href="javascript:alert(1)">bad</a><a href="https://example.com">safe</a></p>');
  assert.match(html, /<p>Hello <strong>Rust<\\/strong>/);
  assert.doesNotMatch(html, /script|onclick|javascript:/i);
  assert.match(html, /href="https:\\/\\/example\\.com"/);
});

test("middleware rejects invalid body and query text and sanitizes HTML separately", () => {
  const makeResponse = () => ({
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });
  let nextCalled = false;
  const badResponse = makeResponse();
  validateInputMiddleware({ body: { reason: "bad <script>" }, query: {} }, badResponse, () => { nextCalled = true; });
  assert.equal(badResponse.statusCode, 400);
  assert.deepEqual(badResponse.body, { error: "invalid_input_characters" });
  assert.equal(nextCalled, false);

  const goodResponse = makeResponse();
  const request = { body: { title: "Safe title", sections: [{ content: { html: '<h2 onclick="x()">Hello</h2><script>x()</script>' } }] }, query: { page: "2" } };
  validateInputMiddleware(request, goodResponse, () => { nextCalled = true; });
  assert.equal(goodResponse.statusCode, 200);
  assert.equal(request.body.sections[0].content.html, "<h2>Hello</h2>");
  assert.equal(nextCalled, true);
});
