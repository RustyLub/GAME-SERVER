import { useEffect, useState } from "react";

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
  const en = language === "en";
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

  return <section className="public-player-page content-section page-section">
    <div className="public-player-card">
      <small className="public-player-eyebrow">RUSTY.LUB · {en ? "PLAYER PROFILE" : "ПРОФИЛЬ ИГРОКА"}</small>
      {loading ? <p>{en ? "Loading profile…" : "Загружаем профиль…"}</p> : failed || !profile
        ? <><h1>{en ? "Profile not found" : "Профиль не найден"}</h1><p>{en ? "This player profile does not exist or is unavailable." : "Такого профиля нет или он недоступен."}</p><a href="/">{en ? "Back to home" : "На главную"}</a></>
        : <>
          <div className="public-player-main">
            {profile.avatarUrl
              ? <img src={profile.avatarUrl} alt="" referrerPolicy="no-referrer" />
              : <div className="public-player-avatar-fallback">{profile.displayName.slice(0, 1).toUpperCase()}</div>}
            <div><h1>{profile.displayName}</h1><span>{profile.publicId}</span></div>
          </div>
          <div className="public-player-status">
            <div><small>VIP</small><strong className={profile.vip.active ? "is-active" : ""}>{profile.vip.permanent ? (en ? "Permanent" : "Навсегда") : profile.vip.active ? (en ? "Active" : "Активен") : (en ? "Inactive" : "Не активен")}</strong>
              {profile.vip.active && !profile.vip.permanent && profile.vip.expiresAt && <span>{en ? "Until " : "До "}{new Date(profile.vip.expiresAt).toLocaleDateString(en ? "en-GB" : "ru-RU")}</span>}
            </div>
            <div><small>{en ? "CLAN" : "КЛАН"}</small><strong>{profile.clan ? "[" + profile.clan.tag + "] " + profile.clan.name : (en ? "No clan" : "Без клана")}</strong>
              {profile.clan && <span>{profile.clan.role === "owner" ? (en ? "Owner" : "Владелец") : profile.clan.role === "deputy" ? (en ? "Deputy" : "Заместитель") : (en ? "Member" : "Участник")}</span>}
            </div>
          </div>
          {profile.createdAt && <p className="public-player-registered">{en ? "Joined Rusty.Lub " : "В Rusty.Lub с "} {new Date(profile.createdAt).toLocaleDateString(en ? "en-GB" : "ru-RU")}</p>}
          <a className="public-player-home-link" href="/">{en ? "Rusty.Lub home" : "На сайт Rusty.Lub"} ↗</a>
        </>}
    </div>
  </section>;
}
