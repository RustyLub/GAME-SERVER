import { isIP } from "node:net";
const GENERAL_TEXT = /^[A-Za-zА-Яа-яЁё0-9 .,!?_:;()@#№+=/-]*$/u;
const MULTILINE_TEXT = /^[-A-Za-zА-Яа-яЁё0-9 .,!?_:;()@#№+=/\n]*$/u;
const CODE = /^[a-zA-Z0-9_-]+$/;
const STEAM_ID = /^\d{17}$/;
const RCON_COMMAND = /^[^\u0000\r\n;]*$/;

const GENERAL_FIELDS = new Set(["name","title","description","reason","nickname","displayName","note","message","subject","reply","response","label","buttonText","eyebrow","text","search","q","query","comment","adminNote","publicReply","internalNote","reporterName","targetName","playerName","siteName","customDisplayName","ru","en","discordUsername","firstName","lastName","username","keywords","ogTitle","ogDescription","maintenanceMessage","titleRu","titleEn","taglineRu","taglineEn","body","bodyRu","bodyEn","from","to","value"]);
const MULTILINE_FIELDS = new Set(["description","reason","message","reply","response","text","adminNote","publicReply","internalNote","comment","maintenanceMessage","body","bodyRu","bodyEn","taglineRu","taglineEn","from","to"]);
const CODE_FIELDS = new Set(["code","promoCode"]);
const STEAM_FIELDS = new Set(["steamId","steamId64","steamID64","steam_id64","reporterSteamId","targetSteamId","playerSteamId","playerId","victimId"]);
const URL_FIELDS = new Set(["url","image","buttonUrl","avatarUrl","ogImage","favicon","twitchUrl","guildInvite"]);
const EMAIL_FIELDS = new Set(["email"]);
const PHONE_FIELDS = new Set(["phoneNumber"]);
const DOMAIN_FIELDS = new Set(["domain"]);
const SLUG_FIELDS = new Set(["slug"]);
const INTEGER_FIELDS = new Set(["limit","page","offset","after","durationSeconds","days","maxUses","usedCount","amount","seconds","statusCode","count","timestamp"]);
const ENUM_FIELDS = new Set(["status","type","kind","role","direction","order","sort","language","category","reportType"]);
const IDENTIFIER_FIELDS = new Set(["id","uid","pageId","versionId","siteId","wipeId","publicId","discordId","avatar","eventId","requestId","orderId","targetId","actor"]);
const CURSOR_FIELDS = new Set(["cursor"]);
const DATE_FIELDS = new Set(["date","expiresAt"]);
const PATH_FIELDS = new Set(["path"]);
const ALLOWED_TAGS = new Set(["a","article","b","blockquote","br","caption","code","dd","div","dl","dt","em","figcaption","figure","footer","h1","h2","h3","h4","h5","h6","header","hr","i","img","li","main","ol","p","pre","section","small","span","strong","sub","sup","table","tbody","td","th","thead","tr","u","ul"]);
const VOID_TAGS = new Set(["br","hr","img"]);
const DROP_CONTENT_TAGS = /<(script|style|iframe|object|embed|form|input|button|svg|math|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

function safeHtmlUrl(value, image = false) {
  const url = String(value || "").trim();
  if (!url || /[\u0000-\u0020"'<>]/.test(url)) return "";
  if (/^https:\/\//i.test(url)) return url;
  if (!image && /^(mailto:|tel:)/i.test(url)) return url;
  return url.startsWith("/") && !url.startsWith("//") ? url : "";
}

export function sanitizeHtml(value) {
  if (typeof value !== "string") return "";
  let html = value.replace(/<!--[\s\S]*?-->/g, "").replace(DROP_CONTENT_TAGS, "");
  html = html.replace(/<\/?([a-z][a-z0-9-]*)\b([^>]*)>/gi, (whole, rawTag, rawAttributes) => {
    const tag = String(rawTag).toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return "";
    const closing = /^<\//.test(whole);
    if (closing) return VOID_TAGS.has(tag) ? "" : "</" + tag + ">";
    const attributes = [];
    const attributePattern = /([a-zA-Z_:][a-zA-Z0-9:._-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g;
    let match;
    while ((match = attributePattern.exec(String(rawAttributes)))) {
      const key = match[1].toLowerCase();
      const raw = match[2] ?? match[3] ?? match[4] ?? "";
      if (key === "class" || key === "id" || key === "title" || key === "alt") {
        if (!/[\u0000-\u001f\u007f"'<>]/.test(raw)) attributes.push(key + '="' + raw.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"');
      } else if (tag === "a" && key === "href") {
        const url = safeHtmlUrl(raw);
        if (url) attributes.push('href="' + url.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"');
      } else if (tag === "img" && key === "src") {
        const url = safeHtmlUrl(raw, true);
        if (url) attributes.push('src="' + url.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"');
      } else if ((tag === "td" || tag === "th") && (key === "colspan" || key === "rowspan") && /^\d{1,2}$/.test(raw)) {
        attributes.push(key + '="' + raw + '"');
      }
    }
    if (tag === "a" && attributes.some((item) => item.startsWith("href="))) attributes.push('rel="noopener noreferrer"');
    return "<" + tag + (attributes.length ? " " + attributes.join(" ") : "") + ">";
  });
  return html;
}

function isSafeUrl(value) {
  if (!value) return true;
  if (/[\u0000-\u0020\x22\x27<>]/.test(value)) return false;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  try { const parsed = new URL(value); return parsed.protocol === "https:" && !parsed.username && !parsed.password; }
  catch { return false; }
}

function validateValue(key, value) {
  if (typeof value !== "string") return true;
  if (key === "html") return true;
  if (key === "ip") return value === "" || isIP(value) > 0;
  if (URL_FIELDS.has(key)) return isSafeUrl(value);
  if (EMAIL_FIELDS.has(key)) return value === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  if (PHONE_FIELDS.has(key)) return value === "" || /^\+?[0-9 ()-]{5,24}$/.test(value);
  if (DOMAIN_FIELDS.has(key)) return value === "" || value.toLowerCase() === "localhost" || isIP(value) > 0 || /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(value);
  if (SLUG_FIELDS.has(key)) return !value.includes("..") && !value.includes("//") && /^\/?[A-Za-z0-9/_-]*$/.test(value);
  if (INTEGER_FIELDS.has(key)) return value === "" || /^\d{1,12}$/.test(value);
  if (ENUM_FIELDS.has(key)) return value === "" || /^[A-Za-z0-9_-]{1,64}$/.test(value);
  if (IDENTIFIER_FIELDS.has(key)) return value === "" || /^[A-Za-z0-9_-]{1,128}$/.test(value);
  if (CURSOR_FIELDS.has(key)) return value === "" || /^[A-Za-z0-9_+\/=-]{1,2048}$/.test(value);
  if (DATE_FIELDS.has(key)) return value === "" || /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value);
  if (PATH_FIELDS.has(key)) return value === "" || /^[A-Za-z0-9_./?=&%:+-]{1,2048}$/.test(value);
  if (CODE_FIELDS.has(key)) return value === "" || (value.length <= 64 && CODE.test(value));
  if (STEAM_FIELDS.has(key)) return STEAM_ID.test(value);
  if (key === "command" || key === "rconCommand") return value.length > 0 && value.length <= 500 && RCON_COMMAND.test(value);
  if (GENERAL_FIELDS.has(key)) return value.length <= 5000 && (MULTILINE_FIELDS.has(key) ? MULTILINE_TEXT.test(value) : GENERAL_TEXT.test(value));
  return true;
}

function inspect(value, mutateHtml, skippedFields = null) {
  if (Array.isArray(value)) return value.every((item) => inspect(item, mutateHtml, skippedFields));
  if (!value || typeof value !== "object") return true;
  for (const [key, child] of Object.entries(value)) {
    if (skippedFields?.has(key) && typeof child === "string") continue;
    if (key === "html") {
      if (!mutateHtml) return false;
      if (typeof child === "string") value[key] = sanitizeHtml(child);
      else if (child != null) return false;
      continue;
    }
    if (!validateValue(key, child)) return false;
    if (child && typeof child === "object" && !inspect(child, mutateHtml, skippedFields)) return false;
  }
  return true;
}

export function isValidGeneralText(value, { multiline = false } = {}) {
  return typeof value === "string" && (multiline ? MULTILINE_TEXT : GENERAL_TEXT).test(value);
}
export function isValidCode(value) { return typeof value === "string" && CODE.test(value); }
export function isValidSteamId(value) { return typeof value === "string" && STEAM_ID.test(value); }
export function isValidRconCommand(value) { return typeof value === "string" && value.length > 0 && value.length <= 500 && RCON_COMMAND.test(value); }

export function validateInputMiddleware(req, res, next) {
  const trustedStatsFields = req.path === "/internal/rust-stats/event" ? new Set(["displayName", "victimName", "label"]) : null;
  if (!inspect(req.body, true, trustedStatsFields) || !inspect(req.query, false, trustedStatsFields)) return res.status(400).json({ error: "invalid_input_characters" });
  return next();
}
