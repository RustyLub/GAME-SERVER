import { useState, type ReactNode } from "react";
import type { User } from "../lib/auth";
import MyStats from "./MyStats";


type Profile = {
  displayName?: string;
  steamId?: string;
  publicId?: string;
  cmsAccess?: boolean;
  avatarUrl?: string;
  discordUsername?: string;
};
type ClanProfileMember = {
  userId: string;
  role: string;
  displayName: string;
  avatarUrl?: string | null;
  steamId64?: string | null;
  publicId?: string | null;
};
type Props = {
  user?: User;
  viewerUser?: User;
  publicMode?: boolean;
  profileVisibility?: "public" | "private";
  apiBase: string;
  profile: Profile;
  language: "ru" | "en";
  onLogout?: () => void;
  onLinkDiscord?: () => void;
  onUnlinkDiscord?: () => void;
  discordLinked: boolean;
  clan?: { name: string; tag: string; role: string; logoUrl?: string | null; members?: ClanProfileMember[] } | null;
  vipActive?: boolean;
  vipPermanent?: boolean;
  vipExpiresAt?: string | null;
  ordersPanel?: ReactNode;
  settingsPanel?: ReactNode;
  activityLogPanel?: ReactNode;
  profileViewsPanel?: ReactNode;
};
type Tab = "stats" | "wipes" | "clan" | "orders" | "logs" | "views" | "settings";

