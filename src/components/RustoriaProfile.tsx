import { useState, type ReactNode } from "react";
import type { User } from "firebase/auth";

type Profile = {
  displayName?: string;
  steamId?: string;
  avatarUrl?: string;
  discordUsername?: string;
};
type Props = {
  user: User;
  profile: Profile;
  language: "ru" | "en";
  onLogout: () => void;
  onLinkDiscord: () => void;
  discordLinked: boolean;
  ordersPanel?: ReactNode;
};
type Tab = "stats" | "wipes" | "clan" | "orders";

export default function RustoriaProfile({
  user, profile, language, onLogout, onLinkDiscord, discordLinked, ordersPanel,
}: Props) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const [tab, setTab] = useState<Tab>("stats");
  const [copied, setCopied] = useState(false);
  const steamId = profile.steamId || user.uid.replace(/^steam_/, "");
  const displayName = profile.displayName || user.displayName || t("Игрок Rusty.Lub", "Rusty.Lub player");
  const avatarUrl = profile.avatarUrl || user.photoURL || "";

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(steamId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return <div className="rustoria-page">
    <div className="rustoria-profile-shell">
      <section className="rustoria-profile-card">
        <div className="rustoria-profile-main">
          {avatarUrl
            ? <img className="rustoria-avatar" src={avatarUrl} alt="" referrerPolicy="no-referrer" />
            : <div className="rustoria-avatar rustoria-avatar-fallback">{displayName.slice(0, 1).toUpperCase()}</div>}
          <div className="rustoria-profile-title">
            <div className="rustoria-eyebrow">{t("ПРОФИЛЬ ИГРОКА", "PLAYER PROFILE")}</div>
            <h1>{displayName}</h1>
            <div className="rustoria-user-id">
              Steam ID: {steamId}
              <button type="button" onClick={copyId} aria-label={t("Скопировать Steam ID", "Copy Steam ID")}>▣</button>
              {copied && <span className="rustoria-copied">{t("Скопировано", "Copied")}</span>}
            </div>
            {discordLinked && profile.discordUsername && (
              <div className="rustoria-user-id">Discord: {profile.discordUsername}</div>
            )}
          </div>
        </div>
        <div className="rustoria-profile-meta">
          <div className="rustoria-privacy">
            <span className="rustoria-private-pill">
              <i /> {t("АККАУНТ STEAM", "STEAM ACCOUNT")}
            </span>
            <button type="button" className="rustoria-discord-button" onClick={onLinkDiscord}>
              {discordLinked ? t("DISCORD ПРИВЯЗАН", "DISCORD LINKED") : t("ПРИВЯЗАТЬ DISCORD", "LINK DISCORD")}
            </button>
            <button type="button" onClick={onLogout}>{t("ВЫЙТИ", "SIGN OUT")}</button>
          </div>
        </div>
      </section>

      <nav className="rustoria-tabs" aria-label={t("Разделы профиля", "Profile tabs")}>
        {(["stats", "wipes", "clan", "orders"] as Tab[]).map((key) =>
          <button type="button" key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
            {key === "stats" ? "STATS" : key === "wipes" ? "WIPES" : key === "clan" ? "CLAN" : "ORDERS"}
          </button>
        )}
      </nav>

      {tab === "stats" && <section className="rustoria-content" id="profile-stats">
        <div className="rustoria-section-head">
          <div><small>{t("СТАТИСТИКА ИГРОКА", "PLAYER STATISTICS")}</small><h2>Stats</h2></div>
        </div>
        <div className="rustoria-hidden">
          <div className="rustoria-lock">—</div>
          <h3>{t("Статистика пока не подключена", "Statistics are not connected yet")}</h3>
          <p>{t(
            "Данные появятся после подключения Carbon-плагина и передачи статистики с игрового сервера.",
            "Statistics will appear after the Carbon plugin is connected and game-server data ingestion is enabled."
          )}</p>
        </div>
      </section>}

      {tab === "wipes" && <section className="rustoria-content">
        <div className="rustoria-section-head">
          <div><small>{t("ИСТОРИЯ СЕРВЕРА", "SERVER HISTORY")}</small><h2>Wipes</h2></div>
        </div>
        <div className="rustoria-hidden">
          <div className="rustoria-lock">—</div>
          <h3>{t("История вайпов пока не загружена", "Wipe history is not available yet")}</h3>
          <p>{t(
            "Здесь будут отображаться реальные вайпы сервера после подключения записи событий через Carbon.",
            "Real server wipes will appear here once wipe events are recorded through Carbon."
          )}</p>
        </div>
      </section>}

      {tab === "clan" && <section className="rustoria-content" id="clan">
        <div className="rustoria-section-head">
          <div><small>{t("СОСТАВ КОМАНДЫ", "TEAM ROSTER")}</small><h2>Clan</h2></div>
        </div>
        <div className="rustoria-hidden">
          <div className="rustoria-lock">—</div>
          <h3>{t("Ты пока не состоишь в клане", "You are not in a clan yet")}</h3>
          <p>{t(
            "Участники и управление кланом появятся здесь после подключения системы кланов.",
            "Clan members and management controls will appear here once the clan system is connected."
          )}</p>
        </div>
      </section>}

      {tab === "orders" && <section className="rustoria-content">{ordersPanel}</section>}
    </div>
    <footer className="rustoria-footer">
      <span>© Rusty.Lub 2026</span>
      <nav><a href="/privacy">Privacy Policy</a><a href="/terms">Terms and Conditions</a></nav>
    </footer>
  </div>;
}
