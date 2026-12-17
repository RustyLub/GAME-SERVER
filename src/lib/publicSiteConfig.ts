import { useEffect, useState } from "react";
import { apiBase } from "./api";

export type PublicSiteConfig = {
  site?: { id: string; domain: string; name: string };
  settings?: { seo?: { title?: string; description?: string; keywords?: string; ogTitle?: string; ogDescription?: string; ogImage?: string; favicon?: string }; maintenanceMode?: boolean; maintenanceMessage?: string; public?: Record<string, string | number> };
  seo?: { title?: string; description?: string; keywords?: string; ogTitle?: string; ogDescription?: string; ogImage?: string; favicon?: string };
  contacts?: { email?: string; discord?: string; telegram?: string };
  server?: { logoUrl?: string; serverName?: string; serverAddress?: string; serverHost?: string; serverPort?: number; serverMode?: string; teamLimit?: number; maxPlayers?: number; region?: string; map?: string; battleMetricsUrl?: string; rustMapsUrl?: string };
  wipeSchedule?: { timezone?: string; globalRule?: string; mapRule?: string; nextWipeAt?: string; nextWipeKind?: "global" | "map"; hour?: number };
  content?: { texts?: { from: string; to: string }[]; banner?: { enabled: boolean; ru: string; en: string; url: string }; home?: { titleRu: string; titleEn: string; taglineRu: string; taglineEn: string }; news?: unknown[] };
  pages?: unknown[];
  wipes?: { wipeId: string; kind: string; label: string; startedAt: string | null }[];
  activePromos?: { code: string; type: string; value: number; expiresAt: string | null }[];
  vipPlans?: { id: string; name: string; durationDays?: number; priceRub: number | null; enabled: boolean }[];
};

let request: Promise<PublicSiteConfig | null> | null = null;
let resolved: PublicSiteConfig | null = null;
const listeners = new Set<(value: PublicSiteConfig | null) => void>();
let refreshTimer: number | null = null;

export function loadPublicSiteConfig(force = false): Promise<PublicSiteConfig | null> {
  if (!request || force) {
    request = fetch(apiBase + "/public/site-config", { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<PublicSiteConfig> : resolved)
      .then((value) => { if (value) { resolved = value; listeners.forEach((listener) => listener(value)); } return value; })
      .catch(() => { request = null; return resolved; });
  }
  return request;
}

export function usePublicSiteConfig(): PublicSiteConfig | null {
  const [config, setConfig] = useState<PublicSiteConfig | null>(resolved);
  useEffect(() => {
    listeners.add(setConfig);
    if (resolved) setConfig(resolved);
    if (listeners.size === 1) {
      void loadPublicSiteConfig();
      refreshTimer = window.setInterval(() => { void loadPublicSiteConfig(true); }, 30_000);
    }
    return () => {
      listeners.delete(setConfig);
      if (listeners.size === 0 && refreshTimer !== null) { window.clearInterval(refreshTimer); refreshTimer = null; }
    };
  }, []);
  return config;
}