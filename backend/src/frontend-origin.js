export function parseFrontendOrigins(primaryOrigin, configuredOrigins = "") {
  const candidates = [
    primaryOrigin,
    ...String(configuredOrigins || "").split(";").map((value) => value.trim()).filter(Boolean),
  ];
  const origins = candidates.map((value) => {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
        parsed.pathname !== "/" || parsed.search || parsed.hash || parsed.origin !== value) {
      throw new Error("Frontend origins must be HTTPS origins without paths, queries or credentials.");
    }
    return parsed.origin;
  });
  return [...new Set(origins)];
}

export function resolveFrontendOrigin(origin, allowedOrigins) {
  return typeof origin === "string" && allowedOrigins.includes(origin) ? origin : null;
}


// Discord linking starts as a top-level form navigation, not an XHR request.
// Some privacy-focused browsers omit Origin on navigations; use a trusted
// Referer when available, otherwise the configured canonical frontend.
export function resolveDiscordFrontendOrigin(req, allowedOrigins, fallbackOrigin) {
  const origin = req?.headers?.origin;
  if (typeof origin === "string" && origin && origin !== "null") {
    return resolveFrontendOrigin(origin, allowedOrigins);
  }

  const referer = req?.headers?.referer;
  if (typeof referer === "string" && referer) {
    try {
      return resolveFrontendOrigin(new URL(referer).origin, allowedOrigins);
    } catch {
      return null;
    }
  }

  return resolveFrontendOrigin(fallbackOrigin, allowedOrigins);
}
