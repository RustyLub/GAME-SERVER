const servers = [
  { id: "eu-medium", slug: "eu-medium", name: "Rusty.Lub EU Medium", host: "202.36.95.233", port: 26536, address: "202.36.95.233:26536", maxPlayers: 200, region: "Europe", map: "Procedural", rates: "Vanilla x1", teamLimit: 12, wipe: "Twice a month", statusAvailable: true, battlemetricsId: "54724752" },
] as const;

export const NOINDEX_ROUTES = [
  "/account", "/link", "/leaderboards", "/store",
  "/en/account", "/en/link", "/en/leaderboards", "/en/store",
] as const;

export function isNoindexRoute(path: string): boolean {
  return (NOINDEX_ROUTES as readonly string[]).includes(path);
}

// Shown on the site; the backend charges VIP_PRICE_RUB, which must be set to the same value.
export const VIP_PRICE_RUB = 180;

export const SITE_CONFIG = {
  servers,
  server: servers[0],
  wipe: { timezone: "Europe/Moscow", mapWipeAfterDays: 14, hour: 22 },
} as const;

export type WipeKind = "global" | "map";

// Global wipe: first Thursday of the month, together with the game update. Map wipe: two weeks later (third Thursday).
function firstThursday(year: number, monthIndex: number) {
  const weekday = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  return new Date(Date.UTC(year, monthIndex, 1 + (4 - weekday + 7) % 7));
}

export function getUpcomingWipes(count: number, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: SITE_CONFIG.wipe.timezone, year: "numeric", month: "2-digit" }).formatToParts(now);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  const { hour, mapWipeAfterDays, timezone } = SITE_CONFIG.wipe;
  return Array.from({ length: Math.ceil(count / 2) + 2 }, (_, offset) => {
    const month = part("month") - 1 + offset;
    return [
      { date: firstThursday(part("year"), month), hour, kind: "global" as WipeKind, timezone },
      { date: new Date(firstThursday(part("year"), month).getTime() + mapWipeAfterDays * 86_400_000), hour, kind: "map" as WipeKind, timezone },
    ];
  }).flat()
    // Moscow is UTC+3 all year.
    .filter((wipe) => wipe.date.getTime() + (wipe.hour - 3) * 3_600_000 > now.getTime())
    .slice(0, count);
}

export function getNextWipe(now = new Date()) {
  return getUpcomingWipes(1, now)[0];
}

export function formatNextWipe(locale: "ru-RU" | "en-GB" = "ru-RU") {
  const wipe = getNextWipe();
  return {
    date: new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(wipe.date),
    time: String(wipe.hour).padStart(2, "0") + ":00 MSK",
    kind: wipe.kind,
  };
}
