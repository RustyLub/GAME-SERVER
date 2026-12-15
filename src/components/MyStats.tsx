import { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
type Numbers = { kills: number; deaths: number; playtimeSeconds: number; resourcesGathered: number };
type Wipe = Numbers & { wipeId: string; kind: string; startedAt: string | null };
type MyStatsData = { alltime: Numbers | null; wipes: Wipe[] };
type Props = { user: User; apiBase: string; language: "ru" | "en"; view?: "overview" | "wipes" };
type Mode = "pvp" | "pvp_plus" | "pve";
type Category = "overview" | "resources" | "building" | "raiding" | "loot" | "farming" | "vending" | "scrap" | "misc";
export default function MyStats({ user, apiBase, language, view = "wipes" }: Props) {
 const en = language === "en", t = (ru: string, english: string) => en ? english : ru;
 const [data,setData] = useState<MyStatsData|null>(null), [failed,setFailed] = useState(false);
 const [category,setCategory] = useState<Category>("overview"), [mode,setMode] = useState<Mode>("pvp"), [server,setServer] = useState("rustylub-eu-medium");
 useEffect(() => { if (!apiBase) return; let active=true; setData(null); setFailed(false);
  user.getIdToken().then(token => fetch(apiBase+"/me/player-stats",{headers:{Authorization:"Bearer "+token},cache:"no-store"}))
   .then(async response => { if(!response.ok) throw new Error("unavailable"); const body=await response.json() as MyStatsData; if(active) setData({alltime:body.alltime||null,wipes:Array.isArray(body.wipes)?body.wipes:[]}); })
   .catch(()=>{if(active)setFailed(true);}); return ()=>{active=false;};
 },[user,apiBase]);
 const locale=en?"en-GB":"ru-RU", playtime=(s:number)=>Math.floor(s/3600)+t(" ч "," h ")+Math.floor(s/60)%60+t(" мин"," min");
 const wipeName=(w:Wipe)=>{const date=w.startedAt?new Intl.DateTimeFormat(locale,{day:"numeric",month:"long"}).format(new Date(w.startedAt)):"";const kind=w.kind==="global"?"Global":w.kind==="map"?t("Карта","Map"):t("С начала учёта","Since tracking began");return date?kind+", "+date:kind;};
 const current=useMemo(()=>data?.wipes?.[0]??null,[data]);
 const categories:{id:Category;label:string}[]=[
  {id:"overview",label:t("ОБЗОР","OVERVIEW")},{id:"resources",label:t("РЕСУРСЫ","RESOURCES")},
  {id:"building",label:t("СТРОИТЕЛЬСТВО","BUILDING")},{id:"raiding",label:t("РЕЙДЫ","RAIDING")},
  {id:"loot",label:"LOOT"},{id:"farming",label:t("ФАРМ","FARMING")},{id:"vending",label:t("ТОРГОВЛЯ","VENDING")},
  {id:"scrap",label:"SCRAP"},{id:"misc",label:t("ПРОЧЕЕ","MISC")}
 ];
 return <section className={"my-stats "+(view==="overview"?"my-stats-overview":"my-stats-wipes")}>
 {view==="overview"?<>
  <div className="stats-dashboard-heading"><div><small>{t("СТАТИСТИКА ИГРОКА","PLAYER STATISTICS")}</small><h2>{t("Статистика","Statistics")}</h2></div>
   <div className="stats-dashboard-filters"><label><span>{t("СЕРВЕР","SERVER")}</span><select value={server} onChange={e=>setServer(e.target.value)}><option value="rustylub-eu-medium">Rusty.Lub EU Medium</option></select></label></div>
  </div>
  <div className="stats-mode-tabs" role="group" aria-label={t("Режим статистики","Statistics mode")}>
   {([{id:"pvp",label:"PVP"},{id:"pvp_plus",label:"PVP+"},{id:"pve",label:"PVE"}] as const).map(item=><button key={item.id} type="button" className={mode===item.id?"is-active":""} aria-pressed={mode===item.id} onClick={()=>setMode(item.id)}>{item.label}</button>)}
  </div>
  <nav className="stats-category-tabs" aria-label={t("Категории статистики","Statistics categories")}>
   {categories.map(item=><button key={item.id} type="button" className={category===item.id?"is-active":""} aria-pressed={category===item.id} onClick={()=>setCategory(item.id)}>{item.label}</button>)}
  </nav>
  <div className="stats-selected-server"><div><strong>Rusty.Lub EU Medium</strong><span>{t("Европа","Europe")} · {t("Текущий вайп","Current wipe")}</span></div><span className="stats-live-mark"><i/> {t("СТАТИСТИКА ИГРОКА","PLAYER STATS")}</span></div>
  {failed?<p className="stats-message" role="status">{t("Не удалось получить статистику. Попробуй позже.","Could not load your statistics. Try again later.")}</p>
   :!data?<p className="stats-message" role="status">{t("Загружаем статистику…","Loading statistics…")}</p>
   :!current?<div className="stats-empty"><strong>{t("Нет данных за текущий вайп","No current wipe data")}</strong><p>{t("Статистика появится после игры на сервере.","Statistics will appear after you play on the server.")}</p></div>
   :mode==="pvp"&&category==="overview"?<div className="stats-metric-grid stats-rustoria-grid">
    <article><small>{t("УБИЙСТВА","KILLS")}</small><strong>{current.kills.toLocaleString(locale)}</strong></article>
    <article><small>{t("СМЕРТИ","DEATHS")}</small><strong>{current.deaths.toLocaleString(locale)}</strong></article>
    <article><small>K/D</small><strong>{(current.deaths?current.kills/current.deaths:current.kills).toFixed(2)}</strong></article>
    <article><small>{t("ВРЕМЯ В ИГРЕ","PLAYTIME")}</small><strong>{playtime(current.playtimeSeconds)}</strong></article>
   </div>
   :mode==="pvp"&&category==="resources"?<div className="stats-metric-grid stats-rustoria-grid"><article><small>{t("СОБРАНО РЕСУРСОВ","RESOURCES GATHERED")}</small><strong>{current.resourcesGathered.toLocaleString(locale)}</strong></article></div>
   :<div className="stats-empty"><strong>{t("Данные пока не поступают","No data available yet")}</strong><p>{t("Сервер пока не передаёт показатели этого раздела. Здесь будут отображаться только реальные данные.","The server does not report this category yet. Only real server data will be shown here.")}</p></div>}
 </>:<>
  <div className="stats-dashboard-heading"><div><small>{t("АРХИВ ИГРОКА","PLAYER ARCHIVE")}</small><h2>{t("История вайпов","Wipe history")}</h2></div><span className="stats-server-label">Rusty.Lub EU Medium</span></div>
  {failed?<p role="status">{t("Не удалось получить статистику. Попробуй позже.","Could not load your statistics. Try again later.")}</p>
   :!data?<p role="status">{t("Загружаем…","Loading…")}</p>
   :data.wipes.length===0?<div className="stats-empty"><strong>{t("История пока пуста","No wipe history yet")}</strong><p>{t("Данные появятся после игры на сервере.","Your data will appear after you play on the server.")}</p></div>
   :<div className="stats-table-wrap"><table className="stats-table"><thead><tr><th>{t("Вайп","Wipe")}</th><th>{t("Убийства","Kills")}</th><th>{t("Смерти","Deaths")}</th><th>K/D</th><th>{t("Время в игре","Playtime")}</th><th>{t("Ресурсы","Resources")}</th></tr></thead>
    <tbody>{data.wipes.map(w=><tr key={w.wipeId}><th scope="row">{wipeName(w)}</th><td>{w.kills.toLocaleString(locale)}</td><td>{w.deaths.toLocaleString(locale)}</td><td>{(w.deaths?w.kills/w.deaths:w.kills).toFixed(2)}</td><td>{playtime(w.playtimeSeconds)}</td><td>{w.resourcesGathered.toLocaleString(locale)}</td></tr>)}</tbody>
   </table></div>}
 </>}
 </section>;
}
