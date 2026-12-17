const SUPABASE_URL = "https://xmpgtaolfikithgkttye.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_8geEJxUwp79Qd1ldpNS80A_UI36rmgJ";
const SESSION_KEY = "rustylub.supabase.session.v1";
const PKCE_KEY = "rustylub.supabase.pkce.v1";

type SupabaseIdentity = {
  provider?: string;
  identity_data?: { sub?: string; name?: string; picture?: string; preferred_username?: string };
};
type SupabaseUser = {
  id: string;
  identities?: SupabaseIdentity[];
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
};
type SupabaseSession = {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
  user?: SupabaseUser;
};
export type User = {
  uid: string;
  displayName: string | null;
  photoURL: string | null;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
};
type Listener = (user: User | null) => void;

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function readSteamIdentity(user: SupabaseUser | undefined) {
  if (!user) return null;
  const identities = Array.isArray(user.identities) ? user.identities : [];
  const identity = identities.find((item) => item?.provider === "custom:steam");
  const steamId64 = identity?.identity_data?.sub;
  if (typeof steamId64 !== "string" || !/^7\d{16}$/.test(steamId64)) return null;
  const metadata = user.user_metadata || {};
  const identityData = identity?.identity_data || {};
  const displayName = [metadata.name, metadata.display_name, identityData.name, identityData.preferred_username]
    .find((value) => typeof value === "string" && value.trim());
  const photoURL = [metadata.picture, metadata.avatar_url, identityData.picture]
    .find((value): value is string => typeof value === "string" && /^https:\/\//.test(value));
  return { steamId64, displayName: displayName ? String(displayName).trim() : null, photoURL: photoURL || null };
}

class SupabaseSteamAuth {
  currentUser: User | null = null;
  lastError = "";
  private session: SupabaseSession | null = null;
  private listeners = new Set<Listener>();
  private readyPromise: Promise<void>;

  constructor() {
    this.readyPromise = this.initialize();
  }

  private notify() {
    for (const listener of this.listeners) listener(this.currentUser);
  }

  private setSession(session: SupabaseSession | null) {
    this.session = session;
    if (session) {
      const expiresIn = Number(session.expires_in) || 3600;
      session.expires_at = Number(session.expires_at) || Math.floor(Date.now() / 1000) + expiresIn;
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* storage may be unavailable */ }
      const identity = readSteamIdentity(session.user);
      this.currentUser = identity ? {
        uid: "steam_" + identity.steamId64,
        displayName: identity.displayName,
        photoURL: identity.photoURL,
        getIdToken: (forceRefresh = false) => this.getAccessToken(forceRefresh),
      } : null;
    } else {
      this.currentUser = null;
      try { localStorage.removeItem(SESSION_KEY); } catch { /* storage may be unavailable */ }
    }
    this.notify();
  }

  private async request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set("apikey", SUPABASE_PUBLISHABLE_KEY);
    headers.set("Accept", "application/json");
    if (init.body) headers.set("Content-Type", "application/json");
    return fetch(SUPABASE_URL + path, { ...init, headers, cache: "no-store" });
  }

  private async refreshSession(): Promise<boolean> {
    if (!this.session?.refresh_token) return false;
    try {
      const response = await this.request("/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        body: JSON.stringify({ refresh_token: this.session.refresh_token }),
      });
      if (!response.ok) return false;
      const session = await response.json() as SupabaseSession;
      if (!session.access_token || !session.refresh_token) return false;
      if (!session.user) {
        const userResponse = await this.request("/auth/v1/user", {
          headers: { Authorization: "Bearer " + session.access_token },
        });
        if (!userResponse.ok) return false;
        session.user = await userResponse.json() as SupabaseUser;
      }
      this.setSession(session);
      return !!this.currentUser;
    } catch {
      return false;
    }
  }

  private async initialize() {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const authError = url.searchParams.get("error_description") || url.searchParams.get("error");
    const code = url.searchParams.get("code");
    if (authError) this.lastError = authError.slice(0, 300);
    if (code) {
      const verifier = sessionStorage.getItem(PKCE_KEY) || "";
      sessionStorage.removeItem(PKCE_KEY);
      try {
        if (!verifier) throw new Error("Missing PKCE verifier");
        const response = await this.request("/auth/v1/token?grant_type=pkce", {
          method: "POST",
          body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
        });
        const payload = await response.json().catch(() => ({})) as SupabaseSession & { msg?: string; message?: string };
        if (!response.ok || !payload.access_token || !payload.refresh_token) {
          throw new Error(payload.msg || payload.message || "Steam sign-in could not be completed");
        }
        if (!payload.user) {
          const userResponse = await this.request("/auth/v1/user", {
            headers: { Authorization: "Bearer " + payload.access_token },
          });
          if (!userResponse.ok) throw new Error("Supabase user verification failed");
          payload.user = await userResponse.json() as SupabaseUser;
        }
        if (!readSteamIdentity(payload.user)) throw new Error("Steam identity was not returned by Supabase");
        this.setSession(payload);
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : "Steam sign-in failed";
        this.setSession(null);
      } finally {
        url.searchParams.delete("code");
        url.searchParams.delete("state");
        url.searchParams.delete("error");
        url.searchParams.delete("error_description");
        window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : "") + url.hash);
      }
      return;
    }

    try {
      const stored = localStorage.getItem(SESSION_KEY);
      if (!stored) return;
      const session = JSON.parse(stored) as SupabaseSession;
      if (!session.access_token || !session.refresh_token) return;
      this.session = session;
      if ((Number(session.expires_at) || 0) <= Math.floor(Date.now() / 1000) + 60) {
        if (await this.refreshSession()) return;
        this.setSession(null);
        return;
      }
      const response = await this.request("/auth/v1/user", {
        headers: { Authorization: "Bearer " + session.access_token },
      });
      if (!response.ok) {
        if (await this.refreshSession()) return;
        this.setSession(null);
        return;
      }
      session.user = await response.json() as SupabaseUser;
      if (!readSteamIdentity(session.user)) {
        this.setSession(null);
        return;
      }
      this.setSession(session);
    } catch {
      this.setSession(null);
    }
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);
    void this.readyPromise.then(() => listener(this.currentUser));
    return () => { this.listeners.delete(listener); };
  }

  async getAccessToken(forceRefresh = false): Promise<string> {
    await this.readyPromise;
    if (!this.session?.access_token) throw new Error("unauthorized");
    const expiresAt = Number(this.session.expires_at) || 0;
    if (forceRefresh || expiresAt <= Math.floor(Date.now() / 1000) + 60) {
      if (!await this.refreshSession()) {
        this.setSession(null);
        throw new Error("unauthorized");
      }
    }
    if (!this.session?.access_token || !this.currentUser) throw new Error("unauthorized");
    return this.session.access_token;
  }

  async signOut() {
    await this.readyPromise;
    const token = this.session?.access_token;
    if (token) {
      await this.request("/auth/v1/logout", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      }).catch(() => null);
    }
    this.setSession(null);
  }
}

export const auth = new SupabaseSteamAuth();

export function onAuthStateChanged(_auth: SupabaseSteamAuth, callback: Listener) {
  return auth.subscribe(callback);
}

export async function signOut(_auth: SupabaseSteamAuth) {
  return auth.signOut();
}

export async function startSteamSignIn() {
  if (typeof window === "undefined" || !window.crypto?.subtle) throw new Error("Secure browser authentication is unavailable");
  const verifier = encodeBase64Url(window.crypto.getRandomValues(new Uint8Array(32)));
  const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = encodeBase64Url(new Uint8Array(digest));
  sessionStorage.setItem(PKCE_KEY, verifier);
  const redirectTo = window.location.origin + window.location.pathname + window.location.search;
  const authorize = new URL(SUPABASE_URL + "/auth/v1/authorize");
  authorize.searchParams.set("provider", "custom:steam");
  authorize.searchParams.set("redirect_to", redirectTo);
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "s256");
  window.location.assign(authorize.toString());
}
