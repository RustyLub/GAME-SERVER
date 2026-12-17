export type InputProfile = "generalText" | "multilineText" | "code" | "url";

const GENERAL_TEXT = /[^A-Za-zА-Яа-яЁё0-9 .,!?_:;()@#№+=/-]/gu;
const CODE = /[^a-zA-Z0-9_-]/g;

export function sanitizeInputValue(value: string, profile: InputProfile = "generalText"): string {
  if (profile === "code") return value.replace(CODE, "").slice(0, 64);
  if (profile === "url") return value.replace(/[\u0000-\u0020"'<>\\]/g, "").slice(0, 2000);
  if (profile === "multilineText") return value.replace(/[^-A-Za-zА-Яа-яЁё0-9 .,!?_:;()@#№+=/\n]/gu, "").slice(0, 5000);
  return value.replace(GENERAL_TEXT, "").slice(0, 5000);
}
