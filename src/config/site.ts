const servers = [
  { id: "yellow-medium", slug: "yellow-medium", name: "Rusty.Lub Yellow Medium", host: "202.36.95.125", port: 26227, address: "202.36.95.125:26227", maxPlayers: 200, region: "Europe", map: "Procedural", rates: "Vanilla x1", teamLimit: 12, wipe: "Twice a month", statusAvailable: true },
] as const;

export const NOINDEX_ROUTES = [
  "/account", "/link", "/leaderboards", "/store",
  "/en/account", "/en/link", "/en/leaderboards", "/en/store",
] as const;

export function isNoindexRoute(path: string): boolean {
  return (NOINDEX_ROUTES as readonly string[]).includes(path);
}

export const SITE_CONFIG = {
  servers,
  server: servers[0],
  wipe: { timezone: "Europe/Moscow", summerMonths: [4, 5, 6, 7, 8, 9, 10], summerHour: 21, winterHour: 22, weekday: 4, weeks: [1, 3] },
} as const;

export function getNextWipe(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: SITE_CONFIG.wipe.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  const year = part("year");
  const month = part("month");
  const { weekday, weeks, summerMonths, summerHour, winterHour } = SITE_CONFIG.wipe;
  // Wipes of this month and the next one; the first that is still ahead wins.
  const upcoming = [0, 1].flatMap((offset) => {
    const firstOfMonth = new Date(Date.UTC(year, month - 1 + offset, 1));
    const targetMonth = firstOfMonth.getUTCMonth() + 1;
    const firstDay = 1 + ((weekday - firstOfMonth.getUTCDay() + 7) % 7);
    const hour = (summerMonths as readonly number[]).includes(targetMonth) ? summerHour : winterHour;
    return weeks.map((week) => ({ date: new Date(Date.UTC(firstOfMonth.getUTCFullYear(), targetMonth - 1, firstDay + (week - 1) * 7)), hour }));
  });
  const next = upcoming.find((wipe) => now.getTime() < wipe.date.getTime() + (wipe.hour - 3) * 3_600_000)!;
  return { ...next, timezone: SITE_CONFIG.wipe.timezone };
}

export function formatNextWipe(locale: "ru-RU" | "en-GB" = "ru-RU") {
  const wipe = getNextWipe();
  return {
    date: new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(wipe.date),
    time: String(wipe.hour).padStart(2, "0") + ":00 MSK",
  };
}
