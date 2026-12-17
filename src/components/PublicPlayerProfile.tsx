import { useEffect, useState } from "react";
import RustoriaProfile from "./RustoriaProfile";

type PublicProfile = {
  publicId: string;
  displayName: string;
  avatarUrl: string | null;
  createdAt: string | null;
  vip: { active: boolean; permanent: boolean; expiresAt: string | null };
  clan: { name: string; tag: string; role: string; logoUrl?: string | null } | null;
};

const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");

export default function PublicPlayerProfile({ publicId, language }: { publicId: string; language: "ru" | "en" }) {
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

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

  if (loading) return <div className="rustoria-page"><div className="rustoria-profile-shell"><p>{language === "en" ? "Loading profile…" : "Загружаем профиль…"}</p></div></div>;
  if (failed || !profile) return <div className="rustoria-page"><div className="rustoria-profile-shell"><section className="rustoria-profile-card"><h1>{language === "en" ? "Profile not found" : "Профиль не найден"}</h1><p>{language === "en" ? "This player profile does not exist or is unavailable." : "Такого профиля нет или он недоступен."}</p><a href="/">{language === "en" ? "Back to home" : "На главную"}</a></section></div></div>;

  return <RustoriaProfile
    apiBase={apiBase}
    profile={{ publicId: profile.publicId, displayName: profile.displayName, avatarUrl: profile.avatarUrl || undefined }}
    language={language}
    publicMode
    clan={profile.clan}
    vipActive={profile.vip.active}
    vipPermanent={profile.vip.permanent}
    vipExpiresAt={profile.vip.expiresAt}
    discordLinked={false}
  />;
}
