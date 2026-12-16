import { lazy, Suspense, useState, type ReactNode } from "react";
import type { User } from "firebase/auth";
import MyStats from "./MyStats";
import AdminUsersPanel from "./AdminUsersPanel";
import AdminOrdersPanel from "./AdminOrdersPanel";

const AdminPage = lazy(() => import("../pages/AdminPage"));

type Profile = {
  displayName?: string;
  steamId?: string;
  publicId?: string;
  cmsAccess?: boolean;
  avatarUrl?: string;
  discordUsername?: string;
};
type Props = {
  user: User;
  apiBase: string;
  profile: Profile;
  language: "ru" | "en";
  onLogout: () => void;
  onLinkDiscord: () => void;
  onUnlinkDiscord: () => void;
  discordLinked: boolean;
  ordersPanel?: ReactNode;
};
type Tab = "stats" | "wipes" | "clan" | "orders" | "admin";

export default function RustoriaProfile({
  user, apiBase, profile, language, onLogout, onLinkDiscord, onUnlinkDiscord, discordLinked, ordersPanel,
}: Props) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const [tab, setTab] = useState<Tab>("stats");
  const [copied, setCopied] = useState(false);
  // The public ID is shown instead of the SteamID.
  const steamId = profile.publicId || "";
  const displayName = profile.displayName || user.displayName || t("Игрок Rusty.Lub", "Rusty.Lub player");
  const avatarUrl = profile.avatarUrl || user.photoURL || "";
  const isOwner = user.uid === "steam_76561199180387602";
  const canAdmin = isOwner || profile.cmsAccess === true;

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
            <h1 className="rustoria-full-player-name" title={displayName}>{displayName}</h1>
            <div className="rustoria-user-id">
              ID: {steamId || t("выдаётся…", "being issued…")}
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
              {discordLinked ? t("ПЕРЕПРИВЯЗАТЬ DISCORD", "RECONNECT DISCORD") : t("ПРИВЯЗАТЬ DISCORD", "LINK DISCORD")}
            </button>
            {discordLinked && <button type="button" onClick={onUnlinkDiscord}>{t("ОТВЯЗАТЬ", "UNLINK")}</button>}
            <button type="button" onClick={onLogout}>{t("ВЫЙТИ", "SIGN OUT")}</button>
          </div>
        </div>
      </section>

      <nav className="rustoria-tabs" aria-label={t("Разделы профиля", "Profile tabs")}>
        {(["stats", "wipes", "clan", "orders", ...(canAdmin ? ["admin" as Tab] : [])] as Tab[]).map((key) =>
          <button type="button" key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
            {key === "stats" ? t("СТАТИСТИКА", "STATS") : key === "wipes" ? t("ВАЙПЫ", "WIPES") : key === "clan" ? t("КОМАНДА", "CLAN") : key === "orders" ? t("ЗАКАЗЫ", "ORDERS") : t("АДМИН-ПАНЕЛЬ", "ADMIN")}
          </button>
        )}
      </nav>

      {tab === "stats" && <section className="rustoria-content" id="profile-stats">
        <MyStats user={user} apiBase={apiBase} language={language} view="overview" />
      </section>}

      {tab === "wipes" && <section className="rustoria-content" id="profile-wipes">
        <MyStats user={user} apiBase={apiBase} language={language} view="wipes" />
      </section>}

      {tab === "clan" && <section className="rustoria-content" id="clan">
        <div className="rustoria-section-head">
          <div><small>{t("СОСТАВ КОМАНДЫ", "TEAM ROSTER")}</small><h2>{t("Команда", "Clan")}</h2></div>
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

      {tab === "admin" && canAdmin && <section className="rustoria-content" id="profile-admin">
        <Suspense fallback={<p>Загрузка…</p>}><AdminPage /></Suspense>
        {isOwner && <div style={{ marginTop: 40 }}>
          <AdminUsersPanel user={user} apiBase={apiBase} language={language} />
          <div style={{ marginTop: 32 }}><AdminOrdersPanel user={user} apiBase={apiBase} language={language} /></div>
        </div>}
      </section>}
    </div>
    <footer className="rustoria-footer">
      <span>© Rusty.Lub 2026</span>
      <nav><a href="/privacy">Privacy Policy</a><a href="/terms">Terms and Conditions</a></nav>
    </footer>
  </div>;
}
