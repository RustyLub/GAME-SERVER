import { useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "../lib/firebase";
import { sanitizeInputValue } from "../lib/inputValidation";

const API = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");

export default function CommunityAccounts({ language = "ru" }: { language?: "ru" | "en" }) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [twitchUrl, setTwitchUrl] = useState("");
  const [savedUrl, setSavedUrl] = useState("");
  const [discordUsername, setDiscordUsername] = useState("");
  const [discordLinked, setDiscordLinked] = useState(false);
  const [discordJoinStatus, setDiscordJoinStatus] = useState("");
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!auth) {
      setChecking(false);
      return;
    }
    return onAuthStateChanged(auth, (current) => {
      setUser(current);
      setChecking(false);
    }, () => setChecking(false));
  }, []);

  useEffect(() => {
    if (!user) {
      setTwitchUrl("");
      setSavedUrl("");
      setDiscordUsername("");
      setDiscordLinked(false);
      setDiscordJoinStatus("");
      setLoadingLinks(false);
      return;
    }
    let active = true;
    setLoadingLinks(true);
    user.getIdToken().then(async (token) => {
      const headers = { Authorization: "Bearer " + token };
      const [linksResponse, profileResponse] = await Promise.all([
        fetch(API + "/me/social-links", { headers, cache: "no-store" }),
        fetch(API + "/auth/steam/profile", { headers, cache: "no-store" }),
      ]);
      if (!linksResponse.ok) throw new Error("links_load_failed");
      const links = await linksResponse.json();
      const profile = profileResponse.ok ? await profileResponse.json() : {};
      if (!active) return;
      const value = typeof links.twitchUrl === "string" ? links.twitchUrl : "";
      setTwitchUrl(value);
      setSavedUrl(value);
      setDiscordLinked(typeof profile.discordId === "string" && profile.discordId.length > 0);
      setDiscordUsername(typeof profile.discordUsername === "string" ? profile.discordUsername : "");
      setDiscordJoinStatus(typeof profile.discordGuildJoinStatus === "string" ? profile.discordGuildJoinStatus : "");
    }).catch(() => {
      if (active) setError(t("Не удалось загрузить связанные аккаунты.", "Could not load linked accounts."));
    }).finally(() => {
      if (active) setLoadingLinks(false);
    });
    return () => { active = false; };
  }, [user, en]);

  async function linkDiscord() {
    if (!user) {
      window.location.assign("/account");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const token = await user.getIdToken();
      const form = document.createElement("form");
      form.method = "POST";
      form.action = API + "/auth/discord/start";
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = "idToken";
      field.value = token;
      form.appendChild(field);
      document.body.appendChild(form);
      form.submit();
    } catch {
      setBusy(false);
      setError(t("Не удалось начать привязку Discord.", "Could not start Discord linking."));
    }
  }

  async function unlinkDiscord() {
    if (!user) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(API + "/auth/discord/unlink", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      });
      if (!response.ok) throw new Error("discord_unlink_failed");
      setDiscordLinked(false);
      setDiscordUsername("");
      setDiscordJoinStatus("");
      setMessage(t("Discord отвязан.", "Discord account unlinked."));
    } catch {
      setError(t("Не удалось отвязать Discord. Попробуй ещё раз.", "Could not unlink Discord. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  async function saveTwitch() {
    if (!user) {
      window.location.assign("/account");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const token = await user.getIdToken();
      const response = await fetch(API + "/me/social-links", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ twitchUrl }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (data.error === "invalid_twitch_url") throw new Error(t("Укажи корректную ссылку вида https://www.twitch.tv/имя_канала.", "Enter a valid link such as https://www.twitch.tv/channel_name."));
        throw new Error(t("Не удалось сохранить ссылку Twitch.", "Could not save the Twitch link."));
      }
      const value = typeof data.twitchUrl === "string" ? data.twitchUrl : "";
      setTwitchUrl(value);
      setSavedUrl(value);
      setMessage(t("Ссылка Twitch сохранена.", "Twitch link saved."));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Ошибка сохранения.", "Could not save changes."));
    } finally {
      setBusy(false);
    }
  }

  const steamId = user?.uid.replace(/^steam_/, "") || "";
  const dirty = twitchUrl !== savedUrl;

  return <section className="community-accounts">
    <div className="community-accounts-heading">
      <div><p className="eyebrow">{t("ВАШИ ПЛАТФОРМЫ", "YOUR PLATFORMS")}</p><h2>{t("Связанные аккаунты", "Connected accounts")}</h2></div>
      <p>{t("Управляй связью Steam, Discord и Twitch в одном месте.", "Manage your Steam, Discord and Twitch connections in one place.")}</p>
    </div>
    <div className="community-account-list">
      <article className="community-account-card">
        <div className="community-account-mark steam-mark"><img src="https://cdn.simpleicons.org/steam/FFFFFF" alt="" aria-hidden="true" /></div>
        <div className="community-account-info"><h3>Steam</h3><p>{user ? t("Основной аккаунт Rusty.Lub", "Your primary Rusty.Lub account") : t("Используется для входа на сайт", "Used to sign in to the website")}</p>{user && <small>SteamID64: {steamId}</small>}</div>
        <span className={user ? "community-account-status is-linked" : "community-account-status"}>{checking ? t("Проверка…", "Checking…") : user ? t("Привязан", "Connected") : t("Не выполнен вход", "Not signed in")}</span>
      </article>
      <article className="community-account-card">
        <div className="community-account-mark discord-mark"><img src="https://cdn.simpleicons.org/discord/FFFFFF" alt="" aria-hidden="true" /></div>
        <div className="community-account-info"><h3>Discord</h3><p>{discordLinked ? t("Подключён аккаунт: ", "Connected account: ") + (discordUsername || "Discord") : t("Привяжи Discord к своему аккаунту Rusty.Lub.", "Connect your Discord account to Rusty.Lub.")}{discordLinked && discordJoinStatus === "joined" ? t(" · Участник сервера Rusty.Lub", " · Member of the Rusty.Lub server") : discordLinked && discordJoinStatus === "failed" ? t(" · Не удалось добавить на сервер", " · Could not join the server") : discordLinked && discordJoinStatus === "not_configured" ? t(" · Вступление на сервер не настроено", " · Server joining is not configured") : ""}</p></div>
        <div className="community-account-actions"><button type="button" className="community-account-action" onClick={linkDiscord} disabled={checking || busy}>{user ? (discordLinked ? t("Перепривязать", "Reconnect") : t("Привязать Discord", "Link Discord")) : t("Войти через Steam", "Sign in with Steam")}</button>{user && discordLinked && <button type="button" className="community-account-action" onClick={unlinkDiscord} disabled={busy}>{t("Отвязать", "Unlink")}</button>}</div>
      </article>
      <article className="community-account-card community-account-card-twitch">
        <div className="community-account-mark twitch-mark"><img src="https://cdn.simpleicons.org/twitch/FFFFFF" alt="" aria-hidden="true" /></div>
        <div className="community-account-info"><h3>Twitch</h3><p>{t("Добавь ссылку на свой канал, чтобы другие игроки могли найти твои трансляции.", "Add your channel link so other players can find your streams.")}</p>
          <div className="community-twitch-edit"><input type="url" value={twitchUrl} onChange={(event) => setTwitchUrl(sanitizeInputValue(event.target.value, "url"))} placeholder="https://www.twitch.tv/your_channel" disabled={!user || loadingLinks || busy} aria-label="Twitch URL" />{savedUrl && <a href={savedUrl} target="_blank" rel="noreferrer">{t("Открыть канал", "Open channel")}</a>}</div>
        </div>
        <button type="button" className="community-account-action" onClick={saveTwitch} disabled={checking || busy || loadingLinks || !user || !dirty}>{busy ? t("Сохранение…", "Saving…") : t("Сохранить", "Save")}</button>
      </article>
    </div>
    {!user && !checking && <p className="community-accounts-note">{t("Войди через Steam, чтобы привязать Discord и сохранить ссылку Twitch.", "Sign in with Steam to link Discord and save your Twitch URL.")} <a href="/account">{t("Открыть личный кабинет", "Open account")}</a></p>}
    {error && <p className="form-message form-error" role="alert">{error}</p>}
    {message && <p className="account-message" role="status">{message}</p>}
  </section>;
}
