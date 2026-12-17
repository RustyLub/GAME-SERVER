import { auth } from "./firebase";

export const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");

export class ApiError extends Error {
  status: number;
  constructor(code: string, status: number) { super(code === "invalid_input_characters" ? "Допустимы только русские и английские буквы, цифры и стандартные знаки препинания" : code); this.status = status; }
}

// Calls the backend as the signed-in player.
export async function authedFetch<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await auth?.currentUser?.getIdToken();
  if (!token) throw new ApiError("unauthorized", 401);
  const response = await fetch(apiBase + path, {
    method: init.method || "GET",
    cache: "no-store",
    headers: { Authorization: "Bearer " + token, ...(typeof window !== "undefined" && sessionStorage.getItem("rl-visitor-session") ? { "X-Visitor-Session": sessionStorage.getItem("rl-visitor-session")! } : {}), ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(typeof data.error === "string" ? data.error : "request_failed", response.status);
  return data as T;
}
