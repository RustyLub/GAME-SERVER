import { useEffect, useMemo, useState } from "react";
import type { User } from "../lib/auth";

type StatRow = { [key: string]: number | string | null | undefined; wipeId?: string; kind?: string; startedAt?: string | null };
type MyStatsData = { current?: StatRow; alltime: StatRow; wipes: StatRow[] };
type Props = { user?: User; publicId?: string; apiBase: string; language: "ru" | "en"; view?: "overview" | "wipes" };
type Category = "pvp" | "pvp_plus" | "resources" | "building" | "raiding" | "loot" | "farming" | "vending" | "scrap" | "misc";
type Metric = { key: string; label: string; labelEn: string; time?: boolean; max?: boolean };

const SECTIONS: { id: Category; title: string; titleEn: string; tone: string; metrics: Metric[] }[] = [
 { id:"pvp", title:"БОЕВАЯ СТАТИСТИКА", titleEn:"PVP", tone:"red", metrics:[
  {key:"kills",label:"Убийства",labelEn:"KILLS"},{key:"deaths",label:"Смерти",labelEn:"DEATHS"},{key:"suicides",label:"Самоубийства",labelEn:"SUICIDES"},{key:"headshots",label:"Выстрелы в голову",labelEn:"HEADSHOTS"},{key:"wounds",label:"Ранения",labelEn:"WOUNDS"},{key:"bulletsFired",label:"Выпущено пуль",labelEn:"BULLETS FIRED"},{key:"bulletsHit",label:"Попадания пуль",labelEn:"BULLETS HIT"}
 ]},
 { id:"pvp_plus", title:"PVP+", titleEn:"PVP+", tone:"orange", metrics:[
  {key:"competitiveKills",label:"Соревновательные убийства",labelEn:"COMPETITIVE KILLS"},{key:"longestKill",label:"Самое дальнее убийство",labelEn:"LONGEST KILL",max:true},{key:"selfWounds",label:"Самоповреждения",labelEn:"SELF-WOUNDS"},{key:"oilrigKills",label:"Убийства на нефтяных вышках",labelEn:"OIL RIG KILLS"},{key:"oilrigDeaths",label:"Смерти на нефтяных вышках",labelEn:"OIL RIG DEATHS"},{key:"heliKills",label:"Уничтожено патрульных вертолётов",labelEn:"HELICOPTER KILLS"},{key:"divingKills",label:"Убийства под водой",labelEn:"DIVING KILLS"},{key:"subKills",label:"Убийства на подлодках",labelEn:"SUB KILLS"}
 ]},
 { id:"resources", title:"РЕСУРСЫ", titleEn:"RESOURCES", tone:"amber", metrics:[
  {key:"sulfurOre",label:"Добыто серной руды",labelEn:"SULFUR ORE HARVESTED"},{key:"metalOre",label:"Добыто металлической руды",labelEn:"METAL ORE HARVESTED"},{key:"hqmOre",label:"Добыто МВК",labelEn:"HQ METAL ORE HARVESTED"},{key:"stones",label:"Добыто камня",labelEn:"STONES HARVESTED"},{key:"wood",label:"Добыто древесины",labelEn:"WOOD HARVESTED"},{key:"leather",label:"Добыто кожи",labelEn:"LEATHER HARVESTED"},{key:"animalFat",label:"Добыто животного жира",labelEn:"ANIMAL FAT HARVESTED"},{key:"boneFragments",label:"Собрано костных фрагментов",labelEn:"BONE FRAGMENTS HARVESTED"}
 ]},
 { id:"building", title:"СТРОИТЕЛЬСТВО", titleEn:"BUILDING", tone:"blue", metrics:[
  {key:"blocksPlaced",label:"Установлено строительных блоков",labelEn:"BLOCKS PLACED"},{key:"upgrades",label:"Улучшено строительных блоков",labelEn:"BLOCKS UPGRADED"},{key:"deployablesPlaced",label:"Размещено объектов",labelEn:"DEPLOYABLES PLACED"},{key:"doorsPlaced",label:"Установлено дверей",labelEn:"DOORS PLACED"},{key:"wiringMeters",label:"Проложено проводов (м)",labelEn:"WIRING METERS"},{key:"pipingMeters",label:"Проложено труб (м)",labelEn:"PIPING METERS"},{key:"hoseMeters",label:"Проложено шлангов (м)",labelEn:"HOSE METERS"}
 ]},
 { id:"raiding", title:"РЕЙДЫ", titleEn:"RAIDING", tone:"rose", metrics:[
  {key:"c4Thrown",label:"Использовано C4",labelEn:"C4 THROWN"},{key:"satchelsThrown",label:"Использовано сумок с взрывчаткой",labelEn:"SATCHELS THROWN"},{key:"hvRocketsLaunched",label:"Запущено скоростных ракет",labelEn:"HV ROCKETS LAUNCHED"},{key:"rocketsLaunched",label:"Запущено ракет",labelEn:"ROCKETS LAUNCHED"},{key:"rocketsHitBaseOnline",label:"Попадания по базе (онлайн)",labelEn:"ROCKETS HIT BASE (ONLINE)"},{key:"rocketsHitBaseOffline",label:"Попадания по базе (оффлайн)",labelEn:"ROCKETS HIT BASE (OFFLINE)"}
 ]},
 { id:"loot", title:"ДОБЫЧА И ЛУТ", titleEn:"LOOT", tone:"violet", metrics:[
  {key:"cratesLooted",label:"Обыскано ящиков",labelEn:"LOOT CRATES LOOTED"},{key:"barrelsBroken",label:"Разбито бочек",labelEn:"LOOT BARRELS BROKEN"},{key:"cratesFreed",label:"Освобождено ящиков",labelEn:"LOOT CRATES FREED"},{key:"fishGutted",label:"Потрошено рыбы",labelEn:"FISH GUTTED"}
 ]},
 { id:"farming", title:"ФЕРМЕРСТВО", titleEn:"FARMING", tone:"green", metrics:[
  {key:"cloth",label:"Собрано ткани",labelEn:"CLOTH HARVESTED"},{key:"yellowBerry",label:"Собрано жёлтых ягод",labelEn:"YELLOW BERRY HARVESTED"},{key:"redBerry",label:"Собрано красных ягод",labelEn:"RED BERRY HARVESTED"},{key:"blueBerry",label:"Собрано синих ягод",labelEn:"BLUE BERRY HARVESTED"},{key:"greenBerry",label:"Собрано зелёных ягод",labelEn:"GREEN BERRY HARVESTED"},{key:"whiteBerry",label:"Собрано белых ягод",labelEn:"WHITE BERRY HARVESTED"},{key:"mushroom",label:"Собрано грибов",labelEn:"MUSHROOM HARVESTED"},{key:"pumpkin",label:"Собрано тыкв",labelEn:"PUMPKIN HARVESTED"},{key:"corn",label:"Собрано кукурузы",labelEn:"CORN HARVESTED"},{key:"potato",label:"Собрано картофеля",labelEn:"POTATO HARVESTED"},{key:"wheat",label:"Собрано пшеницы",labelEn:"WHEAT HARVESTED"},{key:"flowers",label:"Собрано цветов",labelEn:"FLOWERS GATHERED"},{key:"eggs",label:"Собрано яиц",labelEn:"EGGS GATHERED"}
 ]},
 { id:"vending", title:"ТОРГОВЛЯ", titleEn:"VENDING", tone:"cyan", metrics:[
  {key:"purchases",label:"Покупки",labelEn:"PURCHASES"},{key:"sales",label:"Продажи",labelEn:"SALES"},{key:"itemsBought",label:"Куплено предметов",labelEn:"ITEMS BOUGHT"},{key:"itemsSpent",label:"Потрачено предметов",labelEn:"ITEMS SPENT"},{key:"itemsSold",label:"Продано предметов",labelEn:"ITEMS SOLD"},{key:"itemsReceived",label:"Получено предметов",labelEn:"ITEMS RECEIVED"},{key:"customers",label:"Покупатели",labelEn:"CUSTOMERS"},{key:"uniqueCustomers",label:"Уникальные покупатели",labelEn:"UNIQUE CUSTOMERS"},{key:"dronePurchases",label:"Покупки через дронов",labelEn:"DRONE PURCHASES"}
 ]},
 { id:"scrap", title:"СКРАП", titleEn:"SCRAP", tone:"lime", metrics:[
  {key:"scrapWageredWheel",label:"Поставлено скрапа (колесо)",labelEn:"SCRAP WAGERED (WHEEL)"},{key:"scrapWonWheel",label:"Выиграно скрапа (колесо)",labelEn:"SCRAP WON (WHEEL)"},{key:"scrapWageredSlots",label:"Поставлено скрапа (слоты)",labelEn:"SCRAP WAGERED (SLOTS)"},{key:"scrapWonSlots",label:"Выиграно скрапа (слоты)",labelEn:"SCRAP WON (SLOTS)"},{key:"barrelScrap",label:"Скрап из бочек",labelEn:"BARREL SCRAP"},{key:"crateScrap",label:"Скрап из ящиков",labelEn:"CRATE SCRAP"},{key:"recyclerScrap",label:"Скрап из переработчика",labelEn:"RECYCLER SCRAP"}
 ]},
 { id:"misc", title:"ПРОЧЕЕ", titleEn:"MISC", tone:"slate", metrics:[
  {key:"playtimeSeconds",label:"Время в игре",labelEn:"TIME PLAYED",time:true},{key:"itemsDropped",label:"Выброшено предметов",labelEn:"ITEMS DROPPED"},{key:"missionsStarted",label:"Начато заданий",labelEn:"MISSIONS STARTED"},{key:"missionsCompleted",label:"Завершено заданий",labelEn:"MISSIONS COMPLETED"},{key:"subsDestroyed",label:"Уничтожено подлодок",labelEn:"SUBS DESTROYED"},{key:"boatsDestroyed",label:"Уничтожено лодок",labelEn:"BOATS DESTROYED"},{key:"swimmingSeconds",label:"Время плавания",labelEn:"TIME SWIMMING",time:true},{key:"boatingSeconds",label:"Время на лодке",labelEn:"TIME BOATING",time:true},{key:"flyingSeconds",label:"Время в полёте",labelEn:"TIME FLYING",time:true},{key:"monumentSeconds",label:"Время на монументах",labelEn:"TIME IN MONUMENTS",time:true},{key:"drivingSeconds",label:"Время за рулём",labelEn:"TIME DRIVING",time:true}
 ]}
];

