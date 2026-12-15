import { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";

type StatRow = { [key: string]: number | string | null | undefined; wipeId?: string; kind?: string; startedAt?: string | null };
type MyStatsData = { alltime: StatRow | null; wipes: StatRow[] };
type Props = { user: User; apiBase: string; language: "ru" | "en"; view?: "overview" | "wipes" };
type Category = "pvp" | "pvp_plus" | "resources" | "building" | "raiding" | "loot" | "farming" | "vending" | "scrap" | "misc";
type Metric = { key: string; label: string; time?: boolean; max?: boolean };

const SECTIONS: { id: Category; title: string; metrics: Metric[] }[] = [
 { id:"pvp", title:"PVP", metrics:[
  {key:"kills",label:"KILLS"},{key:"deaths",label:"DEATHS"},{key:"suicides",label:"SUICIDES"},{key:"headshots",label:"HEADSHOT"},{key:"wounds",label:"WOUNDS"},{key:"bulletsFired",label:"BULLETS FIRED"},{key:"bulletsHit",label:"BULLETS HIT"}
 ]},
 { id:"pvp_plus", title:"PVP+", metrics:[
  {key:"competitiveKills",label:"COMPETITIVE KILLS"},{key:"longestKill",label:"LONGEST KILL",max:true},{key:"selfWounds",label:"SELF-WOUNDS"},{key:"oilrigKills",label:"OILRIG KILLS"},{key:"oilrigDeaths",label:"OILRIG DEATHS"},{key:"heliKills",label:"HELI KILLS"},{key:"divingKills",label:"DIVING KILLS"},{key:"subKills",label:"SUB KILLS"}
 ]},
 { id:"resources", title:"RESOURCES", metrics:[
  {key:"sulfurOre",label:"SULFUR ORE HARVESTED"},{key:"metalOre",label:"METAL ORE HARVESTED"},{key:"hqmOre",label:"HQ METAL ORE HARVESTED"},{key:"stones",label:"STONES HARVESTED"},{key:"wood",label:"WOOD HARVESTED"},{key:"leather",label:"LEATHER HARVESTED"},{key:"animalFat",label:"ANIMAL FAT HARVESTED"},{key:"boneFragments",label:"BONE FRAGMENTS HARVESTED"}
 ]},
 { id:"building", title:"BUILDING", metrics:[
  {key:"blocksPlaced",label:"BLOCKS PLACED"},{key:"upgrades",label:"BLOCKS UPGRADED"},{key:"deployablesPlaced",label:"DEPLOYABLES PLACED"},{key:"doorsPlaced",label:"DOORS PLACED"},{key:"wiringMeters",label:"WIRING METERS"},{key:"pipingMeters",label:"PIPING METERS"},{key:"hoseMeters",label:"HOSE METERS"}
 ]},
 { id:"raiding", title:"RAIDING", metrics:[
  {key:"c4Thrown",label:"C4 THROWN"},{key:"satchelsThrown",label:"SATCHELS THROWN"},{key:"hvRocketsLaunched",label:"HV ROCKETS LAUNCHED"},{key:"rocketsLaunched",label:"ROCKETS LAUNCHED"},{key:"rocketsHitBaseOnline",label:"ROCKETS HIT BASE (ONLINE)"},{key:"rocketsHitBaseOffline",label:"ROCKETS HIT BASE (OFFLINE)"}
 ]},
 { id:"loot", title:"LOOT", metrics:[
  {key:"cratesLooted",label:"LOOT CRATES LOOTED"},{key:"barrelsBroken",label:"LOOT BARRELS BROKEN"},{key:"cratesFreed",label:"LOOT CRATES FREED"},{key:"fishGutted",label:"FISH GUTTED"}
 ]},
 { id:"farming", title:"FARMING", metrics:[
  {key:"cloth",label:"CLOTH HARVESTED"},{key:"yellowBerry",label:"YELLOW BERRY HARVESTED"},{key:"redBerry",label:"RED BERRY HARVESTED"},{key:"blueBerry",label:"BLUE BERRY HARVESTED"},{key:"greenBerry",label:"GREEN BERRY HARVESTED"},{key:"whiteBerry",label:"WHITE BERRY HARVESTED"},{key:"mushroom",label:"MUSHROOM HARVESTED"},{key:"pumpkin",label:"PUMPKIN HARVESTED"},{key:"corn",label:"CORN HARVESTED"},{key:"potato",label:"POTATO HARVESTED"},{key:"wheat",label:"WHEAT HARVESTED"},{key:"flowers",label:"FLOWERS GATHERED"},{key:"eggs",label:"EGGS GATHERED"}
 ]},
 { id:"vending", title:"VENDING", metrics:[
  {key:"purchases",label:"PURCHASES"},{key:"sales",label:"SALES"},{key:"itemsBought",label:"ITEMS BOUGHT"},{key:"itemsSpent",label:"ITEMS SPENT"},{key:"itemsSold",label:"ITEMS SOLD"},{key:"itemsReceived",label:"ITEMS RECEIVED"},{key:"customers",label:"CUSTOMERS"},{key:"uniqueCustomers",label:"UNIQUE CUSTOMERS"},{key:"dronePurchases",label:"DRONE PURCHASES"}
 ]},
 { id:"scrap", title:"SCRAP", metrics:[
  {key:"scrapWageredWheel",label:"SCRAP WAGERED (WHEEL)"},{key:"scrapWonWheel",label:"SCRAP WON (WHEEL)"},{key:"scrapWageredSlots",label:"SCRAP WAGERED (SLOTS)"},{key:"scrapWonSlots",label:"SCRAP WON (SLOTS)"},{key:"barrelScrap",label:"BARREL SCRAP"},{key:"crateScrap",label:"CRATE SCRAP"},{key:"recyclerScrap",label:"RECYCLER SCRAP"}
 ]},
 { id:"misc", title:"MISC", metrics:[
  {key:"playtimeSeconds",label:"TIME PLAYED",time:true},{key:"itemsDropped",label:"ITEMS DROPPED"},{key:"missionsStarted",label:"MISSIONS STARTED"},{key:"missionsCompleted",label:"MISSIONS COMPLETED"},{key:"subsDestroyed",label:"SUBS DESTROYED"},{key:"boatsDestroyed",label:"BOATS DESTROYED"},{key:"swimmingSeconds",label:"TIME SWIMMING",time:true},{key:"boatingSeconds",label:"TIME BOATING",time:true},{key:"flyingSeconds",label:"TIME FLYING",time:true},{key:"monumentSeconds",label:"TIME IN MONUMENTS",time:true},{key:"drivingSeconds",label:"TIME DRIVING",time:true}
 ]}
];

export default function MyStats({ user, apiBase, language, view = "wipes" }: Props) {
 const en = language === "en", t = (ru: string, english: string) => en ? english : ru;
 const [data,setData] = useState<MyStatsData|null>(null), [failed,setFailed] = useState(false);
 const [category,setCategory] = useState<Category>("pvp"), [server,setServer] = useState("rustylub-eu-medium");
 useEffect(() => { if (!apiBase) return; let active=true; setData(null); setFailed(false);
  user.getIdToken().then(token => fetch(apiBase+"/me/player-stats",{headers:{Authorization:"Bearer "+token},cache:"no-store"}))
   .then(async response => { if(!response.ok) throw new Error("unavailable"); const body=await response.json() as MyStatsData; if(active) setData({alltime:body.alltime||null,wipes:Array.isArray(body.wipes)?body.wipes:[]}); })
   .catch(()=>{if(active)setFailed(true);}); return ()=>{active=false;};
 },[user,apiBase]);
 const locale=en?"en-GB":"ru-RU", playtime=(s:number)=>Math.floor(Math.max(0,s)/3600)+t("ч, ","h, ")+Math.floor(Math.max(0,s)/60)%60+t("м","m");
 const wipeName=(w:StatRow)=>{const date=w.startedAt?new Intl.DateTimeFormat(locale,{day:"numeric",month:"long"}).format(new Date(w.startedAt)):"";const kind=w.kind==="global"?"Global":w.kind==="map"?t("Карта","Map"):t("С начала учёта","Since tracking began");return date?kind+", "+date:kind;};
 const current=useMemo(()=>data?.wipes?.[0]??null,[data]);
 const activeSection=SECTIONS.find(section=>section.id===category) || SECTIONS[0];
 const format=(metric:Metric)=>{const value=Number(current?.[metric.key]||0);return metric.time?playtime(value):value.toLocaleString(locale);};
 return <section data-stat-schema="rustylub-player-stats-v2" className={"my-stats "+(view==="overview"?"my-stats-overview":"my-stats-wipes")}>
 {view==="overview"?<>
  <div className="stats-dashboard-heading"><div><small>{t("СТАТИСТИКА ИГРОКА","PLAYER STATISTICS")}</small><h2>{t("Статистика","Statistics")}</h2></div>
   <div className="stats-dashboard-filters"><label><span>{t("СЕРВЕР","SERVER")}</span><select value={server} onChange={e=>setServer(e.target.value)}><option value="rustylub-eu-medium">Rusty.Lub EU Medium</option></select></label></div>
  </div>
  <nav className="stats-category-tabs" aria-label={t("Категории статистики","Statistics categories")}>
   {SECTIONS.map(item=><button key={item.id} type="button" className={category===item.id?"is-active":""} aria-pressed={category===item.id} onClick={()=>setCategory(item.id)}>{item.title}</button>)}
  </nav>
  <div className="stats-selected-server"><div><strong>Rusty.Lub EU Medium</strong><span>{t("Европа","Europe")} · {t("Текущий вайп","Current wipe")}</span></div><span className="stats-live-mark"><i/> {t("СТАТИСТИКА ИГРОКА","PLAYER STATS")}</span></div>
  {failed?<p className="stats-message" role="status">{t("Не удалось получить статистику. Попробуй позже.","Could not load your statistics. Try again later.")}</p>
   :!data?<p className="stats-message" role="status">{t("Загружаем статистику…","Loading statistics…")}</p>
   :!current?<div className="stats-empty"><strong>{t("Нет данных за текущий вайп","No current wipe data")}</strong><p>{t("Статистика появится после игры на сервере.","Statistics will appear after you play on the server.")}</p></div>
   :<><h3 className="stats-section-title">{activeSection.title}</h3><div className="stats-metric-grid stats-rustoria-grid">
    {activeSection.metrics.map(metric=><article key={metric.key}><small>{metric.label}</small><strong>{format(metric)}</strong></article>)}
   </div></>}
 </>:<>
  <div className="stats-dashboard-heading"><div><small>{t("АРХИВ ИГРОКА","PLAYER ARCHIVE")}</small><h2>{t("История вайпов","Wipe history")}</h2></div><span className="stats-server-label">Rusty.Lub EU Medium</span></div>
  {failed?<p role="status">{t("Не удалось получить статистику. Попробуй позже.","Could not load your statistics. Try again later.")}</p>
   :!data?<p role="status">{t("Загружаем…","Loading…")}</p>
   :data.wipes.length===0?<div className="stats-empty"><strong>{t("История пока пуста","No wipe history yet")}</strong><p>{t("Данные появятся после игры на сервере.","Your data will appear after you play on the server.")}</p></div>
   :<div className="stats-table-wrap"><table className="stats-table"><thead><tr><th>{t("Вайп","Wipe")}</th><th>KILLS</th><th>DEATHS</th><th>TIME PLAYED</th><th>RESOURCES GATHERED</th></tr></thead>
    <tbody>{data.wipes.map(w=><tr key={w.wipeId}><th scope="row">{wipeName(w)}</th><td>{Number(w.kills||0).toLocaleString(locale)}</td><td>{Number(w.deaths||0).toLocaleString(locale)}</td><td>{playtime(Number(w.playtimeSeconds||0))}</td><td>{Number(w.resourcesGathered||0).toLocaleString(locale)}</td></tr>)}</tbody>
   </table></div>}
 </>}
 </section>;
}
