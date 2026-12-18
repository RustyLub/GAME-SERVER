import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("./check-public-config.mjs", import.meta.url));
const baseEnv = {
  ...process.env,
  VITE_FIREBASE_API_KEY: "",
  VITE_FIREBASE_AUTH_DOMAIN: "",
  VITE_FIREBASE_PROJECT_ID: "",
  VITE_FIREBASE_STORAGE_BUCKET: "",
  VITE_FIREBASE_MESSAGING_SENDER_ID: "",
  VITE_FIREBASE_APP_ID: "",
  VITE_API_BASE_URL: "",
};

function run(env) {
  return spawnSync(process.execPath, [script], { encoding: "utf8", env: { ...baseEnv, ...env } });
}

test("uses the existing Firebase defaults while keeping the API disabled until its proxy is live", () => {
  const result = run({});
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Firebase configuration is valid/);
  assert.match(result.stdout, /Backend API remains disabled/);
});

test("accepts a valid HTTPS backend origin", () => {
  const result = run({ VITE_API_BASE_URL: "https://auth.rusty-lub.online" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /backend origin are structurally valid/);
});

test("rejects an insecure or path-qualified backend URL", () => {
  const insecure = run({ VITE_API_BASE_URL: "http://auth.rusty-lub.online" });
  assert.notEqual(insecure.status, 0);
  const path = run({ VITE_API_BASE_URL: "https://auth.rusty-lub.online/api" });
  assert.notEqual(path.status, 0);
});

test("rejects an invalid Firebase project ID override", () => {
  const result = run({ VITE_FIREBASE_PROJECT_ID: "invalid project id" });
  assert.notEqual(result.status, 0);
});

test("support chat composer overrides the global light form theme", () => {
  const css = readFileSync(new URL("../src/redesign.css", import.meta.url), "utf8");
  const lightRule = css.lastIndexOf("input,textarea,select");
  const widgetOverride = css.indexOf(".rl-support-widget .rl-support-compose textarea", lightRule);
  assert.ok(widgetOverride > lightRule, "support composer override must follow the global form rule");
  const textareaRule = css.slice(widgetOverride, css.indexOf("}", widgetOverride));
  assert.match(textareaRule, /background:#0e0d0c !important/);
  assert.match(textareaRule, /color:#f0ece6 !important/);
  const placeholderStart = css.indexOf(".rl-support-widget .rl-support-compose textarea::placeholder", widgetOverride);
  assert.ok(placeholderStart > widgetOverride, "support placeholder override must exist");
  const placeholderRule = css.slice(placeholderStart, css.indexOf("}", placeholderStart));
  assert.match(placeholderRule, /color:#817970 !important/);
});
