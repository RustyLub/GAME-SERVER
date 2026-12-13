const servers = [
  { id: "eu-medium", slug: "eu-medium", name: "Rusty.Lub EU Medium", host: "202.36.95.233", port: 26536, address: "202.36.95.233:26536", maxPlayers: 200, region: "Europe", map: "Procedural", rates: "Vanilla x1", teamLimit: 12, wipe: "Twice a month", statusAvailable: true, battlemetricsId: "42683617" },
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
  wipe: { timezone: "Europe/Moscow", dayOfMonth: [7, 24] as const, hour: 22 },
} as const;

export type WipeKind = "global" | "map";

export function getNextWipe(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: SITE_CONFIG.wipe.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  const year = part("year");
  const month = part("month");
  const day = part("day");
  const candidates = [0, 1].flatMap((offset) => {
    const firstOfMonth = new Date(Date.UTC(year, month - 1 + offset, 1));
    const targetMonth = firstOfMonth.getUTCMonth() + 1;
    return SITE_CONFIG.wipe.dayOfMonth.map((date) => ({
      date: new Date(Date.UTC(firstOfMonth.getUTCFullYear(), targetMonth - 1, date)),
      hour: SITE_CONFIG.wipe.hour,
      kind: date === 7 ? "global" as const : "map" as const,
    }));
  });
  const next = candidates.find((wipe) => {
    const wipeUtc = wipe.date.getTime() + (wipe.hour - 3) * 3_600_000;
    const todayUtc = Date.UTC(year, month - 1, day);
    return wipe.date.getTime() > todayUtc || (wipe.date.getTime() === todayUtc && now.getTime() < wipeUtc);
  })!;
  return { ...next, timezone: SITE_CONFIG.wipe.timezone };
}

export function formatNextWipe(locale: "ru-RU" | "en-GB" = "ru-RU") {
  const wipe = getNextWipe();
  return {
    date: new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(wipe.date),
    time: String(wipe.hour).padStart(2, "0") + ":00 MSK",
    kind: wipe.kind,
  };
}
