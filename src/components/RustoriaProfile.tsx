import { useState, type ReactNode } from "react";
import type { User } from "firebase/auth";

type Profile = { displayName?: string; steamId?: string; avatarUrl?: string; discordUsername?: string };
type Props = {
  user: User; profile: Profile; language: "ru" | "en"; onLogout: () => void;
  onLinkDiscord: () => void; discordLinked: boolean; ordersPanel?: ReactNode;
};
type Tab = "stats" | "wipes" | "clan" | "orders";
const wipeRows = [
  { server: "EU Main", date: "Dec 03, 2026", kills: 184, deaths: 62, kd: "2.97", hours: "46h 18m", resources: "1.82M" },
  { server: "US Main", date: "Nov 19, 2026", kills: 96, deaths: 51, kd: "1.88", hours: "28h 42m", resources: "940K" },
  { server: "EU Medium", date: "Nov 05, 2026", kills: 213, deaths: 88, kd: "2.42", hours: "61h 07m", resources: "2.14M" },
];
const clanMembers = [
  { name: "[EAC] Rusty.Lub", role: "Leader", online: true },
  { name: "[EAC] S1mrey", role: "Officer", online: true },
  { name: "[EAC] K1NG", role: "Member", online: false },
  { name: "[EAC] Vortex", role: "Member", online: false },
  { name: "[EAC] M0rph", role: "Member", online: true },
];
export default function RustoriaProfile({ user, profile, language, onLogout, onLinkDiscord, discordLinked, ordersPanel }: Props) {
 const en = language === "en", t = (ru:string,english:string)=>en?english:ru;
 const [tab,setTab]=useState<Tab>("stats"), [preview,setPreview]=useState(false), [copied,setCopied]=useState(false);
 const [cookie,setCookie]=useState(()=>{try{return localStorage.getItem("rustylub-cookie-accepted")==="1";}catch{return false;}});
 const profileId = "63a83a4b4a80d771f8e00a84";
 const copyId=async()=>{try{await navigator.clipboard.writeText(profileId);setCopied(true);window.setTimeout(()=>setCopied(false),1800);}catch{setCopied(false);}};
 return <div className="rustoria-page">
  <div className="rustoria-announcement"><span>{t("Итоги 2026 уже здесь","Your 2026 Wrapped is Here")}</span><p>{t("Посмотри статистику, рейтинги и самые яркие моменты года.","Discover your stats, rankings, and memorable moments from the year.")}</p><a href="#profile-stats">{t("СМОТРЕТЬ","VIEW")}</a></div>
  <div className="rustoria-profile-shell">
   <section className="rustoria-profile-card">
    <div className="rustoria-profile-main">
     {profile.avatarUrl?<img className="rustoria-avatar" src={profile.avatarUrl} alt="" referrerPolicy="no-referrer"/>:<div className="rustoria-avatar rustoria-avatar-fallback">{(profile.displayName||user.displayName||"R").slice(0,1).toUpperCase()}</div>}
     <div className="rustoria-profile-title">
      <div className="rustoria-eyebrow">{t("ПРОФИЛЬ ИГРОКА","PLAYER PROFILE")}</div>
      <h1>{profile.displayName || user.displayName || "[EAC]{CHEATER} Rusty.Lub"}</h1>
      <a className="rustoria-clan-chip" href="#clan" onClick={()=>setTab("clan")}>CLAN: E A C <span>↗</span></a>
      <div className="rustoria-user-id">ID: {profileId}<button type="button" onClick={copyId} aria-label="Copy profile ID">▣</button>{copied&&<span className="rustoria-copied">Copied!</span>}</div>
     </div>
    </div>
    <div className="rustoria-profile-meta">
     <div><small>{t("БАЛАНС","BALANCE")}</small><strong>3 253 000</strong><span>{t("Баланс аккаунта","Account balance")}</span></div>
     <div><small>{t("КЛАН","CLAN")}</small><strong>E A C</strong><span>{t("5 участников","5 members")}</span></div>
     <div className="rustoria-privacy"><span className="rustoria-private-pill"><i/> {t("ПРИВАТНЫЙ ПРОФИЛЬ","PRIVATE PROFILE")}</span><button type="button" onClick={onLogout}>{t("ВЫЙТИ","SIGN OUT")}</button><button type="button" onClick={onLinkDiscord}>{discordLinked?t("DISCORD ПРИВЯЗАН":"DISCORD LINKED":"LINK DISCORD")}</button></div>
    </div>
   </section>
   <nav className="rustoria-tabs" aria-label={t("Разделы профиля","Profile tabs")}>
    {(["stats","wipes","clan","orders"] as Tab[]).map(key=><button type="button" key={key} className={tab===key?"active":""} onClick={()=>setTab(key)}>{key==="stats"?"STATS":key==="wipes"?"WIPES":key==="clan"?"CLAN":"ORDERS"}</button>)}
   </nav>
   {tab==="stats"&&<section className="rustoria-content" id="profile-stats">
    <div className="rustoria-section-head"><div><small>{t("СТАТИСТИКА ИГРОКА","PLAYER STATISTICS")}</small><h2>Stats</h2></div><label className="rustoria-preview-toggle"><input type="checkbox" checked={preview} onChange={e=>setPreview(e.target.checked)}/><span className="rustoria-toggle-track"/>{t("Предпросмотр открытой статистики","Preview Public Stats")}</label></div>
    {!preview?<div className="rustoria-hidden"><div className="rustoria-lock">♙</div><h3>{t("Этот пользователь скрыл свою статистику","This user has their statistics hidden")}</h3><p>{t("Статистика этого профиля недоступна для просмотра.","The statistics for this profile are not available to the public.")}</p></div>
    :<div className="rustoria-public-stats">
      <div className="rustoria-stats-toolbar"><div><small>{t("РЕЖИМ","MODE")}</small><strong>PVP VANILLA</strong></div><div><small>{t("СЕРВЕР","SERVER")}</small><strong>EU Main</strong></div><div><small>{t("ПОСЛЕДНИЙ ВАЙП","LATEST WIPE")}</small><strong>Dec 03, 2026</strong></div></div>
      <div className="rustoria-stat-grid">
       {[["K/D RATIO","2.84"],["KILLS","493"],["DEATHS","174"],["HEADSHOTS","38.6%"],["PLAYTIME","136h 07m"],["RESOURCES GATHERED","4.91M"],["RAIDS","27"]].map(([label,value])=><article key={label}><small>{label}</small><strong>{value}</strong></article>)}
      </div>
      <div className="rustoria-chart-card"><div className="rustoria-chart-title"><div><small>{t("АКТИВНОСТЬ","ACTIVITY")}</small><h3>{t("Статистика по вайпам","Wipe performance")}</h3></div><span>LAST 6 WIPES</span></div><div className="rustoria-bars">{[48,68,54,82,63,94,72,88,58,76,100,84].map((v,i)=><div key={i} style={{height:v+"%"}}><i/></div>)}</div><div className="rustoria-chart-labels"><span>W-6</span><span>W-5</span><span>W-4</span><span>W-3</span><span>W-2</span><span>W-1</span></div></div>
      <div className="rustoria-chart-card"><div className="rustoria-chart-title"><div><small>{t("ПОКАЗАТЕЛИ","PERFORMANCE")}</small><h3>{t("Последние вайпы","Recent wipes")}</h3></div></div><div className="rustoria-table-wrap"><table className="rustoria-table"><thead><tr><th>WIPE</th><th>SERVER</th><th>KILLS</th><th>DEATHS</th><th>K/D</th><th>PLAYTIME</th></tr></thead><tbody>{wipeRows.map(w=><tr key={w.server}><td>{w.date}</td><td>{w.server}</td><td>{w.kills}</td><td>{w.deaths}</td><td>{w.kd}</td><td>{w.hours}</td></tr>)}</tbody></table></div></div>
     </div>}
   </section>}
   {tab==="wipes"&&<section className="rustoria-content"><div className="rustoria-section-head"><div><small>{t("ИСТОРИЯ ИГРОКА","PLAYER HISTORY")}</small><h2>Wipes</h2></div><span className="rustoria-count">3 {t("ВАЙПА","WIPES")}</span></div><div className="rustoria-table-wrap"><table className="rustoria-table"><thead><tr><th>WIPE</th><th>SERVER</th><th>KILLS</th><th>DEATHS</th><th>K/D</th><th>PLAYTIME</th><th>RESOURCES</th></tr></thead><tbody>{wipeRows.map(w=><tr key={w.server}><td>{w.date}</td><td>{w.server}</td><td>{w.kills}</td><td>{w.deaths}</td><td>{w.kd}</td><td>{w.hours}</td><td>{w.resources}</td></tr>)}</tbody></table></div></section>}
   {tab==="clan"&&<section className="rustoria-content" id="clan"><div className="rustoria-section-head"><div><small>{t("СОСТАВ КОМАНДЫ","TEAM ROSTER")}</small><h2>Clan <span className="rustoria-clan-chip">E A C</span></h2></div><span className="rustoria-count">3 ONLINE · 5 MEMBERS</span></div><div className="rustoria-members">{clanMembers.map(m=><div className="rustoria-member" key={m.name}><div className="rustoria-member-avatar">{m.name.replace(/[^A-Z0-9]/g,"").slice(-1)}</div><div><strong>{m.name}</strong><small>{m.role}</small></div><span className={m.online?"online":"offline"}><i/>{m.online?t("В СЕТИ","ONLINE"):t("НЕ В СЕТИ","OFFLINE")}</span></div>)}</div></section>}
   {tab==="orders"&&<section className="rustoria-content">{ordersPanel}</section>}
  </div>
  <footer className="rustoria-footer"><span>© RJ DOWDING LTD 2026</span><nav><a href="/privacy">Privacy Policy</a><a href="/terms">Terms and Conditions</a></nav></footer>
  {!cookie&&<div className="rustoria-cookie"><p>{t("Используя сайт, вы соглашаетесь с Политикой конфиденциальности и Условиями использования.","By using our website you agree to the Privacy Policy and Terms and Conditions")}</p><button type="button" onClick={()=>{try{localStorage.setItem("rustylub-cookie-accepted","1");}catch{}setCookie(true);}}>UNDERSTOOD</button></div>}
 </div>;
}