export default function MyStats({ user, publicId, apiBase, language, view = "wipes" }: Props) {
 const en = language === "en", t = (ru: string, english: string) => en ? english : ru;
 const [data,setData] = useState<MyStatsData|null>(null), [failed,setFailed] = useState(false);
 const [category,setCategory] = useState<Category>("pvp"), [server,setServer] = useState("rustylub-eu-medium"), [scope,setScope] = useState<"current"|"alltime">("current");
 useEffect(() => { if (!apiBase || (!user && !publicId)) return; let active=true; setData(null); setFailed(false);
  const request = publicId
   ? fetch(apiBase+"/public/profiles/"+encodeURIComponent(publicId)+"/player-stats",{cache:"no-store"})
   : user!.getIdToken().then(token => fetch(apiBase+"/me/player-stats",{headers:{Authorization:"Bearer "+token},cache:"no-store"}));
  request.then(async response => { if(!response.ok) throw new Error("unavailable"); const body=await response.json() as MyStatsData; if(active) setData({current:body.current||body.wipes?.[0]||{},alltime:body.alltime||{},wipes:Array.isArray(body.wipes)?body.wipes:[]}); })
   .catch(()=>{if(active)setFailed(true);}); return ()=>{active=false;};
 },[user,publicId,apiBase]);
 const locale=en?"en-GB":"ru-RU", playtime=(s:number)=>Math.floor(Math.max(0,s)/3600)+t("ч, ","h, ")+Math.floor(Math.max(0,s)/60)%60+t("м","m");
 const wipeName=(w:StatRow)=>{const date=w.startedAt?new Intl.DateTimeFormat(locale,{day:"numeric",month:"long"}).format(new Date(w.startedAt)):"";const kind=w.kind==="global"?t("Глобальный вайп","Global wipe"):w.kind==="map"?t("Карта","Map"):t("С начала учёта","Since tracking began");return date?kind+", "+date:kind;};
 const current=useMemo(()=>data?.current??data?.wipes?.[0]??null,[data]);
 const selectedStats=scope==="alltime"?data?.alltime:current;
 const activeSection=SECTIONS.find(section=>section.id===category) || SECTIONS[0];
 const format=(metric:Metric)=>{const value=Number(selectedStats?.[metric.key]||0);return metric.time?playtime(value):value.toLocaleString(locale);};
 return <section data-stat-schema="rustylub-player-stats-v3" className={"my-stats "+(view==="overview"?"my-stats-overview":"my-stats-wipes")}>
 {view==="overview"?<>
  <div className="stats-dashboard-heading"><div><small>{t("СТАТИСТИКА ИГРОКА","PLAYER STATISTICS")}</small><h2>{t("Статистика","Statistics")}</h2></div>
   <div className="stats-dashboard-filters"><label><span>{t("СЕРВЕР","SERVER")}</span><select value={server} onChange={e=>setServer(e.target.value)}><option value="rustylub-eu-medium">Rusty.Lub EU Medium</option></select></label></div>
  </div>
  <nav className="stats-category-tabs" aria-label={t("Категории статистики","Statistics categories")}>
   {SECTIONS.map(item=><button key={item.id} type="button" data-tone={item.tone} className={category===item.id?"is-active":""} aria-pressed={category===item.id} onClick={()=>setCategory(item.id)}><span>{en?item.titleEn:item.title}</span></button>)}
  </nav>
  <nav className="stats-mode-tabs" aria-label={t("Период статистики","Statistics period")}>
   <button type="button" className={scope==="current"?"is-active":""} aria-pressed={scope==="current"} onClick={()=>setScope("current")}>{t("ТЕКУЩИЙ ВАЙП","CURRENT WIPE")}</button>
   <button type="button" className={scope==="alltime"?"is-active":""} aria-pressed={scope==="alltime"} onClick={()=>setScope("alltime")}>{t("ЗА ВСЁ ВРЕМЯ","ALL TIME")}</button>
  </nav>
  <div className="stats-selected-server"><div><strong>Rusty.Lub EU Medium</strong><span>{t("Европа","Europe")} · {scope==="alltime"?t("За всё время","All time"):t("Текущий вайп","Current wipe")}</span></div><span className="stats-live-mark"><i/> {t("СТАТИСТИКА ИГРОКА","PLAYER STATS")}</span></div>
  {failed?<p className="stats-message" role="status">{t("Не удалось получить статистику. Попробуй позже.","Could not load your statistics. Try again later.")}</p>
   :!data?<p className="stats-message" role="status">{t("Загружаем статистику…","Loading statistics…")}</p>
   :!selectedStats?<div className="stats-empty"><strong>{scope==="alltime"?t("Общая статистика пока пуста","No all-time statistics yet"):t("Нет данных за текущий вайп","No current wipe data")}</strong><p>{t("Статистика появится после игры на сервере.","Statistics will appear after you play on the server.")}</p></div>
   :<><h3 className={"stats-section-title tone-"+activeSection.tone}>{en?activeSection.titleEn:activeSection.title}</h3><div className={"stats-metric-grid stats-rustoria-grid tone-"+activeSection.tone}>
    {activeSection.metrics.map(metric=><article key={metric.key}><small>{en?metric.labelEn:metric.label}</small><strong>{format(metric)}</strong></article>)}
   </div></>}
 </>:<>
  <div className="stats-dashboard-heading"><div><small>{t("АРХИВ ИГРОКА","PLAYER ARCHIVE")}</small><h2>{t("История вайпов","Wipe history")}</h2></div><span className="stats-server-label">Rusty.Lub EU Medium</span></div>
  {failed?<p role="status">{t("Не удалось получить статистику. Попробуй позже.","Could not load your statistics. Try again later.")}</p>
   :!data?<p role="status">{t("Загружаем…","Loading…")}</p>
   :data.wipes.length===0?<div className="stats-empty"><strong>{t("История пока пуста","No wipe history yet")}</strong><p>{t("Данные появятся после игры на сервере.","Your data will appear after you play on the server.")}</p></div>
   :<div className="stats-table-wrap"><table className="stats-table"><thead><tr><th>{t("Вайп","Wipe")}</th><th>{t("УБИЙСТВА","KILLS")}</th><th>{t("СМЕРТИ","DEATHS")}</th><th>{t("ВРЕМЯ В ИГРЕ","TIME PLAYED")}</th><th>{t("СОБРАНО РЕСУРСОВ","RESOURCES GATHERED")}</th></tr></thead>
    <tbody>{data.wipes.map(w=><tr key={w.wipeId}><th scope="row">{wipeName(w)}</th><td>{Number(w.kills||0).toLocaleString(locale)}</td><td>{Number(w.deaths||0).toLocaleString(locale)}</td><td>{playtime(Number(w.playtimeSeconds||0))}</td><td>{Number(w.resourcesGathered||0).toLocaleString(locale)}</td></tr>)}</tbody>
   </table></div>}
 </>}
 </section>;
}
