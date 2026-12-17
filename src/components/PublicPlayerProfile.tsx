import { useEffect, useState } from "react";
import { auth, onAuthStateChanged } from "../lib/auth";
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
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [ownerMode, setOwnerMode] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(apiBase + "/public/profiles/" + encodeURIComponent(publicId), { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("profile_not_found");
        return response.json() as Promise<PublicProfile>;
      })
      .then((data) => { if (active) setProfile(data); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [publicId]);

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, async (user) => {
      if (!user) { setOwnerMode(false); return; }
      try {
        const token = await user.getIdToken();
        const response = await fetch(apiBase + "/auth/steam/profile", {
          headers: { Authorization: "Bearer " + token },
          cache: "no-store",
        });
        const ownProfile = response.ok ? await response.json() : null;
        setOwnerMode(ownProfile?.publicId === publicId);
      } catch {
        setOwnerMode(false);
      }
    });
  }, [publicId]);

  const pageTitle = language === "en" ? "Player profile" : "Профиль игрока";
  const pageSubtitle = profile?.profileVisibility === "private"
    ? (language === "en" ? "Private Rusty.Lub player profile." : "Закрытый профиль игрока Rusty.Lub.")
    : (language === "en" ? "Rusty.Lub player profile, statistics and game history." : "Профиль игрока Rusty.Lub, статистика и история игры.");
  if (loading) return <section className="content-section page-section public-player-profile-page"><div className="section-heading page-heading"><div><h1>{pageTitle}</h1><p className="page-lead">{pageSubtitle} · {publicId}</p></div></div><div className="page-account"><div className="page-panel" role="status">{language === "en" ? "Loading profile…" : "Загружаем профиль…"}</div></div></section>;
  if (failed || !profile) return <section className="content-section page-section public-player-profile-page"><div className="section-heading page-heading"><div><h1>{pageTitle}</h1><p className="page-lead">{pageSubtitle} · {publicId}</p></div></div><div className="page-account"><section className="page-panel"><h2>{language === "en" ? "Profile not found" : "Профиль не найден"}</h2><p>{language === "en" ? "This player profile does not exist or is unavailable." : "Такого профиля нет или он недоступен."}</p><a href="/">{language === "en" ? "Back to home" : "На главную"}</a></section></div></section>;

  return <section className="content-section page-section public-player-profile-page">
    <div className="section-heading page-heading"><div><h1>{pageTitle}</h1><p className="page-lead">{pageSubtitle} · {profile.publicId}</p></div></div>
    <div className="page-account">
    {ownerMode ? <AccountPanel language={language} /> : <RustoriaProfile
    apiBase={apiBase}
    profile={{ publicId: profile.publicId, displayName: profile.displayName, avatarUrl: profile.avatarUrl || undefined, discordUsername: profile.discordUsername || undefined }}
    language={language}
    publicMode
    clan={profile.clan}
    vipActive={profile.vip.active}
    vipPermanent={profile.vip.permanent}
    vipExpiresAt={profile.vip.expiresAt}
    discordLinked={!!profile.discordUsername}
    profileVisibility={profile.profileVisibility}
  />}
    </div>
  </section>;
}
