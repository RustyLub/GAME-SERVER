const GENERAL_TEXT = /[^A-Za-zА-Яа-яЁё0-9 .,!?_:;()@#№+=/-]/gu;
const CODE = /[^a-zA-Z0-9_-]/g;

export function sanitizeInputValue(value: string, profile: "generalText" | "multilineText" | "code" | "steamId" | "rconCommand" | "ip" | "url" = "generalText"): string {
  if (profile === "code") return value.replace(CODE, "").slice(0, 64);
  if (profile === "steamId") return value.replace(/\D/g, "").slice(0, 17);
  if (profile === "rconCommand") return value.replace(/[\u0000\r\n;]/g, "").slice(0, 500);
  if (profile === "ip") return value.replace(/[^0-9a-fA-F:.]/g, "").slice(0, 45);
  if (profile === "url") return value.replace(/[\u0000-\u0020"'<>\\]/g, "").slice(0, 2000);
  if (profile === "multilineText") return value.replace(/[^A-Za-zА-Яа-яЁё0-9 .,!?_:;()@#№+=/\n-]/gu, "").slice(0, 5000);
  return value.replace(GENERAL_TEXT, "").slice(0, 5000);
}

export function validationProfile(element: { dataset?: DOMStringMap; id?: string; ariaLabel?: string; placeholder?: string; type?: string }): "generalText" | "code" | "steamId" | "rconCommand" | "url" | null {
  if (element.type && element.type !== "text" && element.type !== "search" && element.type !== "textarea") return null;
  const explicit = element.dataset?.validation;
  if (explicit === "code" || explicit === "steamId" || explicit === "rconCommand" || explicit === "url") return explicit;
  if (element.id === "quick-steamid") return "steamId";
  if (element.ariaLabel?.toLowerCase().includes("rcon-команда")) return "rconCommand";
  if (element.placeholder?.toLowerCase().includes("код (например")) return "code";
  return "generalText";
}
