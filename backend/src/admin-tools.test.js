import test from "node:test";
import assert from "node:assert/strict";
import { generatePublicId, isPublicId, parseOwnerIds, clientIp, validatePromoInput, promoPrice, promoProblem, sanitizeSiteContent, createRateLimiter, cleanReason } from "./admin-tools.js";

test("public ids are 32 characters with 8 digits and 24 letters", () => {
  const seen = new Set();
  for (let index = 0; index < 500; index += 1) {
    const id = generatePublicId();
    assert.ok(isPublicId(id), id);
    assert.equal(id.replace(/\d/g, "").length, 24);
    seen.add(id);
  }
  assert.equal(seen.size, 500);
});

test("digits are scattered, not always in the same place", () => {
  const positions = new Set();
  for (let index = 0; index < 100; index += 1) generatePublicId().split("").forEach((char, place) => /\d/.test(char) && positions.add(place));
  assert.ok(positions.size > 25);
});

test("owner ids accept only 17-digit SteamIDs", () => {
  assert.deepEqual([...parseOwnerIds("76561198000000000, abc;76561198000000001 123")], ["76561198000000000", "76561198000000001"]);
});

test("client ip prefers proxy headers and rejects junk", () => {
  assert.equal(clientIp({ headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" }, socket: {} }), "203.0.113.7");
  assert.equal(clientIp({ headers: { "x-forwarded-for": "not-an-ip" }, socket: { remoteAddress: "::ffff:198.51.100.2" } }), "198.51.100.2");
});

test("promo input is validated", () => {
  const ok = validatePromoInput({ code: "winter-20", type: "percent", value: 20, maxUses: 50 });
  assert.equal(ok.code, "WINTER-20");
  assert.equal(validatePromoInput({ type: "percent", value: 100, maxUses: 5 }).error, "invalid_value");
  assert.equal(validatePromoInput({ type: "fixed_price", value: 0, maxUses: 5 }).error, "invalid_value");
  assert.equal(validatePromoInput({ type: "fixed_price", value: 50, maxUses: 0 }).error, "invalid_max_uses");
  assert.equal(validatePromoInput({ type: "percent", value: 10, maxUses: 1, expiresAt: "2001-01-01" }).error, "invalid_expiry");
  assert.match(validatePromoInput({ type: "percent", value: 10, maxUses: 1 }).code, /^[A-Z2-9]{8}$/);
  assert.equal(validatePromoInput({ code: "a b", type: "percent", value: 10, maxUses: 1 }).error, "invalid_code");
});

test("promo prices stay whole and at least one rouble", () => {
  assert.equal(promoPrice(180, { type: "percent", value: 25 }), 135);
  assert.equal(promoPrice(180, { type: "percent", value: 99 }), 2);
  assert.equal(promoPrice(180, { type: "fixed_price", value: 90 }), 90);
  assert.equal(promoPrice(180, { type: "fixed_price", value: 500 }), 500);
  assert.equal(promoPrice(1, { type: "fixed_price", value: 10 }), 10);
});

test("promo problems are reported", () => {
  const future = { toMillis: () => Date.now() + 1000 };
  const past = { toMillis: () => Date.now() - 1000 };
  assert.equal(promoProblem(null), "promo_not_found");
  assert.equal(promoProblem({ active: false, maxUses: 5 }), "promo_inactive");
  assert.equal(promoProblem({ active: true, maxUses: 5, usedCount: 5 }), "promo_used_up");
  assert.equal(promoProblem({ active: true, maxUses: 5, usedCount: 1, expiresAt: past }), "promo_expired");
  assert.equal(promoProblem({ active: true, maxUses: 5, usedCount: 1, expiresAt: future }), null);
});

test("site content is cleaned and unsafe links are dropped", () => {
  const clean = sanitizeSiteContent({
    banner: { enabled: true, ru: " Привет ", url: "javascript:alert(1)" },
    news: [{ titleRu: "Вайп", bodyRu: "Текст", date: "bad" }, {}],
  }, Date.UTC(2026, 11, 15));
  assert.equal(clean.banner.url, "");
  assert.equal(clean.banner.ru, "Привет");
  assert.equal(clean.news.length, 1);
  assert.equal(clean.news[0].date, "2026-12-15");
  assert.equal(sanitizeSiteContent({ banner: { url: "/store" } }).banner.url, "/store");
  assert.equal(sanitizeSiteContent({ banner: { url: "//evil.example" } }).banner.url, "");
});

test("rate limiter blocks after the limit", () => {
  const allow = createRateLimiter({ windowMs: 1000, max: 2 });
  assert.deepEqual([allow("a"), allow("a"), allow("a"), allow("b")], [true, true, false, true]);
});

test("ban reasons cannot break out of an RCON command", () => {
  assert.equal(cleanReason('cheat" ; quit \n'), "cheat ; quit");
});
