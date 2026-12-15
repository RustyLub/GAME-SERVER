import { useEffect, useState } from "react";
import { SITE_CONFIG } from "./site";

export type PublicWipe = {
  id: string;
  type: "global" | "map";
  status: "scheduled" | "completed" | "postponed";
  scheduledAt: number;
  isNext?: boolean;
};

export type PublicServer = {
  id: string;
  slug: string;
  name: string;
  host: string;
  port: number;
  address: string;
  maxPlayers: number;
  region: string;
  map: string;
  rates: string;
  teamLimit: number;
  wipe: string;
  statusAvailable: boolean;
  battlemetricsId: string;
  rustMapsUrl?: string;
  rustMapsImageUrl?: string;
};

type PublicConfig = { server: PublicServer; wipes: PublicWipe[]; hasWipeRecords: boolean };
const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");
let cached: { value: PublicConfig; expiresAt: number } | null = null;
let pending: Promise<PublicConfig | null> | null = null;

async function loadConfig(): Promise<PublicConfig | null> {
  if (!apiBase) return null;
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  if (pending) return pending;
  pending = fetch(apiBase + "/public/site-config", { cache: "no-store" })
    .then(async response => {
      if (!response.ok) throw new Error("site config unavailable");
      const payload = await response.json();
      const raw = payload?.server;
      if (!raw || typeof raw.address !== "string" || !Number.isInteger(raw.port)) {
        throw new Error("invalid public server config");
      }
      const server: PublicServer = {
        id: "eu-medium",
        slug: "eu-medium",
        name: typeof raw.name === "string" ? raw.name : SITE_CONFIG.server.name,
        host: raw.address,
        port: raw.port,
        address: raw.address + ":" + raw.port,
        maxPlayers: Number.isInteger(raw.slots) ? raw.slots : SITE_CONFIG.server.maxPlayers,
        region: "Europe",
        map: "Procedural",
        rates: "Vanilla x1",
        teamLimit: Number.isInteger(raw.teamLimit) ? raw.teamLimit : 12,
        wipe: "Twice a month",
        statusAvailable: true,
        battlemetricsId: String(raw.battleMetricsId || SITE_CONFIG.server.battlemetricsId),
        rustMapsUrl: typeof raw.rustMapsUrl === "string" ? raw.rustMapsUrl : "",
        rustMapsImageUrl: typeof raw.rustMapsImageUrl === "string" ? raw.rustMapsImageUrl : "",
      };
      const wipes: PublicWipe[] = Array.isArray(payload.wipes)
        ? payload.wipes.filter((wipe: any) =>
            typeof wipe?.id === "string" &&
            ["global", "map"].includes(wipe.type) &&
            ["scheduled", "postponed"].includes(wipe.status) &&
            Number.isFinite(wipe.scheduledAt))
          .map((wipe: any) => ({
            id: wipe.id, type: wipe.type, status: wipe.status,
            scheduledAt: wipe.scheduledAt, isNext: wipe.isNext === true,
          }))
          .sort((a: PublicWipe, b: PublicWipe) => a.scheduledAt - b.scheduledAt)
        : [];
      const value = { server, wipes, hasWipeRecords: payload.hasWipeRecords === true };
      cached = { value, expiresAt: Date.now() + 30000 };
      return value;
    })
    .catch(() => null)
    .finally(() => { pending = null; });
  return pending;
}

export function usePublicSiteConfig() {
  const [config, setConfig] = useState<PublicConfig | null>(cached?.value || null);
  useEffect(() => {
    let active = true;
    void loadConfig().then(value => { if (active && value) setConfig(value); });
    return () => { active = false; };
  }, []);
  return {
    server: config?.server || { ...SITE_CONFIG.server, rustMapsUrl: "", rustMapsImageUrl: "" },
    wipes: config?.wipes || [],
    hasWipeRecords: config?.hasWipeRecords === true,
    hasRemoteConfig: config !== null,
  };
}