export default function RustoriaProfile({
  user, viewerUser, apiBase, profile, language, onLogout, onLinkDiscord, onUnlinkDiscord, discordLinked, clan, vipActive = false, vipPermanent = false, vipExpiresAt, ordersPanel, settingsPanel, activityLogPanel, profileViewsPanel, publicMode = false, profileVisibility = "public",
}: Props) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const [tab, setTab] = useState<Tab>("stats");
  const [copied, setCopied] = useState(false);
    const publicId = profile.publicId || "";
  const displayName = profile.displayName || user?.displayName || t("Игрок Rusty.Lub", "Rusty.Lub player");
  const avatarUrl = profile.avatarUrl || user?.photoURL || "";
  const clanMembers = clan?.members || [];

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(publicId);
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
              ID Rusty.Lub: {publicId || t("выдаётся…", "being issued…")}
              <button type="button" onClick={copyId} disabled={!publicId} aria-label={t("Скопировать ID игрока", "Copy player ID")}>▣</button>
              {copied && <span className="rustoria-copied">{t("Скопировано", "Copied")}</span>}
            </div>
            {profile.discordUsername && (
              <div className="rustoria-user-id">Discord: {profile.discordUsername}</div>
            )}
          </div>
        </div>
        <div className="rustoria-profile-meta">
          <div className="rustoria-privacy">
            <span className="rustoria-private-pill">
              <i /> {publicMode && profileVisibility === "private" ? t("ЗАКРЫТЫЙ ПРОФИЛЬ", "PRIVATE PROFILE") : t("АККАУНТ STEAM", "STEAM ACCOUNT")}
            </span>
            {!publicMode && <>
              <button type="button" className="rustoria-discord-button" onClick={onLinkDiscord}>
                {discordLinked ? t("ПЕРЕПРИВЯЗАТЬ DISCORD", "RECONNECT DISCORD") : t("ПРИВЯЗАТЬ DISCORD", "LINK DISCORD")}
              </button>
              <div className="rustoria-account-actions">
                {discordLinked && <button type="button" onClick={onUnlinkDiscord}>{t("ОТВЯЗАТЬ", "UNLINK")}</button>}
                <button type="button" onClick={onLogout}>{t("ВЫЙТИ", "SIGN OUT")}</button>
              </div>
            </>}
            {(!publicMode || profileVisibility === "public") && <a className="rustoria-join-discord" href="https://discord.gg/rustylub" target="_blank" rel="noopener noreferrer">
              {t("ПРИСОЕДИНИТЬСЯ К DISCORD", "JOIN DISCORD")}
              <span aria-hidden="true">↗</span>
            </a>}
          </div>
        </div>
      </section>

      {(!publicMode || profileVisibility === "public") && <>
      <section className={"rustoria-status-strip" + (publicMode ? " is-public-profile" : "")} aria-label={t("Статус игрока", "Player status")}>
        <div className="rustoria-status-item">
          <small>VIP</small>
          <strong className={vipActive ? "is-active" : ""}>{vipPermanent ? t("Навсегда", "Permanent") : vipActive ? t("Активен", "Active") : t("Не активен", "Inactive")}</strong>
          {vipActive && !vipPermanent && vipExpiresAt && <span>{t("До", "Until")} {new Date(vipExpiresAt).toLocaleDateString(en ? "en-GB" : "ru-RU")}</span>}
        </div>
        <div className="rustoria-status-item">
          <small>{t("КЛАН", "CLAN")}</small>
          <strong>{clan ? "[" + clan.tag + "] " + clan.name : t("Без клана", "No clan")}</strong>
          {clan && <span>{clan.role === "owner" ? t("Владелец", "Owner") : clan.role === "deputy" ? t("Заместитель", "Deputy") : t("Участник", "Member")}</span>}
        </div>
        {!publicMode && publicId && !/\/profile\/RL-\d{6,}$/.test(window.location.pathname) && <a className="rustoria-public-profile-link" href={"/profile/" + encodeURIComponent(publicId)}>{t("Открыть публичный профиль", "Open public profile")} ↗</a>}
      </section>

      </>}
      {(!publicMode || profileVisibility === "public") && <>
      <nav className="rustoria-tabs" aria-label={t("Разделы профиля", "Profile tabs")}>
        {(publicMode ? (["stats", "wipes"] as Tab[]) : (["stats", "wipes", "clan", "orders", "logs", "views", "settings"] as Tab[])).map((key) =>
          <button type="button" key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
            {key === "stats" ? t("СТАТИСТИКА", "STATS") : key === "wipes" ? t("ВАЙПЫ", "WIPES") : key === "clan" ? t("КОМАНДА", "CLAN") : key === "orders" ? t("ЗАКАЗЫ", "ORDERS") : key === "logs" ? t("МОИ ЛОГИ", "MY LOGS") : key === "views" ? t("ПРОСМОТРЫ", "PROFILE VIEWS") : t("НАСТРОЙКИ", "SETTINGS")}
          </button>
        )}
      </nav>

      {tab === "stats" && <section className="rustoria-content" id="profile-stats">
        <MyStats user={user || viewerUser} publicId={publicMode ? publicId : undefined} apiBase={apiBase} language={language} view="overview" />
      </section>}

      {tab === "wipes" && <section className="rustoria-content" id="profile-wipes">
        <MyStats user={user || viewerUser} publicId={publicMode ? publicId : undefined} apiBase={apiBase} language={language} view="wipes" />
      </section>}

      {tab === "clan" && <section className="rustoria-content" id="clan">
        <div className="rustoria-section-head">
          <div><small>{t("СОСТАВ КОМАНДЫ", "TEAM ROSTER")}</small><h2>{t("Команда", "Clan")}</h2></div>
        </div>
        {clan ? <div className="clan-panel">
          <div className="clan-hero">
            <div className="clan-logo-wrap">
              {clan.logoUrl
                ? <img className="clan-logo" src={clan.logoUrl} alt={clan.name} />
                : <div className="clan-logo clan-logo-empty">{clan.tag}</div>}
            </div>
            <div className="clan-identity">
              <span className="clan-tag">[{clan.tag}]</span>
              <h2>{clan.name}</h2>
              <p>{clan.role === "owner" ? t("Владелец клана", "Clan owner") : clan.role === "deputy" ? t("Заместитель", "Deputy") : t("Участник", "Member")}</p>
              <small>{t("Участников", "Members")}: {clanMembers.length}</small>
            </div>
          </div>
          <div className="clan-section-title"><h2>{t("Состав клана", "Clan members")}</h2><span>{clanMembers.length}</span></div>
          <div className="clan-members">
            {clanMembers.map((member) => <article className="clan-member" key={member.userId}>
              {member.avatarUrl
                ? <img src={member.avatarUrl} alt="" referrerPolicy="no-referrer" />
                : <div className="clan-member-avatar">{member.displayName.slice(0, 1).toUpperCase()}</div>}
              <div className="clan-member-info">
                <strong>{member.displayName}</strong>
                <small>
                  {member.role === "owner" ? t("Владелец", "Owner") : member.role === "deputy" ? t("Заместитель", "Deputy") : t("Участник", "Member")}
                  {member.steamId64 ? " · " + member.steamId64 : ""}
                </small>
              </div>
              {member.role === "owner" && <span className="clan-role-pill">{t("Владелец", "Owner")}</span>}
            </article>)}
          </div>
        </div> : <div className="rustoria-hidden">
          <div className="rustoria-lock">—</div>
          <h3>{t("Ты пока не состоишь в клане", "You are not in a clan yet")}</h3>
          <p>{t("Состав команды появится здесь после вступления в клан.", "Your team roster will appear here after you join a clan.")}</p>
          <a className="btn btn-primary" href={en ? "/en/clans" : "/clans"}>{t("Открыть кланы", "Browse clans")}</a>
        </div>}
      </section>}

      {tab === "orders" && <section className="rustoria-content">{ordersPanel}</section>}
      {tab === "logs" && <section className="rustoria-content">{activityLogPanel}</section>}
      {tab === "views" && <section className="rustoria-content">{profileViewsPanel}</section>}
      {tab === "settings" && <section className="rustoria-content">{settingsPanel}</section>}
      </>}
    </div>
    <footer className="rustoria-footer">
      <span>© Rusty.Lub 2026</span>
      <nav><a href="/privacy">Privacy Policy</a><a href="/terms">Terms and Conditions</a></nav>
    </footer>
  </div>;
}
