import { useEffect, useState } from "react";
import { auth, onAuthStateChanged, type User } from "../lib/auth";
import AccountPanel from "../AccountPanel";
import RustoriaProfile from "./RustoriaProfile";

type PublicProfile = {
  publicId: string;
  displayName: string;
  avatarUrl: string | null;
  createdAt: string | null;
  profileVisibility: "public" | "private";
  discordUsername: string | null;
  vip: { active: boolean; permanent: boolean; expiresAt: string | null };
  clan: { name: string; tag: string; role: string; logoUrl?: string | null } | null;
};

const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");

export default function PublicPlayerProfile({ publicId, language }: { publicId: string; language: "ru" | "en" }) {
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [viewer, setViewer] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [ownerMode, setOwnerMode] = useState(false);

  useEffect(() => {
    let active = true;
    return onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      setViewer(user);
      setAuthReady(true);
      setProfile(null);
      setFailed(false);
      setOwnerMode(false);
      if (!user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const token = await user.getIdToken();
        const headers = { Authorization: "Bearer " + token };
        const ownResponse = await fetch(apiBase + "/auth/steam/profile", { headers, cache: "no-store" });
        const ownProfile = ownResponse.ok ? await ownResponse.json() : null;
        if (!active) return;
        if (ownProfile?.publicId === publicId) {
          setOwnerMode(true);
          setLoading(false);
          return;
        }
        const response = await fetch(apiBase + "/public/profiles/" + encodeURIComponent(publicId), { headers, cache: "no-store" });
        if (!response.ok) throw new Error(response.status === 401 ? "unauthorized" : "profile_not_found");
        const data = await response.json() as PublicProfile;
        if (active) setProfile(data);
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    });
  }, [publicId]);

  const pageTitle = language === "en" ? "Player profile" : "Профиль игрока";
  const pageSubtitle = profile?.profileVisibility === "private"
    ? (language === "en" ? "Private Rusty.Lub player profile." : "Закрытый профиль игрока Rusty.Lub.")
    : (language === "en" ? "Rusty.Lub player profile, statistics and game history." : "Профиль игрока Rusty.Lub, статистика и история игры.");
  if (!authReady || loading) return <section className="content-section page-section public-player-profile-page"><div className="section-heading page-heading"><div><h1>{language === "en" ? "Profile" : "Профиль"}</h1><p className="page-lead">{language === "en" ? "Loading…" : "Загрузка…"}</p></div></div><div className="page-account"><div className="page-panel" role="status">{language === "en" ? "Loading profile…" : "Загружаем профиль…"}</div></div></section>;
  if (!viewer) return <section className="content-section page-section public-player-profile-page"><div className="section-heading page-heading"><div><h1>{pageTitle}</h1><p className="page-lead">{publicId}</p></div></div><div className="page-account"><section className="page-panel"><h2>{language === "en" ? "Sign in to view player profiles" : "Войдите, чтобы просматривать профили игроков"}</h2><p>{language === "en" ? "Player profiles are available only to users signed in through Steam." : "Просмотр профилей доступен только авторизованным пользователям через Steam."}</p><a className="btn btn-steam" href={language === "en" ? "/en/account" : "/account"}>{language === "en" ? "Sign in with Steam" : "Войти через Steam"}</a></section></div></section>;
  if (ownerMode) return <section className="content-section page-section public-player-profile-page"><div className="section-heading page-heading"><div><h1>{language === "en" ? "Personal profile" : "Личный профиль"}</h1><p className="page-lead">{language === "en" ? "Manage your account, profile and game activity." : "Управление аккаунтом, профилем и игровой активностью."}</p></div></div><div className="page-account"><AccountPanel language={language} /></div></section>;
  if (failed || !profile) return <section className="content-section page-section public-player-profile-page"><div className="section-heading page-heading"><div><h1>{pageTitle}</h1><p className="page-lead">{pageSubtitle} · {publicId}</p></div></div><div className="page-account"><section className="page-panel"><h2>{language === "en" ? "Profile not found" : "Профиль не найден"}</h2><p>{language === "en" ? "This player profile does not exist or is unavailable." : "Такого профиля нет или он недоступен."}</p><a href="/">{language === "en" ? "Back to home" : "На главную"}</a></section></div></section>;

  return <section className="content-section page-section public-player-profile-page">
    <div className="section-heading page-heading"><div><h1>{pageTitle}</h1><p className="page-lead">{pageSubtitle} · {profile.publicId}</p></div></div>
    <div className="page-account">
      <RustoriaProfile
        apiBase={apiBase}
        profile={{ publicId: profile.publicId, displayName: profile.displayName, avatarUrl: profile.avatarUrl || undefined, discordUsername: profile.discordUsername || undefined }}
        language={language}
        publicMode
        viewerUser={viewer}
        clan={profile.clan}
        vipActive={profile.vip.active}
        vipPermanent={profile.vip.permanent}
        vipExpiresAt={profile.vip.expiresAt}
        discordLinked={!!profile.discordUsername}
        profileVisibility={profile.profileVisibility}
      />
    </div>
  </section>;
}
